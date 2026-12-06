/**
 * System constants for the compute node sidecar and CLI.
 * Centralizes defaults, network ports, timeouts, filesystem contracts, lifecycle enums, and exit codes.
 *
 * @see docs/01-architecture-and-lifecycle.md
 */

// Constants for network system

export const DEFAULT_LISTEN_PORT = 8080
export const DEFAULT_EGRESS_PORT = 9091
export const DEFAULT_REQUEST_TIMEOUT = 10000
export const MAX_AUTHORIZATION_HEADERS = 4
export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_STATIC_RATE_MAX = 60
export const DEFAULT_STATIC_RATE_WINDOW = 60000

// Constants for paths system

export const DEFAULT_ROOT = '/etc/cloudflare-nodes'
export const DEFAULT_RUNTIME_ROOT = '/run/cloudflare-nodes'
export const DEFAULT_GRANT_NAME = 'node_grant'
export const BASE_DIRECTORY_MODE = 0o755
export const GRANT_FILE_MODE = 0o600

// Constants for lifecycle system

export const DEFAULT_DRAIN_TIMEOUT = 120000
export const DEFAULT_STOP_TIMEOUT = 10000
export const ENROLL_TIMEOUT = 28800000
export const HEARTBEAT_INTERVAL = 2000
export const MIN_HEARTBEAT_INTERVAL = 500
export const MAX_RECONNECT_ATTEMPTS = 10
export const MAX_RECONNECT_DELAY = 30000
export const ENROLL_POLL_INTERVAL = 3000

export const EDGE_ENROLL_PATH = '/cluster/enroll'
export const EDGE_ENROLL_STATUS_PATH = '/cluster/enroll/status'
export const EDGE_HELLO_PATH = '/cluster/hello'
export const EDGE_HEARTBEAT_PATH = '/cluster/heartbeat'
export const EDGE_AUDIT_PATH = '/audit'
export const EDGE_DRAIN_PATH = '/drain'

/**
 * Mandatory internal routes registered by the node sidecar.
 * Restricted to the edge worker through an empty module list.
 */
export const DEFAULT_INTERNAL_ROUTES = Object.freeze([
  Object.freeze({
    subdomain: null,
    path: '/drain',
    methods: Object.freeze(['POST']),
    access: Object.freeze({
      public: false,
      modules: Object.freeze([])
    }),
    type: 'api'
  })
])

/**
 * Seven-state lifecycle classification for compute nodes.
 */
export const NodeState = Object.freeze({
  ENROLL: 'ENROLL',
  BOOT: 'BOOT',
  HELLO: 'HELLO',
  STARTING: 'STARTING',
  ONLINE: 'ONLINE',
  DRAINING: 'DRAINING',
  OFFLINE: 'OFFLINE'
})

/**
 * Canonical process exit codes.
 */
export const ExitCode = Object.freeze({
  SUCCESS: 0,
  VALIDATION_ERROR: 1,
  STATE_CONFLICT: 2,
  CRYPTO_ERROR: 3,
  NETWORK_ERROR: 4,
  ADMISSION_REJECTED: 5
})

/**
 * Canonical token prefixes shared with the worker contract.
 */
export const TokenPrefix = Object.freeze({
  GRANT: 'ngr.',
  NODE_KEY: 'ndk.',
  SESSION: 'ses.'
})
