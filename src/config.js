/**
 * Configuration loading, merging, and fail-fast validation.
 * Precedence is flags over the JSON configuration file over environment variables.
 * The runtime holds no implicit defaults for the edge origin: a node always knows where the
 * cluster lives, either through `--edge-url`, `--domain`, the file, or the environment.
 *
 * @see docs/03-configuration-and-ingress-egress.md
 */

import fs from 'node:fs'
import path from 'node:path'

import {
  DEFAULT_LISTEN_PORT,
  DEFAULT_EGRESS_PORT,
  DEFAULT_DRAIN_TIMEOUT,
  DEFAULT_ROOT,
  DEFAULT_RUNTIME_ROOT,
  DEFAULT_GRANT_NAME,
  DEFAULT_HOST
} from './constants.js'
import { validateEndpointManifest } from './route.js'

// Static

/**
 * Parses raw argument vectors into a command, an optional subcommand, and flags.
 *
 * @param {string[]} [args=[]] - Argument slice
 * @returns {{command: string|null, subcommand: string|null, options: Object}} Parsed invocation
 */
export function parse_argv(args = []) {
  // Verifications
  if (!Array.isArray(args)) {
    throw new TypeError('args must be an array of strings')
  }

  let command = null
  let subcommand = null
  const options = {}

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]

    if (!arg.startsWith('-')) {
      if (command === null) {
        command = arg
      } else if (subcommand === null) {
        subcommand = arg
      }
      continue
    }

    const isLong = arg.startsWith('--')
    const key = isLong ? arg.slice(2) : arg.slice(1)

    if (key.includes('=')) {
      const separator = key.indexOf('=')
      options[key.slice(0, separator)] = key.slice(separator + 1)
      continue
    }

    const next = args[i + 1]
    if (next !== undefined && !next.startsWith('-')) {
      options[key] = next
      i++
    } else {
      options[key] = true
    }
  }

  return { command, subcommand, options }
}

/**
 * Resolves the complete node configuration.
 *
 * @param {Object} [cliOptions={}] - Parsed flags
 * @returns {Object} Resolved configuration
 */
export function loadConfig(cliOptions = {}) {
  // Verifications
  if (!cliOptions || typeof cliOptions !== 'object') {
    throw new TypeError('cliOptions must be an object')
  }

  const fileConfig = readConfigFile(cliOptions.config)
  const env = process.env || {}
  const root = firstDefined(cliOptions.root, fileConfig.root, env.NODE_CLI_ROOT, DEFAULT_ROOT)
  const runtime_root = firstDefined(cliOptions['runtime-root'], fileConfig.runtime_root, env.NODE_CLI_RUNTIME_ROOT, DEFAULT_RUNTIME_ROOT)
  const routes = parseRoutes(firstDefined(cliOptions.routes, fileConfig.routes))
  const provider = parseProvider(cliOptions, fileConfig)

  const resolved = {
    edge_url: resolveEdgeUrl(cliOptions, fileConfig, env),
    domain: firstDefined(cliOptions.domain, fileConfig.domain, env.DOMAIN, null),
    name: firstDefined(cliOptions.name, fileConfig.name, env.NODE_NAME, null),
    module: firstDefined(cliOptions.module, fileConfig.module, env.MODULE, null),
    subdomain: firstDefined(cliOptions.subdomain, fileConfig.subdomain, env.SUBDOMAIN, null),
    upstream: firstDefined(cliOptions.upstream, fileConfig.upstream, env.UPSTREAM_URL, null),
    provider,
    listen_port: parseInteger(firstDefined(cliOptions['listen-port'], fileConfig.listen_port, env.LISTEN_PORT), DEFAULT_LISTEN_PORT),
    listen_host: firstDefined(cliOptions['listen-host'], fileConfig.listen_host, env.LISTEN_HOST, DEFAULT_HOST),
    egress_port: parseInteger(firstDefined(cliOptions['egress-port'], fileConfig.egress_port, env.EGRESS_PORT), DEFAULT_EGRESS_PORT),
    egress_bind_host: firstDefined(cliOptions['egress-bind-host'], fileConfig.egress_bind_host, env.EGRESS_BIND_HOST, DEFAULT_HOST),
    drain_timeout: parseInteger(firstDefined(cliOptions['drain-timeout'], fileConfig.drain_timeout, env.DRAIN_TIMEOUT), DEFAULT_DRAIN_TIMEOUT),
    grant_path: firstDefined(cliOptions.grant, fileConfig.grant, env.GRANT_PATH, path.join(root, DEFAULT_GRANT_NAME)),
    pid_path: path.join(runtime_root, 'node.pid'),
    info_path: path.join(runtime_root, 'node.info'),
    waiters_path: path.join(runtime_root, 'drain-waiters'),
    aliases: parseAliases(firstDefined(cliOptions.aliases, fileConfig.aliases, env.ALIASES)),
    addresses: parseAliases(firstDefined(cliOptions.addresses, fileConfig.addresses, env.NODE_ADDRESSES)),
    allowed_hosts: parseAliases(firstDefined(cliOptions['allowed-hosts'], fileConfig.allowed_hosts, env.ALLOWED_HOSTS)),
    drain_on_start: firstDefined(cliOptions['drain-on-start'], fileConfig.drain_on_start) === true,
    routes
  }

  return resolved
}

