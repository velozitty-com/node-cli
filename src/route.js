/**
 * Route manifest model and validation.
 * Computes specificity and prefix length for deterministic matching and rejects illegal
 * route syntax before any request is served or advertised.
 *
 * @see docs/03-configuration-and-ingress-egress.md
 * @see docs/03-cluster-and-routing.md
 */

// Static

const ALLOWED_TYPES = ['api', 'ui']
const ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', '*']

/**
 * Validates an advertised endpoint manifest and returns the first violation.
 *
 * @param {Array<Object>} endpoints - Candidate endpoints
 * @returns {string|null} First violation description or null when valid
 */
export function validateEndpointManifest(endpoints) {
  // Verifications
  if (!Array.isArray(endpoints) || endpoints.length === 0) {
    return 'endpoints must be a non-empty array'
  }

  for (let index = 0; index < endpoints.length; index++) {
    const violation = validateEndpoint(endpoints[index], index)
    if (violation !== null) {
      return violation
    }
  }

  return null
}

/**
 * Builds the immutable dispatch table for a manifest.
 *
 * @param {Array<Object>} endpoints - Validated endpoint manifest
 * @returns {Array<Route>} Routes ordered by descending specificity
 */
export function buildRoutes(endpoints) {
  const violation = validateEndpointManifest(endpoints)
  if (violation !== null) {
    throw new TypeError(violation)
  }

  return endpoints
    .map(endpoint => new Route(endpoint))
    .sort((left, right) => right.specificity - left.specificity || right.prefixLength - left.prefixLength)
}

// Object

export class Route {

  // Object

  /**
   * Creates a route from a manifest entry.
   *
   * @param {Object} manifest - Endpoint descriptor
   */
  constructor(manifest) {
    // Verifications
    if (!manifest || typeof manifest !== 'object') {
      throw new TypeError('route manifest must be an object')
    }

    this.path = manifest.path
    this.methods = Object.freeze([...manifest.methods])
    this.type = manifest.type === undefined ? 'api' : manifest.type
    this.access = Object.freeze({
      public: manifest.access.public,
      modules: Object.freeze([...(manifest.access.modules || [])]),
      auth: manifest.access.auth === undefined ? null : Object.freeze({
        required: manifest.access.auth.required !== false,
        scopes: Object.freeze([...(manifest.access.auth.scopes || [])]),
        every: manifest.access.auth.every === true
      })
    })
    this.segments = parseSegments(this.path)
    this.specificity = computeSpecificity(this.segments)
    this.prefixLength = computePrefixLength(this.segments)
  }

  // Public Methods

  /**
   * Matches a method and path against this route.
   *
   * @param {string} method - Uppercase HTTP verb
   * @param {string} pathname - Request pathname
   * @returns {{params: Object}|null} Captures when matched, null otherwise
   */
  matches(method, pathname) {
    if (!this.methods.includes('*') && !this.methods.includes(method)) {
      return null
    }

    const normalized = normalizePath(pathname)
    const requestSegments = normalizePath(this.path).split('/').filter(segment => segment.length > 0)
    const targetSegments = normalized.split('/').filter(segment => segment.length > 0)
    const params = {}

    for (let index = 0; index < this.segments.length; index++) {
      const pattern = this.segments[index]

      if (pattern.kind === 'catchall') {
        params.path = '/' + targetSegments.slice(index).join('/')
        return { params }
      }

      const candidate = targetSegments[index]
      if (candidate === undefined) {
        return null
      }

      if (pattern.kind === 'parameter') {
        params[pattern.value] = decodeURIComponent(candidate)
        continue
      }

      if (pattern.value !== candidate) {
        return null
      }
    }

    return targetSegments.length === requestSegments.length || this.segments.length === targetSegments.length ? { params } : null
  }

}

// Utilities

function validateEndpoint(endpoint, index) {
  if (!endpoint || typeof endpoint !== 'object') {
    return 'endpoint at index ' + index + ' must be an object'
  } else if (typeof endpoint.path !== 'string' || !endpoint.path.startsWith('/')) {
    return 'endpoint at index ' + index + ' must declare a path starting with /'
  } else if (endpoint.path.includes('*')) {
    return 'endpoint at index ' + index + " contains illegal wildcard '*' at " + endpoint.path
  } else if (/:[a-zA-Z_]/.test(endpoint.path)) {
    return 'endpoint at index ' + index + " uses legacy ':param' syntax at " + endpoint.path
  } else if (!Array.isArray(endpoint.methods) || endpoint.methods.length === 0) {
    return 'endpoint at index ' + index + ' must declare at least one method'
  }

  for (const method of endpoint.methods) {
    if (!ALLOWED_METHODS.includes(method)) {
      return 'endpoint at index ' + index + ' declares method ' + method + '; methods are uppercase strings or *'
    }
  }

  if (endpoint.type !== undefined && !ALLOWED_TYPES.includes(endpoint.type)) {
    return 'endpoint at index ' + index + ' declares type ' + endpoint.type + '; expected api or ui'
  } else if (!endpoint.access || typeof endpoint.access !== 'object') {
    return 'endpoint at index ' + index + ' must declare access'
  } else if (typeof endpoint.access.public !== 'boolean') {
    return 'endpoint at index ' + index + ' must declare access.public as a boolean'
  } else if (endpoint.access.modules !== undefined && !Array.isArray(endpoint.access.modules)) {
    return 'endpoint at index ' + index + ' must declare access.modules as an array'
  } else if (endpoint.access.auth !== undefined) {
    if (typeof endpoint.access.auth !== 'object' || endpoint.access.auth === null) {
      return 'endpoint at index ' + index + ' must declare access.auth as an object'
    } else if (endpoint.access.auth.scopes !== undefined && !Array.isArray(endpoint.access.auth.scopes)) {
      return 'endpoint at index ' + index + ' must declare access.auth.scopes as an array'
    }
  }

  return null
}

function parseSegments(pathname) {
  return normalizePath(pathname)
    .split('/')
    .filter(segment => segment.length > 0)
    .map(segment => {
      if (segment.startsWith('{+') && segment.endsWith('}')) {
        return { kind: 'catchall', value: segment.slice(2, -1) }
      } else if (segment.startsWith('{') && segment.endsWith('}')) {
        return { kind: 'parameter', value: segment.slice(1, -1) }
      }

      return { kind: 'literal', value: segment }
    })
}

function computeSpecificity(segments) {
  if (segments.length === 0) {
    return 1
  }

  let score = 4
  for (const segment of segments) {
    if (segment.kind === 'catchall') {
      return 2
    } else if (segment.kind === 'parameter') {
      score = Math.min(score, 3)
    }
  }

  return score
}

function computePrefixLength(segments) {
  return segments.length
}

function normalizePath(pathname) {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1)
  }

  return pathname
}
