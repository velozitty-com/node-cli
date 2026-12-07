/**
 * Command dispatcher.
 * Implements the eight canonical commands with a uniform envelope contract and the NDJSON
 * event stream used by the SDK.
 *
 * @see docs/02-cli-specification.md
 */

import process from 'node:process'

import { ExitCode } from './constants.js'
import { loadConfig, parseArgv, validateInitConfig } from './config.js'
import { Reporter } from './reporter.js'
import { Daemon } from './daemon.js'
import { EdgeClient } from './cluster/client.js'
import { enrollNode } from './cluster/enroll.js'
import { readGrant, removeGrant } from './cluster/crypto.js'
import { runBenchmark, computeFingerprint, collectHardware } from './hardware/sysinfo.js'
import { readPid, readInfo, removePid, ensureRuntimeDirectory } from './state/pid.js'

// Static

export const COMMANDS = Object.freeze([
  'init',
  'drain',
  'notify',
  'stop',
  'status',
  'enroll',
  'benchmark',
  'fingerprint'
])

/**
 * Executes one CLI invocation.
 *
 * @param {string[]} argv - Argument vector without the runtime and script prefixes
 * @returns {Promise<number>} Process exit code
 */
export async function runCli(argv) {
  const { command, options } = parseArgv(argv)
  const reporter = new Reporter({ json: options.json === true || options.json === 'true' })

  if (command === null || command === 'help' || options.help === true) {
    printHelp(reporter)
    return ExitCode.SUCCESS
  }

  if (!COMMANDS.includes(command)) {
    reporter.error('unknown command: ' + command + '; expected one of ' + COMMANDS.join(', '))
    return ExitCode.VALIDATION_ERROR
  }

  try {
    return await dispatch(command, options, reporter)
  } catch (err) {
    reporter.error(err.message)
    return err.exitCode !== undefined ? err.exitCode : ExitCode.VALIDATION_ERROR
  }
}

// Utilities

async function dispatch(command, options, reporter) {
  if (command === 'init') {
    const config = loadConfig(options)
    validateInitConfig(config)
    const daemon = new Daemon({ config, reporter })
    const record = await daemon.start()
    reporter.success(record, 'node ' + record.node_id + ' is ' + record.status)
    await waitForever()
    return ExitCode.SUCCESS
  }

  if (command === 'status') {
    return executeStatus(options, reporter)
  }

  if (command === 'stop') {
    return executeStop(options, reporter)
  }

  if (command === 'drain') {
    return executeDrain(options, reporter)
  }

  if (command === 'notify') {
    return executeNotify(options, reporter)
  }

  if (command === 'enroll') {
    return executeEnroll(options, reporter)
  }

  if (command === 'benchmark') {
    const report = runBenchmark({ iterations: integerOption(options.iterations, 100000) })
    reporter.success(report, JSON.stringify(report, null, 2))
    return ExitCode.SUCCESS
  }

  if (command === 'fingerprint') {
    const record = Object.assign(computeFingerprint(), { hardware: collectHardware() })
    reporter.success(record, record.fingerprint)
    return ExitCode.SUCCESS
  }

  reporter.error('unhandled command: ' + command)
  return ExitCode.VALIDATION_ERROR
}

function executeStatus(options, reporter) {
  const config = loadConfig(options)
  const pid = readPid(config.pidPath)

  if (pid === null) {
    reporter.success({ running: false, pid: null }, 'node is not running')
    return ExitCode.SUCCESS
  }

  const info = readInfo(config.infoPath) || {}
  const record = Object.assign({ running: true, pid }, info, { granted: readGrant(config.grantPath) !== null })
  reporter.success(record, 'node running with pid ' + pid + ' in state ' + (record.state || 'unknown'))
  return ExitCode.SUCCESS
}

async function executeStop(options, reporter) {
  const config = loadConfig(options)
  const pid = readPid(config.pidPath)

  if (pid === null) {
    reporter.success({ running: false, stopped: true }, 'node is not running')
    return ExitCode.SUCCESS
  }

  const timeout = integerOption(options.timeout, 10000)
  process.kill(pid, 'SIGTERM')

  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    await sleep(250)
    if (readPid(config.pidPath) === null) {
      removePid(config.pidPath)
      reporter.success({ running: false, stopped: true, pid }, 'node stopped gracefully')
      return ExitCode.SUCCESS
    }
  }

  process.kill(pid, 'SIGKILL')
  removePid(config.pidPath)
  reporter.success({ running: false, stopped: true, pid, forced: true }, 'node terminated after ' + timeout + ' milliseconds')
  return ExitCode.SUCCESS
}

async function executeDrain(options, reporter) {
  const config = loadConfig(options)
  const pid = readPid(config.pidPath)

  if (pid === null) {
    reporter.error('node is not running; nothing to drain')
    return ExitCode.STATE_CONFLICT
  }

  process.kill(pid, 'SIGUSR2')
  const deadline = Date.now() + integerOption(options.timeout, config.drain_timeout)
  const infoPath = config.infoPath

  while (Date.now() < deadline) {
    await sleep(250)
    const info = readInfo(infoPath)
    if (info !== null && info.state === 'OFFLINE') {
      reporter.success({ drained: true, pid, status: 'offline' }, 'node drained and offline')
      return ExitCode.SUCCESS
    }
  }

  reporter.success({ drained: false, pid, status: 'draining' }, 'drain requested; the node is still shutting down')
  return ExitCode.SUCCESS
}

function executeNotify(options, reporter) {
  const config = loadConfig(options)
  const pid = readPid(config.pidPath)

  if (pid === null) {
    reporter.error('node is not running; cannot signal')
    return ExitCode.STATE_CONFLICT
  }

  process.kill(pid, 'SIGUSR1')
  reporter.success({ notified: true, pid, signal: 'SIGUSR1' }, 'node signalled to report immediately')
  return ExitCode.SUCCESS
}

async function executeEnroll(options, reporter) {
  const config = loadConfig(options)
  validateInitConfig(config)

  const client = new EdgeClient({ edgeUrl: config.edgeUrl })
  const approved = await enrollNode(client, config, reporter)
  reporter.success({ node_id: approved.nodeId, grant_path: config.grantPath }, 'grant persisted at ' + config.grantPath)
  return ExitCode.SUCCESS
}

function printHelp(reporter) {
  const usage = [
    'Usage: cloudflare-node <command> [options]',
    '',
    'Commands:',
    '  init         Start the sidecar daemon (enrolls when no grant exists)',
    '  drain        Request graceful draining through the running daemon',
    '  notify       Signal the daemon to report liveness immediately',
    '  stop         Terminate the daemon, escalating to SIGKILL after the timeout',
    '  status       Report the recorded process and lifecycle state',
    '  enroll       Submit enrollment and persist the approved grant',
    '  benchmark    Run the deterministic hardware benchmark',
    '  fingerprint  Print the deterministic host fingerprint',
    '',
    'Global options:',
    '  --json           Emit machine-readable envelopes and NDJSON events',
    '  --config <path>  Load a JSON configuration file',
    '  --edge-url <url> Cluster base URL (or --domain <apex>)',
    '  --root <path>    Configuration root (default /etc/cloudflare-nodes)',
    '  --runtime-root   Runtime root (default /run/cloudflare-nodes)'
  ].join('\n')

  if (reporter.json) {
    reporter.success({ commands: COMMANDS }, usage)
    return
  }

  reporter.info(usage)
}

function integerOption(value, fallback) {
  const parsed = parseInt(value, 10)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

function waitForever() {
  return new Promise(() => {})
}

export { ensureRuntimeDirectory }
