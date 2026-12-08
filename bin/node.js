#!/usr/bin/env node

/**
 * Node CLI executable entry point.
 * Enforces the Linux host requirement and delegates to the command dispatcher.
 *
 * @see docs/02-cli-specification.md
 */

import { runCli } from '../src/cli.js'

if (process.platform !== 'linux' && !process.env.NODE_CLI_ALLOW_NON_LINUX) {
  console.error(JSON.stringify({
    success: false,
    error: 'node-cli operates exclusively on linux hosts; set NODE_CLI_ALLOW_NON_LINUX for offline development'
  }))
  process.exit(1)
}

runCli(process.argv.slice(2)).then(code => {
  process.exit(code)
}).catch(err => {
  console.error(JSON.stringify({ success: false, error: err.message }))
  process.exit(1)
})
