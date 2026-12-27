// Checks of deploy/docker-compose.yml as Docker Compose reads it (needs the docker CLI).
// Run: node --test deploy/compose.test.mjs
//
// The rules come from senic-tenants-platform docs/integration-security.md: the API trusts
// X-Forwarded-For only from this stack's own proxy network, never from senic-internal, which
// every Senic stack joins; and the integration port 8081 is never published.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const composeFile = fileURLToPath(new URL('./docker-compose.yml', import.meta.url))

/** The documented subnet of the shared network: docker network create --subnet 172.30.0.0/24 senic-internal */
const SENIC_INTERNAL = '172.30.0.0/24'

/** Variables added to a stack that is already running: it must start without them. */
const OPTIONAL = ['PUBLIC_URL', 'OWNER_RECOVERY_LINK_MINUTES', 'SUPPORT_ACCESS_ENABLED', 'SUPPORT_SESSION_MINUTES', 'LOG_DRIVER', 'LOG_MAX_SIZE', 'LOG_MAX_FILE']

/** The stack as Compose resolves it, with placeholders for the required secrets. */
function resolve(extraEnv = {}) {
  const env = { ...process.env, POSTGRES_PASSWORD: 'placeholder', JWT_KEY: 'placeholder' }
  // Start from the file's defaults, whatever the shell running the test has set.
  for (const name of ['STACK_SUBNET', 'TRUSTED_PROXY_NETWORK', 'PLATFORM_ALLOWED_NETWORK', ...OPTIONAL]) delete env[name]
  const json = execFileSync(
    'docker',
    ['compose', '-p', 'compose-test', '-f', composeFile, 'config', '--format', 'json'],
    { env: { ...env, ...extraEnv }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )
  return JSON.parse(json)
}

function parseCidr(text) {
  const [address, bits = '32'] = text.trim().split('/')
  const parts = address.split('.').map(Number)
  assert.equal(parts.length, 4, `${text} is not an IPv4 address or range`)
  const value = parts.reduce((sum, part) => sum * 256 + part, 0)
  const size = 2 ** (32 - Number(bits))
  const start = Math.floor(value / size) * size
  return { start, end: start + size - 1 }
}

const overlaps = (a, b) => parseCidr(a).start <= parseCidr(b).end && parseCidr(b).start <= parseCidr(a).end
const within = (inner, outer) =>
  parseCidr(outer).start <= parseCidr(inner).start && parseCidr(inner).end <= parseCidr(outer).end

/** The non-blank ForwardedHeaders__TrustedNetworks__N values of the api service. */
function trustedNetworks(stack) {
  return Object.entries(stack.services.api.environment)
    .filter(([name]) => name.startsWith('ForwardedHeaders__TrustedNetworks__'))
    .map(([, value]) => value)
    .filter((value) => value?.trim())
}

function stackSubnets(stack) {
  return (stack.networks.internal.ipam?.config ?? []).map((entry) => entry.subnet)
}

test('the api trusts X-Forwarded-For from its own stack network only', () => {
  const stack = resolve()
  const trusted = trustedNetworks(stack)

  assert.deepEqual(stackSubnets(stack), ['172.30.1.0/24'], 'the stack network has a fixed subnet')
  assert.deepEqual(trusted, stackSubnets(stack))
  // The web service, which proxies to the api, is on that network.
  assert.ok(stack.services.web.networks.internal !== undefined)
})

test('no trusted range covers senic-internal, where the other stacks are', () => {
  for (const env of [{}, { STACK_SUBNET: '10.77.0.0/24', TRUSTED_PROXY_NETWORK: '192.168.1.10/32' }]) {
    for (const network of trustedNetworks(resolve(env))) {
      assert.ok(!overlaps(network, SENIC_INTERNAL), `${network} overlaps senic-internal (${SENIC_INTERNAL})`)
    }
  }
})

test('STACK_SUBNET moves the network and the trust together; TRUSTED_PROXY_NETWORK adds the outer proxy', () => {
  const stack = resolve({ STACK_SUBNET: '10.77.0.0/24', TRUSTED_PROXY_NETWORK: '192.168.1.10/32' })

  assert.deepEqual(stackSubnets(stack), ['10.77.0.0/24'])
  assert.deepEqual(trustedNetworks(stack), ['10.77.0.0/24', '192.168.1.10/32'])
})

test('the log of every container is limited, and the limits can be changed', () => {
  for (const [env, expected] of [
    [{}, { driver: 'json-file', options: { 'max-size': '10m', 'max-file': '5' } }],
    [
      { LOG_DRIVER: 'local', LOG_MAX_SIZE: '20m', LOG_MAX_FILE: '3' },
      { driver: 'local', options: { 'max-size': '20m', 'max-file': '3' } },
    ],
  ]) {
    const services = Object.entries(resolve(env).services)
    assert.equal(services.length, 6)
    for (const [name, service] of services) assert.deepEqual(service.logging, expected, name)
  }
})

// Without the slash rclone calls a wrong key, address or region "is a file not a directory", and the log hides the cause.
test('the off-site copy ends its folder with a slash, so that the log says why a copy failed', () => {
  const script = resolve().services['backup-offsite'].command.join('\n')
  assert.match(script, /^ *dest="offsite:\$\$BACKUP_S3_BUCKET\/\$\$\{BACKUP_S3_PREFIX%\/\}\/"$/m)
  const targets = [...script.matchAll(/rclone copy \S+ (\S+)/g)].map((match) => match[1])
  assert.ok(targets.length > 0)
  for (const target of targets) assert.match(target, /^"\$\$(dest|\{dest\}[\w-]+\/)"$/)
})

test('support access is off until it is switched on', () => {
  const off = resolve().services.api.environment
  assert.equal(off.SupportAccess__Enabled, 'false')
  assert.equal(off.SupportAccess__SessionMinutes, '30')

  const on = resolve({ SUPPORT_ACCESS_ENABLED: 'true', SUPPORT_SESSION_MINUTES: '15' }).services.api.environment
  assert.equal(on.SupportAccess__Enabled, 'true')
  assert.equal(on.SupportAccess__SessionMinutes, '15')
})

test('recovery links are off until the public address is set', () => {
  const off = resolve().services.api.environment
  assert.equal(off.OwnerRecovery__PublicUrl, '')
  assert.equal(off.OwnerRecovery__LinkMinutes, '30')

  const on = resolve({ PUBLIC_URL: 'https://pos.example.com', OWNER_RECOVERY_LINK_MINUTES: '15' }).services.api.environment
  assert.equal(on.OwnerRecovery__PublicUrl, 'https://pos.example.com')
  assert.equal(on.OwnerRecovery__LinkMinutes, '15')
})

test('the platform is allowed from senic-internal only, and 8081 is never published', () => {
  const stack = resolve()
  const api = stack.services.api

  assert.ok(within(api.environment.PlatformIntegration__AllowedNetworks__0, SENIC_INTERNAL))
  assert.equal(api.environment.PlatformIntegration__InternalPort, '8081')
  assert.equal(api.ports, undefined, 'the api publishes no port')
  assert.deepEqual(api.networks['senic-internal'].aliases, ['senic-pos-api'])
  for (const [name, service] of Object.entries(stack.services)) {
    for (const port of service.ports ?? []) {
      assert.notEqual(String(port.target), '8081', `${name} publishes the internal port`)
    }
  }
})
