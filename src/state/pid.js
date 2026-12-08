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
 * @param {string} runtime_root - Runtime root directory
 * @returns {void}
 */
export function ensureRuntimeDirectory(runtime_root) {
  fs.mkdirSync(runtime_root, { recursive: true, mode: BASE_DIRECTORY_MODE })
}

/**
 * Reads the recorded process identifier.
 *
 * @param {string} pid_path - PID file path
 * @returns {number|null} Live identifier or null when absent or stale
 */
export function readPid(pid_path) {
  if (!fs.existsSync(pid_path)) {
    return null
  }

  const raw = fs.readFileSync(pid_path, 'utf8').trim()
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
 * @param {string} pid_path - PID file path
 * @returns {void}
 */
export function writePid(pid_path) {
  ensureRuntimeDirectory(path.dirname(pid_path))
  fs.writeFileSync(pid_path, String(process.pid) + '\n', { mode: 0o644 })
}

/**
 * Removes the PID file when it belongs to the current process.
 *
 * @param {string} pid_path - PID file path
 * @returns {void}
 */
export function removePid(pid_path) {
  const recorded = readPid(pid_path)
  if (recorded !== null && recorded !== process.pid) {
    return
  }

  fs.rmSync(pid_path, { force: true })
}

/**
 * Persists the daemon information record.
 *
 * @param {string} info_path - Information file path
 * @param {Object} info - Information payload
 * @returns {void}
 */
export function writeInfo(info_path, info) {
  ensureRuntimeDirectory(path.dirname(info_path))
  fs.writeFileSync(info_path, JSON.stringify(info) + '\n', { mode: 0o644 })
}

/**
 * Reads the daemon information record.
 *
 * @param {string} info_path - Information file path
 * @returns {Object|null} Parsed record or null when absent
 */
export function readInfo(info_path) {
  if (!fs.existsSync(info_path)) {
    return null
  }

  try {
    return JSON.parse(fs.readFileSync(info_path, 'utf8'))
  } catch (err) {
    return null
  }
}

/**
 * Registers a drain waiter socket so an external client can observe completion.
 *
 * @param {string} waiters_path - Waiter directory
 * @param {string} socketPath - Requested socket path
 * @returns {void}
 */
export function registerDrainWaiter(waiters_path, socketPath) {
  ensureRuntimeDirectory(waiters_path)
  fs.writeFileSync(socketPath, String(process.pid) + '\n', { mode: 0o644 })
}

/**
 * Releases every drain waiter socket.
 *
 * @param {string} waiters_path - Waiter directory
 * @returns {void}
 */
export function releaseDrainWaiters(waiters_path) {
  if (!fs.existsSync(waiters_path)) {
    return
  }

  for (const entry of fs.readdirSync(waiters_path)) {
    fs.rmSync(path.join(waiters_path, entry), { force: true })
  }
}