/**
 * Validates the configuration required by `init`.
 *
 * @param {Object} config - Resolved configuration
 * @returns {void}
 * @throws {TypeError} When a mandatory option is absent or malformed
 */
export function validateInitConfig(config) {
  // Verifications
  if (!config || typeof config !== 'object') {
    throw new TypeError('config must be an object')
  } else if (!config.module || typeof config.module !== 'string' || config.module.trim().length === 0) {
    throw new TypeError('--module is required and must be a non-empty string')
  } else if (!config.upstream || typeof config.upstream !== 'string' || !config.upstream.startsWith('http')) {
    throw new TypeError('--upstream is required and must be a valid http url')
  } else if (!Array.isArray(config.routes) || config.routes.length === 0) {
    throw new TypeError('--routes is required (array of route definitions or configured in JSON)')
  } else if (!config.edge_url || typeof config.edge_url !== 'string' || !config.edge_url.startsWith('http')) {
    throw new TypeError('--edge-url or --domain is required and must resolve to a valid http url')
  } else if (!Number.isInteger(config.listen_port) || config.listen_port < 1 || config.listen_port > 65535) {
    throw new TypeError('--listen-port must be an integer between 1 and 65535')
  } else if (!Number.isInteger(config.egress_port) || config.egress_port < 1 || config.egress_port > 65535) {
    throw new TypeError('--egress-port must be an integer between 1 and 65535')
  } else if (config.listen_port === config.egress_port) {
    throw new TypeError('--listen-port and --egress-port must differ')
  }

  const manifestViolation = validateEndpointManifest(config.routes)
  if (manifestViolation !== null) {
    throw new TypeError(manifestViolation)
  }

  if (config.provider !== null) {
    if (typeof config.provider.type !== 'string' || config.provider.type.trim().length === 0) {
      throw new TypeError('provider.type must be a non-empty string')
    } else if (typeof config.provider.id !== 'string' || config.provider.id.trim().length === 0) {
      throw new TypeError('provider.id must be a non-empty string')
    }
  }
}

// Utilities

function firstDefined(...candidates) {
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate !== null && candidate !== '') {
      return candidate
    }
  }

  return undefined
}

function parseInteger(value, fallback) {
  const parsed = parseInt(value, 10)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

function readConfigFile(configPath) {
  if (configPath === undefined || configPath === null || configPath === true) {
    return {}
  }

  const resolved = path.resolve(process.cwd(), String(configPath))
  if (!fs.existsSync(resolved)) {
    throw new Error('configuration file not found at ' + resolved)
  }

  try {
    return JSON.parse(fs.readFileSync(resolved, 'utf8'))
  } catch (err) {
    throw new Error('failed to parse configuration file ' + resolved + ': ' + err.message)
  }
}

function resolveEdgeUrl(cliOptions, fileConfig, env) {
  const explicit = firstDefined(cliOptions['edge-url'], fileConfig.edge_url, env.EDGE_URL)
  if (explicit !== undefined) {
    return String(explicit)
  }

  const domain = firstDefined(cliOptions.domain, fileConfig.domain, env.DOMAIN)
  return domain !== undefined ? 'https://' + String(domain) : null
}

function parseAliases(value) {
  if (value === undefined || value === null || value === '') {
    return []
  } else if (Array.isArray(value)) {
    return value.map(entry => String(entry).trim()).filter(entry => entry.length > 0)
  }

  return String(value).split(',').map(entry => entry.trim()).filter(entry => entry.length > 0)
}

function parseRoutes(value) {
  if (value === undefined || value === null) {
    return null
  } else if (Array.isArray(value)) {
    return value
  }

  try {
    const parsed = JSON.parse(String(value))
    if (!Array.isArray(parsed)) {
      throw new TypeError('routes must be a JSON array')
    }
    return parsed
  } catch (err) {
    throw new TypeError('failed to parse route manifest: ' + err.message)
  }
}

function parseProvider(cliOptions, fileConfig) {
  const explicit = firstDefined(cliOptions.provider, fileConfig.provider)
  if (explicit !== undefined && explicit !== null) {
    return typeof explicit === 'string' ? JSON.parse(explicit) : explicit
  }

  const type = firstDefined(cliOptions['provider-type'], fileConfig.provider?.type)
  const id = firstDefined(cliOptions['provider-id'], fileConfig.provider?.id)
  if (type === undefined || id === undefined) {
    return null
  }

  return { type: String(type), id: String(id) }
}
