/**
 * Process identification, information records, and drain waiter registry.
 * Guarantees single-instance operation per host and lets external tooling observe the
 * daemon without a control socket.
 *
 * @see docs/01-architecture-and-lifecycle.md
 */

import fs from 'node:fs'
import path from 'node:path'

import { BASE_DIRECTORY_MODE } from '../constants.js'

// Static

/**
 * Ensures the runtime directory exists with the canonical mode.
 *
 * @param {string} runtimeRoot - Runtime root directory
 * @returns {void}
 */
export function ensureRuntimeDirectory(runtimeRoot) {
  fs.mkdirSync(runtimeRoot, { recursive: true, mode: BASE_DIRECTORY_MODE })
}

/**
 * Reads the recorded process identifier.
 *
 * @param {string} pidPath - PID file path
 * @returns {number|null} Live identifier or null when absent or stale
 */
export function readPid(pidPath) {
  if (!fs.existsSync(pidPath)) {
    return null
  }

  const raw = fs.readFileSync(pidPath, 'utf8').trim()
  const pid = parseInt(raw, 10)

  if (!Number.isInteger(pid) || pid <= 0) {
    return null
  }

  try {
    process.kill(pid, 0)
    return pid
  } catch (err) {
    if (err.code === 'EPERM') {
      return pid
    }

    return null
  }
}

/**
 * Writes the current process identifier atomically.
 *
 * @param {string} pidPath - PID file path
 * @returns {void}
 */
export function writePid(pidPath) {
  ensureRuntimeDirectory(path.dirname(pidPath))
  fs.writeFileSync(pidPath, String(process.pid) + '\n', { mode: 0o644 })
}

/**
 * Removes the PID file when it belongs to the current process.
 *
 * @param {string} pidPath - PID file path
 * @returns {void}
 */
export function removePid(pidPath) {
  const recorded = readPid(pidPath)
  if (recorded !== null && recorded !== process.pid) {
    return
  }

  fs.rmSync(pidPath, { force: true })
}

/**
 * Persists the daemon information record.
 *
 * @param {string} infoPath - Information file path
 * @param {Object} info - Information payload
 * @returns {void}
 */
export function writeInfo(infoPath, info) {
  ensureRuntimeDirectory(path.dirname(infoPath))
  fs.writeFileSync(infoPath, JSON.stringify(info) + '\n', { mode: 0o644 })
}

/**
 * Reads the daemon information record.
 *
 * @param {string} infoPath - Information file path
 * @returns {Object|null} Parsed record or null when absent
 */
export function readInfo(infoPath) {
  if (!fs.existsSync(infoPath)) {
    return null
  }

  try {
    return JSON.parse(fs.readFileSync(infoPath, 'utf8'))
  } catch (err) {
    return null
  }
}

/**
 * Registers a drain waiter socket so an external client can observe completion.
 *
 * @param {string} waitersPath - Waiter directory
 * @param {string} socketPath - Requested socket path
 * @returns {void}
 */
export function registerDrainWaiter(waitersPath, socketPath) {
  ensureRuntimeDirectory(waitersPath)
  fs.writeFileSync(socketPath, String(process.pid) + '\n', { mode: 0o644 })
}

/**
 * Releases every drain waiter socket.
 *
 * @param {string} waitersPath - Waiter directory
 * @returns {void}
 */
export function releaseDrainWaiters(waitersPath) {
  if (!fs.existsSync(waitersPath)) {
    return
  }

  for (const entry of fs.readdirSync(waitersPath)) {
    fs.rmSync(path.join(waitersPath, entry), { force: true })
  }
}
