import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const LOCAL_SCHEMA = path.join(HERE, '..', 'schema')
const WORKER_SCHEMA = process.env.CLOUDFLARE_WORKER_PATH
  ? path.resolve(process.env.CLOUDFLARE_WORKER_PATH, 'schema')
  : path.join(HERE, '..', '..', '..', 'worker', 'schema')

describe('Schema contract', () => {
  it('requires the canonical worker schema directory', () => {
    if (!fs.existsSync(WORKER_SCHEMA)) {
      throw new Error('CLOUDFLARE_WORKER_PATH must point to the canonical worker repository; looked at ' + WORKER_SCHEMA)
    }

    assert.equal(fs.existsSync(WORKER_SCHEMA), true)
  })

  it('keeps every vendored copy identical to the canonical source', () => {
    const canonical = fs.readdirSync(WORKER_SCHEMA).filter(name => name.endsWith('.json')).sort()
    const vendored = fs.readdirSync(LOCAL_SCHEMA).filter(name => name.endsWith('.json')).sort()

    assert.deepEqual(vendored, canonical)

    for (const name of canonical) {
      const expected = JSON.parse(fs.readFileSync(path.join(WORKER_SCHEMA, name), 'utf8'))
      const actual = JSON.parse(fs.readFileSync(path.join(LOCAL_SCHEMA, name), 'utf8'))
      assert.deepEqual(actual, expected, name + ' diverges from the canonical worker schema')
    }
  })
})
