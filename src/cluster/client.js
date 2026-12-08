/**
 * Edge protocol client.
 * Speaks exclusively to the cluster coordinator endpoints with bounded timeouts and
 * fail-fast error classification.
 *
 * @see docs/03-configuration-and-ingress-egress.md
 * @see docs/02-lifecycle-endpoints.md
 */

import {
  EDGE_ENROLL_PATH,
  EDGE_ENROLL_STATUS_PATH,
  EDGE_HELLO_PATH,
  EDGE_HEARTBEAT_PATH,
  EDGE_DRAIN_PATH,
  EDGE_AUDIT_PATH,
  DEFAULT_REQUEST_TIMEOUT,
  TokenPrefix
} from '../constants.js'

// Object

export class EdgeClient {

  // Object

  /**
   * Creates an edge client.
   *
   * @param {Object} options - Client options
   * @param {string} options.edge_url - Cluster base URL
   * @param {number} [options.timeout=DEFAULT_REQUEST_TIMEOUT] - Request timeout in milliseconds
   * @param {Function} [options.fetch_impl=globalThis.fetch] - Fetch implementation
   */
  constructor({ edge_url, timeout = DEFAULT_REQUEST_TIMEOUT, fetch_impl = globalThis.fetch } = {}) {
    // Verifications
    if (typeof edge_url !== 'string' || !edge_url.startsWith('http')) {
      throw new TypeError('edge_url must be a valid http url')
    } else if (typeof timeout !== 'number' || timeout <= 0) {
      throw new TypeError('timeout must be a positive number')
    } else if (typeof fetch_impl !== 'function') {
      throw new TypeError('fetch_impl must be a function')
    }

    this.edge_url = edge_url.endsWith('/') ? edge_url.slice(0, -1) : edge_url
    this.timeout = timeout
    this.fetch_impl = fetch_impl
  }

  // Public Methods

  /**
   * Submits an enrollment request.
   *
   * @param {Object} payload - Enrollment payload
   * @returns {Promise<Object>} Edge response data
   */
  async enroll(payload) {
    return this.request('POST', EDGE_ENROLL_PATH, payload)
  }

  /**
   * Queries an enrollment disposition.
   *
   * @param {string} id - Enrollment identifier
   * @returns {Promise<Object>} Edge response data
   */
  async enrollStatus(id) {
    return this.request('GET', EDGE_ENROLL_STATUS_PATH + '?id=' + encodeURIComponent(id))
  }

  /**
   * Executes the registration handshake.
   *
   * @param {string} grant - Admission grant
   * @param {Object} payload - Handshake payload
   * @returns {Promise<Object>} Handshake record with node identifier and volatile key
   */
  async hello(grant, payload) {
    return this.request('POST', EDGE_HELLO_PATH, payload, { Authorization: 'NodeGrant ' + grant })
  }

  /**
   * Reports liveness and telemetry.
   *
   * @param {string} nodeKey - Volatile node key
   * @param {Object} payload - Heartbeat payload
   * @returns {Promise<Object>} Acknowledgment
   */
  async heartbeat(nodeKey, payload) {
    return this.request('PUT', EDGE_HEARTBEAT_PATH, payload, { Authorization: 'NodeKey ' + nodeKey })
  }

  /**
   * Requests graceful draining on the edge.
   *
   * @param {string} nodeKey - Volatile node key
   * @returns {Promise<Object>} Drain acknowledgment
   */
  async drain(nodeKey) {
    return this.request('POST', EDGE_DRAIN_PATH, {}, { Authorization: 'NodeKey ' + nodeKey })
  }

  /**
   * Submits an audit batch.
   *
   * @param {string} nodeKey - Volatile node key
   * @param {Array<Object>} events - Audit records
   * @returns {Promise<Object>} Ingestion receipt
   */
  async audit(nodeKey, events) {
    return this.request('POST', EDGE_AUDIT_PATH, { events }, { Authorization: 'NodeKey ' + nodeKey })
  }

  /**
   * Executes an arbitrary request against the coordinator.
   *
   * @param {string} method - Uppercase HTTP verb
   * @param {string} pathname - Path with optional query string
   * @param {Object|null} [body=null] - JSON payload
   * @param {Object} [headers={}] - Additional headers
   * @returns {Promise<Object>} Parsed `data` payload, flat envelope, or error
   */
  async request(method, pathname, body = null, headers = {}) {
    const requestHeaders = Object.assign({ 'Content-Type': 'application/json' }, headers)
    const init = {
      method,
      headers: requestHeaders,
      signal: AbortSignal.timeout(this.timeout)
    }

    if (body !== null && method !== 'GET' && method !== 'HEAD') {
      init.body = JSON.stringify(body)
    }

    let response
    try {
      response = await this.fetch_impl(this.edge_url + pathname, init)
    } catch (err) {
      throw new Error('edge request failed: ' + err.message)
    }

    const text = await response.text()
    let payload
    try {
      payload = text.length > 0 ? JSON.parse(text) : {}
    } catch (err) {
      throw new Error('edge returned a non-json response with status ' + response.status)
    }

    if (!response.ok || payload.success === false) {
      const error = new Error(payload.error || 'edge responded with status ' + response.status)
      error.status = response.status
      error.retry_after = response.headers.get('retry-after')
      throw error
    }

    return payload
  }

  /**
   * Reports whether a token is a canonical node grant.
   *
   * @param {string} token - Candidate credential
   * @returns {boolean} True when the grammar matches
   */
  static isGrant(token) {
    return typeof token === 'string' && token.startsWith(TokenPrefix.GRANT)
  }

}
