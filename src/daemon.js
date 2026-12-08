/**
 * Sidecar daemon orchestration.
 * Drives the seven-state lifecycle: enrollment, handshake, ingress and egress startup,
 * periodic liveness, reconnection, and graceful draining.
 *
 * @see docs/01-architecture-and-lifecycle.md
 */

import {
  DEFAULT_INTERNAL_ROUTES,
  HEARTBEAT_INTERVAL,
  MAX_RECONNECT_ATTEMPTS,
  MAX_RECONNECT_DELAY,
  NodeState,
  ExitCode
} from './constants.js'
import { readGrant } from './cluster/crypto.js'
import { enrollNode } from './cluster/enroll.js'
import { EdgeClient } from './cluster/client.js'
import { Machine } from './state/machine.js'
import { IngressProxy } from './proxy/ingress.js'
import { EgressProxy } from './proxy/egress.js'
import {
  writePid,
  removePid,
  writeInfo,
  readPid,
  registerDrainWaiter,
  releaseDrainWaiters
} from './state/pid.js'
import { collectHardware, computeFingerprint } from './hardware/sysinfo.js'

// Object

export class Daemon {

  // Object

  /**
   * Creates the daemon.
   *
   * @param {Object} options - Daemon options
   * @param {Object} options.config - Resolved configuration
   * @param {Object} options.reporter - Output reporter
   * @param {Object} [options.client] - Edge client override
   */
  constructor({ config, reporter, client }) {
    // Verifications
    if (!config || typeof config !== 'object') {
      throw new TypeError('config must be an object')
    } else if (!reporter || typeof reporter.event !== 'function') {
      throw new TypeError('reporter must expose an event method')
    }

    this.config = config
    this.reporter = reporter
    this.client = client || new EdgeClient({ edge_url: config.edge_url })
    this.machine = new Machine(NodeState.BOOT)
    this.node_id = null
    this.nodeKey = null
    this.grant = null
    this.attempts = 0
    this.heartbeatTimer = null
    this.heartbeatInFlight = false
    this.draining = false
    this.stopping = false
    this.startedAt = Date.now()
    this.ingress = new IngressProxy({
      config,
      machine: this.machine,
      on_drain: reason => this.drain(reason)
    })
    this.egress = new EgressProxy({ config })
  }

  // Public Methods

  /**
   * Starts the daemon and resolves once it reaches `ONLINE`.
   *
   * @returns {Promise<{node_id: string, status: string}>} Running record
   */
  async start() {
    const existing = readPid(this.config.pid_path)
    if (existing !== null && existing !== process.pid) {
      const error = new Error('another node instance is running with pid ' + existing)
      error.exit_code = ExitCode.STATE_CONFLICT
      throw error
    }

    writePid(this.config.pid_path)
    this.installSignalHandlers()

    this.grant = readGrant(this.config.grant_path)

    while (this.grant === null) {
      this.machine.transition(NodeState.ENROLL)
      const approved = await enrollNode(this.client, this.config, this.reporter)
      this.grant = approved.grant
      this.machine.transition(NodeState.BOOT)
    }

    await this.handshake()

    await this.ingress.listen()
    await this.egress.listen()

    this.reporter.event('node.listening', {
      node_id: this.node_id,
      listen_port: this.config.listen_port,
      egress_port: this.config.egress_port
    })

    const first = await this.sendHeartbeat()
    if (first) {
      this.machine.transition(NodeState.ONLINE)
    }

    this.scheduleHeartbeat()
    this.persistInfo()

    return { node_id: this.node_id, status: this.machine.state }
  }

  /**
   * Stops the daemon gracefully and releases every resource.
   *
   * @param {string} [reason='signal'] - Drain trigger
   * @returns {Promise<{status: string, drained: boolean}>} Stop receipt
   */
  async drain(reason = 'signal') {
    if (this.draining) {
      return { status: this.machine.state, drained: true }
    }

    this.draining = true
    this.clearHeartbeat()

    if (!this.machine.transition(NodeState.DRAINING) && this.machine.state !== NodeState.DRAINING) {
      this.machine.transition(NodeState.OFFLINE)
    }

    this.reporter.event('node.draining', { reason, timeout: this.config.drain_timeout })

    try {
      await this.client.drain(this.nodeKey)
    } catch (err) {
      this.reporter.event('node.drain_notify_failed', { error: err.message })
    }

    await Promise.race([this.closeServers(), sleep(this.config.drain_timeout)])

    this.machine.transition(NodeState.OFFLINE)
    this.persistInfo()
    this.reporter.event('node.offline', { node_id: this.node_id })
    releaseDrainWaiters(this.config.waiters_path)
    removePid(this.config.pid_path)

    return { status: this.machine.state, drained: true }
  }

