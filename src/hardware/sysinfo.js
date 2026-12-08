/**
 * Hardware inventory, deterministic host fingerprinting, and deterministic benchmarking.
 * Profiles are advertised at enrollment and refreshed at every handshake.
 *
 * @see docs/01-architecture-and-lifecycle.md
 */

import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

// Static

/**
 * Samples CPU, memory, and disk capacity.
 *
 * @returns {Object} Hardware profile
 */
export function collectHardware() {
  const cpus = os.cpus()
  const usage = readCpuUsage()

  return {
    cpu: {
      cores: cpus.length,
      model: cpus.length > 0 ? cpus[0].model.trim() : 'unknown',
      usage
    },
    ram: {
      total: os.totalmem(),
      used: os.totalmem() - os.freemem()
    },
    disks: collectDisks()
  }
}

/**
 * Computes a deterministic fingerprint for the host.
 * The digest is stable across restarts and independent of volatile metrics.
 *
 * @returns {Object} Fingerprint record
 */
export function computeFingerprint() {
  const cpus = os.cpus()
  const material = [
    os.hostname(),
    os.platform(),
    os.arch(),
    os.release(),
    String(os.totalmem()),
    String(cpus.length),
    cpus.length > 0 ? cpus[0].model.trim() : 'unknown'
  ].join('|')

  const digest = crypto.createHash('sha256').update(material).digest('hex')
  return {
    fingerprint: 'srv_' + digest,
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    release: os.release()
  }
}

/**
 * Executes a deterministic hardware benchmark.
 *
 * @param {Object} [options={}] - Benchmark options
 * @param {number} [options.iterations=100000] - Hash iterations for the CPU score
 * @param {number} [options.disk_bytes=8388608] - Bytes written for the disk sample
 * @returns {Object} Benchmark report
 */
export function runBenchmark({ iterations = 100000, disk_bytes = 8388608 } = {}) {
  // Verifications
  if (!Number.isInteger(iterations) || iterations <= 0) {
    throw new TypeError('iterations must be a positive integer')
  } else if (!Number.isInteger(disk_bytes) || disk_bytes <= 0) {
    throw new TypeError('disk_bytes must be a positive integer')
  }

  const cpu = measureCpu(iterations)
  const memory = measureMemory()
  const disk = measureDisk(disk_bytes)

  return {
    cpu,
    memory,
    disk,
    score: {
      cpu_ops_per_second: cpu.ops_per_second,
      memory_bytes_per_second: memory.bytes_per_second,
      disk_bytes_per_second: disk.bytes_per_second,
      composite: compositeScore(cpu.ops_per_second, memory.bytes_per_second, disk.bytes_per_second)
    },
    sampled_at: Date.now()
  }
}

// Utilities

function readCpuUsage() {
  const load = os.loadavg()[0]
  const cores = os.cpus().length

  if (!Number.isFinite(load) || cores === 0) {
    return 0
  }

  return Math.min(1, load / cores)
}

function collectDisks() {
  const roots = ['/']

  return roots.map(root => {
    try {
      const stats = fs.statfsSync(root)
      return { name: root, mount: root, total: stats.blocks * stats.bsize, free: stats.bfree * stats.bsize }
    } catch (err) {
      return { name: root, mount: root, total: 0, free: 0 }
    }
  })
}

function measureCpu(iterations) {
  const started = process.hrtime.bigint()
  let digest = 'seed'

  for (let index = 0; index < iterations; index++) {
    digest = crypto.createHash('sha256').update(digest).digest('hex')
  }

  const elapsed = Number(process.hrtime.bigint() - started)
  const seconds = elapsed / 1e9

  return {
    iterations,
    elapsed_ms: Number((seconds * 1000).toFixed(3)),
    ops_per_second: Math.round(iterations / seconds),
    digest
  }
}

function measureMemory() {
  const started = process.hrtime.bigint()
  const block = Buffer.alloc(1024 * 1024, 0x5a)
  let copied = 0

  for (let round = 0; round < 64; round++) {
    Buffer.from(block).copy(block)
    copied += block.length
  }

  const seconds = Number(process.hrtime.bigint() - started) / 1e9

  return {
    bytes: copied,
    elapsed_ms: Number((seconds * 1000).toFixed(3)),
    bytes_per_second: Math.round(copied / seconds)
  }
}

function measureDisk(bytes) {
  const target = path.join(os.tmpdir(), 'node-cli-benchmark.bin')
  const payload = Buffer.alloc(bytes, 0x41)
  const started = process.hrtime.bigint()

  fs.writeFileSync(target, payload)
  const read = fs.readFileSync(target)
  fs.rmSync(target, { force: true })

  const seconds = Number(process.hrtime.bigint() - started) / 1e9
  const total = payload.length + read.length

  return {
    bytes: total,
    elapsed_ms: Number((seconds * 1000).toFixed(3)),
    bytes_per_second: Math.round(total / seconds)
  }
}

function compositeScore(cpuOps, memoryBytes, disk_bytes) {
  const normalized = (cpuOps / 100000) + (memoryBytes / 1e9) + (disk_bytes / 1e9)
  return Number(normalized.toFixed(3))
}
