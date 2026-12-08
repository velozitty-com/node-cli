import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { EdgeClient } from '../src/cluster/client.js'
import { Reporter } from '../src/reporter.js'
import { constantTimeEqual, digestToken } from '../src/cluster/crypto.js'

describe('Edge client', () => {
  it('sends the canonical grant header and unwraps flat envelopes', async () => {
    const calls = []
    const client = new EdgeClient({
      edge_url: 'https://edge.example.com/',
      fetch_impl: async (url, init) => {
        calls.push({ url, init })
        return new Response(JSON.stringify({ success: true, node_id: 'nod.1', node_key: 'ndk.abc' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
    })

    const response = await client.hello('ngr.token', { name: 'node' })

    assert.equal(calls[0].url, 'https://edge.example.com/cluster/hello')
    assert.equal(calls[0].init.headers.Authorization, 'NodeGrant ngr.token')
    assert.equal(JSON.parse(calls[0].init.body).name, 'node')
    assert.equal(response.node_id, 'nod.1')
  })

  it('classifies failures with status and retry-after', async () => {
    const client = new EdgeClient({
      edge_url: 'https://edge.example.com',
      fetch_impl: async () => new Response(JSON.stringify({ success: false, error: 'too many requests' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'retry-after': '30' }
      })
    })

    await assert.rejects(() => client.heartbeat('ndk.abc', { status: 'online' }), err => {
      assert.equal(err.status, 429)
      assert.equal(err.retry_after, '30')
      assert.equal(err.message, 'too many requests')
      return true
    })
  })

  it('rejects malformed urls and non-json payloads', async () => {
    assert.throws(() => new EdgeClient({ edge_url: 'not-a-url' }), TypeError)

    const client = new EdgeClient({
      edge_url: 'https://edge.example.com',
      fetch_impl: async () => new Response('<html>', { status: 200 })
    })

    await assert.rejects(() => client.enrollStatus('enr.1'), /non-json/)
  })
})

describe('Credential helpers', () => {
  it('compares digests without length leakage', () => {
    assert.equal(constantTimeEqual('ndk.abc', 'ndk.abc'), true)
    assert.equal(constantTimeEqual('ndk.abc', 'ndk.abd'), false)
    assert.equal(constantTimeEqual('ndk.abc', 'ndk.abc '), false)
    assert.equal(constantTimeEqual(null, 'ndk.abc'), false)
  })

  it('produces the canonical perimeter digest', () => {
    assert.equal(digestToken('ses.abc'), digestToken('ses.abc'))
    assert.match(digestToken('ses.abc'), /^[0-9a-f]{64}$/)
    assert.notEqual(digestToken('ses.abc'), digestToken('ses.abd'))
  })
})

describe('Reporter', () => {
  it('emits envelopes and NDJSON events', () => {
    const output = []
    const errors = []
    const reporter = new Reporter({ json: true, write: line => output.push(line), write_error: line => errors.push(line) })

    reporter.success({ ok: true })
    reporter.event('node.registered', { node_id: 'nod.1' })
    reporter.error('bad request')

    assert.deepEqual(JSON.parse(output[0]), { success: true, data: { ok: true } })
    assert.deepEqual(JSON.parse(output[1]), { success: true, data: { event: 'node.registered', node_id: 'nod.1' } })
    assert.deepEqual(JSON.parse(errors[0]), { success: false, error: 'bad request' })
  })

  it('suppresses machine records when JSON is disabled', () => {
    const output = []
    const reporter = new Reporter({ write: line => output.push(line) })

    reporter.event('ignored')
    reporter.success({ ok: true }, 'human line')

    assert.deepEqual(output, ['human line'])
  })
})
