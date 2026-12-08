/**
 * Ingress reverse proxy.
 * Terminates node-local traffic, verifies the dynamic origin proof, exposes the mandatory
 * drain control route, and forwards to the application upstream without leaking the proof.
 *
 * @see docs/03-configuration-and-ingress-egress.md
 */

import http from 'node:http'
import net from 'node:net'
import { URL } from 'node:url'

import { DEFAULT_REQUEST_TIMEOUT, NodeState, TokenPrefix } from '../constants.js'
import { constantTimeEqual } from '../cluster/crypto.js'

// Object

export class IngressProxy {

  // Object

  /**
   * Creates the ingress proxy.
   *
   * @param {Object} options - Proxy options
   * @param {Object} options.config - Resolved configuration
   * @param {Object} options.machine - Lifecycle machine
   * @param {Function} options.on_drain - Drain callback
   * @param {Object} [options.logger=console] - Logger
   */
  constructor({ config, machine, on_drain, logger = console }) {
    // Verifications
    if (!config || typeof config !== 'object') {
      throw new TypeError('config must be an object')
    } else if (!machine || typeof machine.isRoutable !== 'function') {
      throw new TypeError('machine must expose isRoutable')
    } else if (typeof on_drain !== 'function') {
      throw new TypeError('on_drain must be a function')
    }

    this.config = config
    this.machine = machine
    this.on_drain = on_drain
    this.logger = logger
    this.nodeKey = null
    this.upstream = new URL(config.upstream)
    this.server = http.createServer((request, response) => this.handle(request, response))
    this.server.on('upgrade', (request, socket, head) => this.handleUpgrade(request, socket, head))
    this.server.on('clientError', (err, socket) => {
      if (socket.writable) {
        socket.end('HTTP/1.1 400 Bad Request\r\n\r\n')
      }
    })
  }

  // Public Methods

  /**
   * Starts listening on the configured port.
   *
   * @returns {Promise<{host: string, port: number}>} Bound address
   */
  listen() {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(this.config.listen_port, this.config.listen_host, () => {
        this.server.removeListener('error', reject)
        resolve({ host: this.config.listen_host, port: this.config.listen_port })
      })
    })
  }

  /**
   * Stops accepting connections and closes the listener.
   *
   * @returns {Promise<void>} Resolves once closed
   */
  close() {
    return new Promise(resolve => {
      this.server.close(() => resolve())
      this.server.closeAllConnections?.()
    })
  }

  /**
   * Installs the volatile node key used for origin proof verification.
   *
   * @param {string} nodeKey - `ndk.` credential
   * @returns {void}
   */
  setNodeKey(nodeKey) {
    // Verifications
    if (typeof nodeKey !== 'string' || !nodeKey.startsWith(TokenPrefix.NODE_KEY)) {
      throw new TypeError('nodeKey must start with ' + TokenPrefix.NODE_KEY)
    }

    this.nodeKey = nodeKey
  }

  // Private Methods

  handle(request, response) {
    const pathname = new URL(request.url, 'http://' + (request.headers.host || 'localhost')).pathname

    if (!this.verifyOrigin(request)) {
      this.reject(response, 403, 'forbidden: missing or invalid origin proof')
      return
    }

    if (pathname === '/drain' && request.method === 'POST') {
      this.on_drain('edge')
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ success: true, status: NodeState.DRAINING }))
      return
    }

    if (!this.machine.isRoutable()) {
      this.reject(response, 503, 'service unavailable: node is ' + this.machine.state.toLowerCase())
      return
    }

    this.forward(request, response)
  }

  handleUpgrade(request, socket, head) {
    if (!this.verifyOrigin(request)) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
      return
    }

    const upstream = net.connect({
      host: this.upstream.hostname,
      port: Number(this.upstream.port) || 80
    }, () => {
      const headers = Object.assign({}, request.headers, {
        host: this.upstream.host,
        connection: 'Upgrade',
        upgrade: request.headers.upgrade
      })

      delete headers['x-worker-authorization']

      let handshake = request.method + ' ' + request.url + ' HTTP/1.1\r\n'
      for (const [name, value] of Object.entries(headers)) {
        handshake += name + ': ' + (Array.isArray(value) ? value.join(', ') : value) + '\r\n'
      }
      handshake += '\r\n'

      upstream.write(handshake)
      if (head && head.length > 0) {
        upstream.write(head)
      }

      upstream.pipe(socket)
      socket.pipe(upstream)
    })

    upstream.on('error', () => socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'))
    socket.on('error', () => upstream.destroy())
  }

  forward(request, response) {
    const headers = Object.assign({}, request.headers, {
      host: this.upstream.host,
      'x-forwarded-for': request.headers['x-forwarded-for'] || request.socket.remoteAddress,
      'x-forwarded-proto': 'https'
    })

    delete headers['x-worker-authorization']
    delete headers['x-node-id']
    delete headers['x-node-module']

    const upstreamRequest = http.request({
      protocol: this.upstream.protocol,
      hostname: this.upstream.hostname,
      port: Number(this.upstream.port) || 80,
      method: request.method,
      path: request.url,
      headers,
      timeout: DEFAULT_REQUEST_TIMEOUT
    }, upstreamResponse => {
      response.writeHead(upstreamResponse.statusCode, upstreamResponse.headers)
      upstreamResponse.pipe(response)
    })

    upstreamRequest.on('timeout', () => upstreamRequest.destroy(new Error('upstream timeout')))
    upstreamRequest.on('error', () => this.reject(response, 502, 'bad gateway: upstream unreachable'))
    request.pipe(upstreamRequest)
  }

  verifyOrigin(request) {
    const presented = request.headers['x-worker-authorization']
    if (this.nodeKey === null || typeof presented !== 'string') {
      return false
    }

    return constantTimeEqual(presented, 'NodeKey ' + this.nodeKey)
  }

  reject(response, status, error) {
    if (response.headersSent) {
      response.end()
      return
    }

    response.writeHead(status, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ success: false, error }))
  }

}
