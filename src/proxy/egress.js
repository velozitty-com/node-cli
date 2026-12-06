/**
 * Egress forward proxy.
 * Stamps outbound platform calls with the volatile node key and refuses to proxy anything
 * outside the declared platform hosts.
 *
 * @see docs/03-configuration-and-ingress-egress.md
 */

import http from 'node:http'
import net from 'node:net'
import { URL } from 'node:url'

// Object

export class EgressProxy {

  // Object

  /**
   * Creates the egress proxy.
   *
   * @param {Object} options - Proxy options
   * @param {Object} options.config - Resolved configuration
   * @param {Object} [options.logger=console] - Logger
   */
  constructor({ config, logger = console }) {
    // Verifications
    if (!config || typeof config !== 'object') {
      throw new TypeError('config must be an object')
    } else if (typeof config.egressPort !== 'number') {
      throw new TypeError('config.egressPort must be a number')
    }

    this.config = config
    this.logger = logger
    this.nodeKey = null
    this.allowedHosts = buildAllowedHosts(config)
    this.server = http.createServer((request, response) => this.handle(request, response))
    this.server.on('connect', (request, socket, head) => this.handleConnect(request, socket, head))
  }

  // Public Methods

  /**
   * Starts listening on the configured egress port.
   *
   * @returns {Promise<{host: string, port: number}>} Bound address
   */
  listen() {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(this.config.egressPort, this.config.egressBindHost, () => {
        this.server.removeListener('error', reject)
        resolve({ host: this.config.egressBindHost, port: this.config.egressPort })
      })
    })
  }

  /**
   * Stops the proxy.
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
   * Installs the volatile node key injected into outbound platform calls.
   *
   * @param {string|null} nodeKey - `ndk.` credential or null
   * @returns {void}
   */
  setNodeKey(nodeKey) {
    this.nodeKey = nodeKey
  }

  // Private Methods

  handle(request, response) {
    const target = parseTarget(request.url)
    if (target === null || !this.isAllowed(target.hostname)) {
      this.reject(response, 403, 'forbidden: host is not part of the declared platform')
      return
    }

    const headers = Object.assign({}, request.headers)
    delete headers['proxy-authorization']
    delete headers['proxy-connection']

    if (this.nodeKey !== null) {
      headers['x-worker-authorization'] = 'NodeKey ' + this.nodeKey
      headers['x-node-id'] = this.config.name
    }

    const upstream = http.request({
      hostname: target.hostname,
      port: Number(target.port) || 80,
      method: request.method,
      path: target.pathname + target.search,
      headers: Object.assign(headers, { host: target.host })
    }, upstreamResponse => {
      response.writeHead(upstreamResponse.statusCode, upstreamResponse.headers)
      upstreamResponse.pipe(response)
    })

    upstream.on('error', () => this.reject(response, 502, 'bad gateway: upstream unreachable'))
    request.pipe(upstream)
  }

  handleConnect(request, socket, head) {
    const [hostname, rawPort] = String(request.url).split(':')
    const port = Number(rawPort) || 443

    if (!this.isAllowed(hostname)) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
      return
    }

    const upstream = net.connect({ host: hostname, port }, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head && head.length > 0) {
        upstream.write(head)
      }
      upstream.pipe(socket)
      socket.pipe(upstream)
    })

    upstream.on('error', () => socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'))
    socket.on('error', () => upstream.destroy())
  }

  isAllowed(hostname) {
    return this.allowedHosts.has(String(hostname).toLowerCase())
  }

  reject(response, status, error) {
    response.writeHead(status, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ success: false, error }))
  }

}

// Utilities

function parseTarget(rawUrl) {
  try {
    const parsed = new URL(rawUrl)
    return parsed
  } catch (err) {
    return null
  }
}

function buildAllowedHosts(config) {
  const hosts = new Set()
  const edge = config.edgeUrl ? new URL(config.edgeUrl).hostname.toLowerCase() : null

  if (edge !== null) {
    hosts.add(edge)
  }

  if (config.domain) {
    hosts.add(String(config.domain).toLowerCase())
  }

  for (const alias of config.aliases || []) {
    hosts.add(String(alias).toLowerCase())
  }

  for (const host of config.allowedHosts || []) {
    hosts.add(String(host).toLowerCase())
  }

  return hosts
}