  /**
   * Emits the current daemon record.
   *
   * @returns {Object} Status payload
   */
  status() {
    return {
      running: true,
      pid: process.pid,
      node_id: this.node_id,
      state: this.machine.state,
      started_at: this.startedAt,
      listen_port: this.config.listen_port,
      egress_port: this.config.egress_port,
      granted: this.grant !== null
    }
  }

  // Private Methods

  installSignalHandlers() {
    const terminate = signal => {
      this.reporter.event('node.signal', { signal })
      this.drain(signal).then(() => process.exit(ExitCode.SUCCESS))
    }

    process.once('SIGTERM', () => terminate('SIGTERM'))
    process.once('SIGINT', () => terminate('SIGINT'))
    process.on('SIGUSR1', () => {
      this.reporter.event('node.signal', { signal: 'SIGUSR1' })
      this.sendHeartbeat().catch(() => {})
    })
    process.once('SIGUSR2', () => {
      this.reporter.event('node.signal', { signal: 'SIGUSR2' })
      this.drain('SIGUSR2').then(() => process.exit(ExitCode.SUCCESS))
    })
  }

  async handshake() {
    this.machine.transition(NodeState.HELLO)
    const hardware = collectHardware()
    const fingerprint = computeFingerprint()

    const payload = {
      name: this.config.name || fingerprint.hostname,
      module: this.config.module,
      listen_port: this.config.listen_port,
      hardware,
      server: { fingerprint: fingerprint.fingerprint },
      provider: this.config.provider || undefined,
      endpoints: [...this.config.routes, ...DEFAULT_INTERNAL_ROUTES]
    }

    let response
    try {
      response = await this.client.hello(this.grant, payload)
    } catch (err) {
      this.machine.transition(NodeState.OFFLINE)
      const failure = new Error('registration rejected: ' + err.message)
      failure.exit_code = err.status === 401 || err.status === 403 ? ExitCode.ADMISSION_REJECTED : ExitCode.NETWORK_ERROR
      throw failure
    }

    this.node_id = response.node_id
    this.nodeKey = response.node_key

    if (!this.machine.transition(NodeState.STARTING)) {
      throw new Error('illegal lifecycle transition to starting from ' + this.machine.state)
    }

    this.ingress.setNodeKey(this.nodeKey)
    this.egress.setNodeKey(this.nodeKey)
    this.reporter.event('node.registered', { node_id: this.node_id, status: response.status })

    if (this.config.drain_on_start === true) {
      registerDrainWaiter(this.config.waiters_path, this.config.waiters_path + '/on-start')
    }
  }

  async sendHeartbeat() {
    if (this.heartbeatInFlight || this.draining) {
      return false
    }

    this.heartbeatInFlight = true
    const hardware = collectHardware()

    try {
      await this.client.heartbeat(this.nodeKey, {
        status: this.machine.state === NodeState.DRAINING ? 'draining' : 'online',
        metrics: hardware
      })
      this.attempts = 0

      if (this.machine.state === NodeState.STARTING && this.machine.transition(NodeState.ONLINE)) {
        this.persistInfo()
        this.reporter.event('node.online', { node_id: this.node_id })
      }

      return true
    } catch (err) {
      if (err.status === 401) {
        await this.recoverSession()
      } else {
        this.attempts++
        this.reporter.event('node.heartbeat_failed', { attempt: this.attempts, error: err.message })
      }

      return false
    } finally {
      this.heartbeatInFlight = false
    }
  }

  async recoverSession() {
    if (this.attempts >= MAX_RECONNECT_ATTEMPTS) {
      this.reporter.event('node.reconnect_exhausted', { attempts: this.attempts })
      this.machine.transition(NodeState.OFFLINE)
      return
    }

    this.attempts++
    const delay = Math.min(MAX_RECONNECT_DELAY, HEARTBEAT_INTERVAL * 2 ** this.attempts)
    this.reporter.event('node.recovering', { attempt: this.attempts, delay })
    await sleep(delay)

    try {
      await this.handshake()
      this.reporter.event('node.recovered', { node_id: this.node_id })
    } catch (err) {
      this.reporter.event('node.recovery_failed', { error: err.message })
    }
  }

  scheduleHeartbeat() {
    this.clearHeartbeat()
    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat().catch(() => {})
    }, HEARTBEAT_INTERVAL)
    this.heartbeatTimer.unref?.()
  }

  clearHeartbeat() {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  async closeServers() {
    await Promise.all([this.ingress.close(), this.egress.close()])
  }

  persistInfo() {
    writeInfo(this.config.info_path, this.status())
  }

}

// Utilities

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}
