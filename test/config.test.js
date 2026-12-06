import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { loadConfig, parseArgv, validateInitConfig } from '../src/config.js'

const DIRECTORY = fs.mkdtempSync(path.join(os.tmpdir(), 'node-cli-config-'))
const CONFIG_PATH = path.join(DIRECTORY, 'node.json')

const ROUTES = [{ path: '/api/ping', methods: ['GET'], type: 'api', access: { public: true } }]

before(() => {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify({
    domain: 'file.example.com',
    module: 'file-module',
    upstream: 'http://127.0.0.1:3000',
    listen_port: 8181,
    routes: ROUTES
  }))
})

after(() => {
  fs.rmSync(DIRECTORY, { recursive: true, force: true })
})

describe('Argument parsing', () => {
  it('extracts commands, subcommands, and flags', () => {
    const parsed = parseArgv(['init', '--module=checkout', '--json', '--listen-port', '9000', 'extra'])
    assert.equal(parsed.command, 'init')
    assert.equal(parsed.subcommand, 'extra')
    assert.equal(parsed.options.module, 'checkout')
    assert.equal(parsed.options.json, true)
    assert.equal(parsed.options['listen-port'], '9000')
  })
})

describe('Configuration resolution', () => {
  it('prefers flags over the file and the file over the environment', () => {
    process.env.DOMAIN = 'env.example.com'
    process.env.MODULE = 'env-module'

    const config = loadConfig({ config: CONFIG_PATH, domain: 'flag.example.com' })

    assert.equal(config.domain, 'flag.example.com')
    assert.equal(config.edgeUrl, 'https://flag.example.com')
    assert.equal(config.module, 'file-module')
    assert.equal(config.listenPort, 8181)
    assert.equal(config.pidPath, path.join('/run/cloudflare-nodes', 'node.pid'))

    delete process.env.DOMAIN
    delete process.env.MODULE
  })

  it('parses comma separated aliases and addresses', () => {
    const config = loadConfig({
      config: CONFIG_PATH,
      aliases: 'a.example.com, b.example.com',
      addresses: '["198.51.100.7"]'
    })

    assert.deepEqual(config.aliases, ['a.example.com', 'b.example.com'])
    assert.deepEqual(config.addresses, ['["198.51.100.7"]'])
  })

  it('fails when the configuration file is missing', () => {
    assert.throws(() => loadConfig({ config: path.join(DIRECTORY, 'absent.json') }), /not found/)
  })
})

describe('Init validation', () => {
  it('accepts a complete configuration', () => {
    const config = loadConfig({ config: CONFIG_PATH })
    assert.doesNotThrow(() => validateInitConfig(config))
  })

  it('rejects incomplete or conflicting arguments', () => {
    const base = loadConfig({ config: CONFIG_PATH })

    assert.throws(() => validateInitConfig(Object.assign({}, base, { module: '' })), /--module is required/)
    assert.throws(() => validateInitConfig(Object.assign({}, base, { upstream: 'ftp://host' })), /--upstream is required/)
    assert.throws(() => validateInitConfig(Object.assign({}, base, { edgeUrl: null })), /--edge-url or --domain/)
    assert.throws(() => validateInitConfig(Object.assign({}, base, { egressPort: base.listenPort })), /must differ/)
    assert.throws(() => validateInitConfig(Object.assign({}, base, { routes: [{ path: '/api/*', methods: ['GET'], access: { public: true } }] })), /illegal wildcard/)
  })
})
