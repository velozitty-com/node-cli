/**
 * Enrollment workflow.
 * Submits the host profile, polls the operator decision, and persists the resulting grant.
 *
 * @see docs/01-architecture-and-lifecycle.md
 */

import crypto from 'node:crypto'

import { ENROLL_POLL_INTERVAL, ENROLL_TIMEOUT, ExitCode } from '../constants.js'
import { collectHardware, computeFingerprint } from '../hardware/sysinfo.js'
import { writeGrant } from './crypto.js'

// Static

/**
 * Builds the enrollment payload from a resolved configuration.
 *
 * @param {Object} config - Resolved configuration
 * @returns {Object} Enrollment payload
 */
export function buildEnrollmentPayload(config) {
  const hardware = collectHardware()
  const fingerprint = computeFingerprint()

  return {
    name: config.name || defaultName(fingerprint.hostname),
    module: config.module,
    addresses: config.addresses || [],
    listen_port: config.listen_port,
    hardware,
    server: { fingerprint: fingerprint.fingerprint },
    provider: config.provider || undefined
  }
}

/**
 * Runs the enrollment workflow until the operator approves or rejects.
 *
 * @param {Object} client - Edge client
 * @param {Object} config - Resolved configuration
 * @param {Object} reporter - Output reporter
 * @param {Object} [options={}] - Workflow options
 * @param {number} [options.timeout=ENROLL_TIMEOUT] - Polling deadline in milliseconds
 * @param {number} [options.interval=ENROLL_POLL_INTERVAL] - Polling cadence in milliseconds
 * @returns {Promise<{grant: string, node_id: string}>} Approved admission record
 */
export async function enrollNode(client, config, reporter, { timeout = ENROLL_TIMEOUT, interval = ENROLL_POLL_INTERVAL } = {}) {
  // Verifications
  if (!client || typeof client.enroll !== 'function') {
    throw new TypeError('client must expose an enroll method')
  } else if (!Number.isInteger(timeout) || timeout <= 0) {
    throw new TypeError('timeout must be a positive integer')
  }

  const payload = buildEnrollmentPayload(config)
  reporter.event('enroll.submitted', { name: payload.name, module: payload.module })

  const submitted = await client.enroll(payload)
  const id = submitted.id
  if (typeof id !== 'string' || !id.startsWith('enr.')) {
    throw new Error('edge did not return an enrollment identifier')
  }

  reporter.event('enroll.pending', { id })
  const deadline = Date.now() + timeout
  let attempt = 0

  while (Date.now() < deadline) {
    await sleep(interval)
    attempt++

    const status = await client.enrollStatus(id)

    if (status.status === 'approved') {
      if (typeof status.grant !== 'string' || typeof status.node_id !== 'string') {
        throw new Error('approval did not include a grant and node identifier')
      }

      writeGrant(config.grant_path, status.grant)
      reporter.event('enroll.approved', { id, node_id: status.node_id })
      return { grant: status.grant, node_id: status.node_id }
    } else if (status.status === 'rejected') {
      reporter.event('enroll.rejected', { id })
      const error = new Error('enrollment rejected by the operator')
      error.exit_code = ExitCode.ADMISSION_REJECTED
      throw error
    }

    reporter.event('enroll.waiting', { id, attempt })
  }

  throw new Error('enrollment timed out after ' + timeout + ' milliseconds')
}

// Utilities

function defaultName(hostname) {
  const slug = String(hostname).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
  return slug.length > 0 ? slug.slice(0, 64) : 'node-' + crypto.randomBytes(4).toString('hex')
}

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}
