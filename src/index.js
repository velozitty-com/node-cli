/**
 * Public surface of `@cloudflare-nodes/node-cli`.
 * Re-exports the configuration contract, route model, lifecycle machine, credential helpers,
 * hardware profiling, and the daemon so the SDK and embedding runtimes never duplicate logic.
 *
 * @see docs/README.md
 */

export { runCli, COMMANDS } from './cli.js'
export { loadConfig, parseArgv, validateInitConfig } from './config.js'
export { Reporter } from './reporter.js'
export { Daemon } from './daemon.js'
export { Route, buildRoutes, validateEndpointManifest } from './route.js'
export { Machine } from './state/machine.js'
export { EdgeClient } from './cluster/client.js'
export { enrollNode, buildEnrollmentPayload } from './cluster/enroll.js'
export { readGrant, writeGrant, removeGrant, constantTimeEqual, digestToken } from './cluster/crypto.js'
export { IngressProxy } from './proxy/ingress.js'
export { EgressProxy } from './proxy/egress.js'
export { collectHardware, computeFingerprint, runBenchmark } from './hardware/sysinfo.js'
export {
  readPid,
  writePid,
  removePid,
  readInfo,
  writeInfo,
  registerDrainWaiter,
  releaseDrainWaiters
} from './state/pid.js'
export * from './constants.js'
