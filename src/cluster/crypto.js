/**
 * Credential persistence and constant-time comparison.
 * Grants are the only credential written to disk and are always stored at mode 0600.
 *
 * @see docs/03-configuration-and-ingress-egress.md
 * @see docs/04-security-and-rate-limiting.md
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

import { GRANT_FILE_MODE, BASE_DIRECTORY_MODE, TokenPrefix } from '../constants.js'

// Static

/**
 * Persists an admission grant atomically with the canonical restrictive mode.
 *
 * @param {string} grant_path - Destination path
 * @param {string} token - `ngr.` grant token
 * @returns {void}
 * @throws {TypeError} When the token does not match the canonical grammar
 */
export function writeGrant(grant_path, token) {
  // Verifications
  if (typeof token !== 'string' || !token.startsWith(TokenPrefix.GRANT)) {
    throw new TypeError('grant must be a string starting with ' + TokenPrefix.GRANT)
  } else if (token.length < TokenPrefix.GRANT.length + 20) {
    throw new TypeError('grant must carry at least 20 characters of entropy')
  }

  fs.mkdirSync(path.dirname(grant_path), { recursive: true, mode: BASE_DIRECTORY_MODE })
  const temporary = grant_path + '.tmp'
  fs.writeFileSync(temporary, token + '\n', { mode: GRANT_FILE_MODE })
  fs.renameSync(temporary, grant_path)
  fs.chmodSync(grant_path, GRANT_FILE_MODE)
}

/**
 * Reads a persisted grant.
 *
 * @param {string} grant_path - Source path
 * @returns {string|null} Grant token or null when absent
 */
export function readGrant(grant_path) {
  if (!fs.existsSync(grant_path)) {
    return null
  }

  const token = fs.readFileSync(grant_path, 'utf8').trim()
  return token.length > 0 ? token : null
}

/**
 * Removes a persisted grant.
 *
 * @param {string} grant_path - Source path
 * @returns {boolean} True when a grant was removed
 */
export function removeGrant(grant_path) {
  if (!fs.existsSync(grant_path)) {
    return false
  }

  fs.rmSync(grant_path, { force: true })
  return true
}

/**
 * Compares two strings without leaking their common prefix length through timing.
 *
 * @param {string} left - First operand
 * @param {string} right - Second operand
 * @returns {boolean} True when both operands are identical
 */
export function constantTimeEqual(left, right) {
  // Verifications
  if (typeof left !== 'string' || typeof right !== 'string') {
    return false
  }

  const leftBuffer = Buffer.from(left, 'utf8')
  const rightBuffer = Buffer.from(right, 'utf8')
  const length = Math.max(leftBuffer.length, rightBuffer.length)
  const paddedLeft = Buffer.alloc(length, 0)
  const paddedRight = Buffer.alloc(length, 0)

  leftBuffer.copy(paddedLeft)
  rightBuffer.copy(paddedRight)

  return crypto.timingSafeEqual(paddedLeft, paddedRight) && leftBuffer.length === rightBuffer.length
}

/**
 * Computes the canonical digest used by the perimeter token store.
 *
 * @param {string} token - Raw session token
 * @returns {string} Lowercase hexadecimal SHA-256 digest
 */
export function digestToken(token) {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex')
}
