#!/usr/bin/env node
// Does this product's real program answer the tenants platform as the integration contract says?
//
//   node deploy/contract-check.mjs [--keep]
//
// Builds the API image from this checkout, starts it on an empty PostgreSQL in a throw-away
// stack (deploy/contract-check.compose.yml), and runs contracts/tools/check-product.mjs against
// its internal port from the one address the stack allows, with writes. Everything is removed
// afterwards, also on failure; --keep leaves the stack up to look at.
//
// The service key is made up for each run. The API gets only its SHA-256, the checker gets the
// key, and neither is printed. Needs Docker with Compose v2. No dependencies.
//
// Exit code 0: every answer matched the contract. 1: something did not, or the stack did not start.

import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PRODUCT = 'pos'
const here = dirname(fileURLToPath(import.meta.url))
const keep = process.argv.includes('--keep')

const key = randomBytes(32).toString('base64url')
const env = { ...process.env, PLATFORM_KEY: key, PLATFORM_KEY_SHA256: createHash('sha256').update(key).digest('hex') }
const base = ['compose', '-p', `senic-contract-check-${PRODUCT}`, '-f', join(here, 'contract-check.compose.yml')]
const compose = (...args) => spawnSync('docker', [...base, ...args], { env, stdio: 'inherit' }).status ?? 1
const healthy = () => {
  try {
    execFileSync('docker', [...base, 'exec', '-T', 'api', 'curl', '-fsS', '-o', '/dev/null', 'http://localhost:8080/health'], { env, stdio: 'ignore' })
    return true
  } catch { return false }
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

async function main() {
  if (compose('up', '-d', '--build', 'db', 'api') !== 0) return 1
  const deadline = Date.now() + 180_000
  while (!healthy()) {
    if (Date.now() > deadline) {
      console.error('The API did not become healthy in 180 seconds. Its last lines:')
      compose('logs', '--tail', '60', 'api')
      return 1
    }
    await sleep(2000)
  }
  return compose('run', '--rm', '-T', 'check')
}

let code = 1
try { code = await main() } finally {
  if (keep) console.log(`Left running. Remove with: docker ${base.join(' ')} --profile tools down -v`)
  else compose('--profile', 'tools', 'down', '-v', '--remove-orphans')
}
console.log(code === 0 ? 'The product follows its copy of the contract.' : 'FAILED: see the lines above.')
process.exit(code === 0 ? 0 : 1)
