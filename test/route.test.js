import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { Route, buildRoutes, validateEndpointManifest } from '../src/route.js'

describe('Route manifest validation', () => {
  it('accepts canonical manifests', () => {
    const manifest = [
      { path: '/api/order/{id}', methods: ['GET'], type: 'api', access: { public: true } },
      { path: '/assets/{+path}', methods: ['GET', 'HEAD'], type: 'ui', access: { public: true, modules: [] } }
    ]

    assert.equal(validateEndpointManifest(manifest), null)
    assert.equal(buildRoutes(manifest).length, 2)
  })

  it('rejects illegal wildcards and legacy colon syntax', () => {
    assert.match(validateEndpointManifest([{ path: '/api/*', methods: ['GET'], access: { public: true } }]), /illegal wildcard/)
    assert.match(validateEndpointManifest([{ path: '/api/:id', methods: ['GET'], access: { public: true } }]), /legacy/)
  })

  it('rejects lowercase methods, unknown types, and missing access policy', () => {
    assert.match(validateEndpointManifest([{ path: '/api', methods: ['get'], access: { public: true } }]), /uppercase/)
    assert.match(validateEndpointManifest([{ path: '/api', methods: ['GET'], type: 'page', access: { public: true } }]), /api or ui/)
    assert.match(validateEndpointManifest([{ path: '/api', methods: ['GET'] }]), /must declare access/)
    assert.match(validateEndpointManifest([]), /non-empty array/)
  })
})

describe('Route matching', () => {
  it('ranks exact above parameter above prefix', () => {
    const routes = buildRoutes([
      { path: '/api/{+rest}', methods: ['*'], access: { public: true } },
      { path: '/api/{id}', methods: ['GET'], access: { public: true } },
      { path: '/api/ping', methods: ['GET'], access: { public: true } }
    ])

    assert.deepEqual(routes.map(route => route.specificity), [4, 3, 2])
    assert.deepEqual(routes[0].matches('GET', '/api/ping'), { params: {} })
    assert.deepEqual(routes[1].matches('GET', '/api/ping'), { params: { id: 'ping' } })
    assert.deepEqual(routes[2].matches('GET', '/api/ping'), { params: { path: '/ping' } })
  })

  it('respects method constraints and trailing slashes', () => {
    const route = new Route({ path: '/api/order', methods: ['POST'], access: { public: true } })

    assert.equal(route.matches('GET', '/api/order'), null)
    assert.deepEqual(route.matches('POST', '/api/order/'), { params: {} })
    assert.equal(route.matches('POST', '/api/order/extra'), null)
  })

  it('decodes parameter captures', () => {
    const route = new Route({ path: '/api/user/{name}', methods: ['GET'], access: { public: true } })
    assert.deepEqual(route.matches('GET', '/api/user/ana%20maria'), { params: { name: 'ana maria' } })
  })
})
