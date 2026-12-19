#!/usr/bin/env node
// Portainer automation for the Senic POS stack. No dependencies; needs Node 20+.
//
//   node deploy/portainer.mjs create        Create the Git-based stack (once).
//   node deploy/portainer.mjs deploy        Redeploy it: through the API if PORTAINER_API_KEY is
//                                           set, otherwise through PORTAINER_WEBHOOK_URL.
//   node deploy/portainer.mjs preflight     Say whether there is anything to deploy to, and refuse
//                                           a deployment whose result could not be verified.
//   node deploy/portainer.mjs wait-healthy  Wait until HEALTH_URL reports EXPECTED_VERSION.
//
// Everything is configured through environment variables; see deploy/README.md.
// Secret values are never printed.

import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** Variables of deploy/docker-compose.yml. They are copied from the environment into the stack. */
export const STACK_VARIABLES = [
  'IMAGE_REGISTRY',
  'IMAGE_TAG',
  'WEB_PORT',
  'POSTGRES_PASSWORD',
  'JWT_KEY',
  'BUSINESS_TIMEZONE',
  'BOOTSTRAP_TENANT_ID',
  'BOOTSTRAP_OWNER_EMAIL',
  'BOOTSTRAP_OWNER_PASSWORD',
  'PUSH_PUBLIC_KEY',
  'PUSH_PRIVATE_KEY',
  'PUSH_SUBJECT',
  'PLATFORM_KEY_SHA256',
  'PLATFORM_KEY_SHA256_ROTATING',
  'PLATFORM_ALLOWED_NETWORK',
  'ENFORCE_ENTITLEMENTS',
  'STACK_SUBNET',
  'TRUSTED_PROXY_NETWORK',
  'PUBLIC_URL',
  'OWNER_RECOVERY_LINK_MINUTES',
  'LOG_DRIVER',
  'LOG_MAX_SIZE',
  'LOG_MAX_FILE',
]

/** Without these the stack cannot start, so `create` refuses to run. */
const REQUIRED_ON_CREATE = ['POSTGRES_PASSWORD', 'JWT_KEY']

export class DeployError extends Error {}

/**
 * The request was sent, and whether it was carried out is not known: no answer came in time (Node
 * gives up waiting for an answer after five minutes whatever is asked of it), the connection
 * closed, or a gateway in front of Portainer answered for it. For a redeploy that is not a
 * refusal: Portainer may be deploying, or done.
 */
export class OutcomeUnknown extends DeployError {}

const NO_ANSWER = ['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET', 'ECONNRESET', 'EPIPE']
const sentWithoutAnswer = (error) => error.name === 'TimeoutError' || NO_ANSWER.includes(error.cause?.code)

function required(env, name) {
  const value = env[name]?.trim()
  if (!value) throw new DeployError(`${name} is not set.`)
  return value
}

/** The stack variables that are set (non-empty) in the environment, as Portainer's [{name, value}]. */
export function stackEnvFrom(env) {
  return STACK_VARIABLES.filter((name) => env[name]?.trim()).map((name) => ({
    name,
    value: env[name].trim(),
  }))
}

/**
 * Puts `overrides` on top of the stack's current variables. Portainer replaces the whole list
 * on redeploy, so everything not overridden must be sent back unchanged or it would be lost.
 */
export function mergeEnv(current, overrides) {
  const merged = new Map((current ?? []).map((pair) => [pair.name, pair.value]))
  for (const pair of overrides) merged.set(pair.name, pair.value)
  return [...merged].map(([name, value]) => ({ name, value }))
}

function client(env, fetchImpl) {
  const baseUrl = required(env, 'PORTAINER_URL').replace(/\/+$/, '')
  const apiKey = required(env, 'PORTAINER_API_KEY')

  // `hide`: values that must not be repeated if Portainer quotes them in an error.
  return async function request(method, path, body, { hide = [] } = {}) {
    let response
    try {
      response = await fetchImpl(`${baseUrl}/api${path}`, {
        method,
        headers: { 'X-API-Key': apiKey, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        // Never followed: the key would go along to wherever the answer points.
        redirect: 'error',
        signal: AbortSignal.timeout(Number(env.DEPLOY_TIMEOUT_SECONDS || 900) * 1000),
      })
    } catch (error) {
      const why = error.name === 'TimeoutError' ? 'no answer in time' : (error.cause?.message ?? error.message)
      if (method !== 'GET' && sentWithoutAnswer(error)) throw new OutcomeUnknown(`Portainer at ${baseUrl} did not answer ${method} ${path}: ${why}.`)
      throw new DeployError(`Cannot reach Portainer at ${baseUrl}: ${why}`)
    }
    if (method !== 'GET' && (response.status === 502 || response.status === 504)) {
      throw new OutcomeUnknown(`A gateway in front of Portainer answered ${method} ${path} with ${response.status}.`)
    }
    const text = await response.text()
    let data
    try {
      data = text ? JSON.parse(text) : undefined
    } catch {
      data = undefined
    }
    if (!response.ok) {
      // Portainer explains errors in `message` / `details`.
      const said = data?.details || data?.message || text.slice(0, 300) || response.statusText
      const reason = hide.reduce((message, value) => message.split(value).join('(hidden)'), String(said))
      const hint =
        response.status === 409
          ? ' (a deployment of this stack is already running, or the name is taken)'
          : response.status === 401 || response.status === 403
            ? ' (check PORTAINER_API_KEY and that its user may manage this environment)'
            : ''
      throw new DeployError(`Portainer ${method} ${path} failed with ${response.status}: ${reason}${hint}`)
    }
    return data
  }
}

async function findStack(request, env) {
  const id = env.PORTAINER_STACK_ID?.trim()
  if (id) {
    if (!/^\d+$/.test(id)) throw new DeployError('PORTAINER_STACK_ID must be a number.')
    return request('GET', `/stacks/${id}`)
  }
  const name = env.PORTAINER_STACK_NAME?.trim() || 'senicpos'
  const stacks = (await request('GET', '/stacks')) ?? []
  const matches = stacks.filter((stack) => stack.Name === name)
  if (matches.length > 1) {
    throw new DeployError(`More than one stack is named "${name}". Set PORTAINER_STACK_ID to choose one.`)
  }
  return matches[0] ?? null
}

/** Creates the stack from the Git repository. Fails rather than touch an existing stack. */
export async function createStack(env, { fetchImpl = fetch, log = console.log } = {}) {
  const request = client(env, fetchImpl)
  const endpointId = required(env, 'PORTAINER_ENDPOINT_ID')
  const name = env.PORTAINER_STACK_NAME?.trim() || 'senicpos'
  const repositoryURL = required(env, 'REPO_URL')
  for (const variable of REQUIRED_ON_CREATE) required(env, variable)

  if (await findStack(request, { ...env, PORTAINER_STACK_ID: '' })) {
    throw new DeployError(`A stack named "${name}" already exists. Use "deploy" to update it.`)
  }

  const gitToken = env.GIT_TOKEN?.trim()
  const webhookId = env.PORTAINER_ENABLE_WEBHOOK === 'true' ? randomUUID() : null

  const stack = await request('POST', `/stacks/create/standalone/repository?endpointId=${encodeURIComponent(endpointId)}`, {
    name,
    repositoryURL,
    repositoryReferenceName: env.REPO_REF?.trim() || 'refs/heads/main',
    composeFile: env.COMPOSE_PATH?.trim() || 'deploy/docker-compose.yml',
    // Only needed for a private repository.
    repositoryAuthentication: !!gitToken,
    ...(gitToken ? { repositoryUsername: env.GIT_USERNAME?.trim() || 'git', repositoryPassword: gitToken } : {}),
    env: stackEnvFrom(env),
    // A webhook lets the stack be redeployed without an API key (see `deploy`).
    ...(webhookId ? { autoUpdate: { webhook: webhookId, forcePullImage: true } } : {}),
  })

  log(`Created stack "${name}" (id ${stack?.Id ?? 'unknown'}) from ${repositoryURL}.`)
  if (webhookId) {
    log(`Webhook URL (keep it secret, anyone who has it can redeploy):`)
    log(`${required(env, 'PORTAINER_URL').replace(/\/+$/, '')}/api/stacks/webhooks/${webhookId}`)
  }
  return stack
}

/**
 * Pulls the latest commit and images and redeploys. Variables set in the environment
 * (typically IMAGE_TAG) replace the stack's values; all others are kept.
 */
export async function redeployViaApi(env, { fetchImpl = fetch, log = console.log } = {}) {
  const request = client(env, fetchImpl)
  const stack = await findStack(request, env)
  if (!stack) {
    throw new DeployError(`Stack "${env.PORTAINER_STACK_NAME?.trim() || 'senicpos'}" does not exist. Run "create" first.`)
  }
  if (!stack.GitConfig) {
    throw new DeployError(`Stack "${stack.Name}" was not created from a Git repository, so it cannot be redeployed from Git.`)
  }

  // Portainer replaces the whole list. An answer without it (a key whose user may not see the
  // stack's variables) would be sent back as a list of one or two, and the stack's secrets be gone.
  if (!stack.Env?.length) {
    throw new DeployError(`Portainer answered without the variables of stack "${stack.Name}". Sending back an empty list would remove its secrets, so nothing was deployed. Check that the key's user may manage this stack.`)
  }

  const overrides = stackEnvFrom(env)
  const gitToken = env.GIT_TOKEN?.trim()
  const hide = stack.Env.map((pair) => String(pair.value ?? '')).filter((value) => value.length >= 6)
  try {
    await request('PUT', `/stacks/${stack.Id}/git/redeploy?endpointId=${stack.EndpointId}`, {
      env: mergeEnv(stack.Env, overrides),
      prune: true,
      // Current name, plus the name used before Portainer 2.36.
      repullImageAndRedeploy: true,
      pullImage: true,
      repositoryReferenceName: env.REPO_REF?.trim() || stack.GitConfig.ReferenceName,
      // Keep the repository credentials the stack already has, unless new ones are supplied.
      repositoryAuthentication: !!gitToken || !!stack.GitConfig.Authentication,
      ...(gitToken ? { repositoryUsername: env.GIT_USERNAME?.trim() || 'git', repositoryPassword: gitToken } : {}),
    }, { hide })
  } catch (error) {
    if (!(error instanceof OutcomeUnknown)) throw error
    const sent = `${error.message} The redeploy of stack "${stack.Name}" was sent, so it may be running or done.`
    // With the health address the next step decides, by the version that runs. Without it nobody does.
    if (!env.HEALTH_URL?.trim()) throw new DeployError(`${sent} The outcome is unknown: look at the stack in Portainer before deploying again or rolling back.`)
    log(`Warning: ${sent} The outcome is unknown: wait-healthy decides by the version /health reports.`)
    return
  }

  const changed = overrides.map((pair) => pair.name).join(', ') || 'none'
  // What it ran before is the way back, also to another registry. Neither value is a secret.
  const was = (name) => stack.Env?.find((pair) => pair.name === name)?.value || 'not set'
  const before = ['IMAGE_TAG', 'IMAGE_REGISTRY']
    .filter((name) => overrides.some((pair) => pair.name === name))
    .map((name) => `${name} ${was(name)}`)
  log(`Redeployed stack "${stack.Name}" (id ${stack.Id}). Variables updated: ${changed}.${before.length ? ` Before: ${before.join(', ')}.` : ''}`)
}

/** Triggers the stack's GitOps webhook. Portainer answers before the deployment has finished. */
export async function redeployViaWebhook(env, { fetchImpl = fetch, log = console.log } = {}) {
  const url = required(env, 'PORTAINER_WEBHOOK_URL')
  let response
  try {
    response = await fetchImpl(url, { method: 'POST' })
  } catch (error) {
    throw new DeployError(`Cannot reach the Portainer webhook: ${error.cause?.message ?? error.message}`)
  }
  if (!response.ok) {
    const hint = response.status === 409 ? ' (a deployment is already running, or GitOps updates are not available for this stack)' : ''
    // The URL is a credential, so it is not echoed.
    throw new DeployError(`The Portainer webhook answered ${response.status}${hint}.`)
  }
  log('Portainer accepted the webhook; the stack is being redeployed.')
}

export async function deploy(env, options = {}) {
  if (env.PORTAINER_API_KEY?.trim()) return redeployViaApi(env, options)
  if (env.PORTAINER_WEBHOOK_URL?.trim()) return redeployViaWebhook(env, options)
  throw new DeployError(
    'Nothing to deploy with: set PORTAINER_URL and PORTAINER_API_KEY (pins the image version), or PORTAINER_WEBHOOK_URL.',
  )
}

/**
 * Before a deployment: false when there is nothing to deploy with. Throws when there is, but
 * the deployment could not be carried out or its result not be verified, so that this is found
 * out before anything changes.
 */
export function canDeploy(env) {
  const viaApi = !!env.PORTAINER_API_KEY?.trim()
  if (!viaApi && !env.PORTAINER_WEBHOOK_URL?.trim()) return false

  const missing = [...(viaApi ? ['PORTAINER_URL'] : []), 'HEALTH_URL', 'EXPECTED_VERSION'].filter(
    (name) => !env[name]?.trim(),
  )
  if (missing.length > 0) {
    throw new DeployError(
      `Nothing was redeployed: deployment is set up, but not set: ${missing.join(', ')}. ` +
        'HEALTH_URL and the version to expect are what show that the new version is running.',
    )
  }
  return true
}

/** `canDeploy` for GitHub Actions: the output "configured", and when it is false a clear message. */
export async function preflight(env, { log = console.log, append = appendFileSync } = {}) {
  const configured = canDeploy(env)
  if (env.GITHUB_OUTPUT) append(env.GITHUB_OUTPUT, `configured=${configured}\n`)
  if (configured) {
    log(`Deploying version ${env.EXPECTED_VERSION.trim()}; it will be verified afterwards.`)
    return true
  }

  const message =
    'Nothing was deployed. The images were built and pushed, but neither PORTAINER_API_KEY nor ' +
    'PORTAINER_WEBHOOK_URL is set, so the running stack was not touched. See deploy/README.md.'
  log(`::warning title=Nothing was deployed::${message}`)
  if (env.GITHUB_STEP_SUMMARY) append(env.GITHUB_STEP_SUMMARY, `## Nothing was deployed\n\n${message}\n`)
  return false
}

/**
 * Polls GET HEALTH_URL until it answers 200 and reports EXPECTED_VERSION. Both are required: an
 * answer from whatever version happens to be running proves nothing.
 */
export async function waitHealthy(env, { fetchImpl = fetch, log = console.log, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const url = required(env, 'HEALTH_URL')
  const expected = required(env, 'EXPECTED_VERSION')
  const timeoutMs = Number(env.HEALTH_TIMEOUT_SECONDS || 300) * 1000
  const deadline = Date.now() + timeoutMs
  let last = 'no answer yet'

  while (true) {
    try {
      const response = await fetchImpl(url)
      if (response.ok) {
        const body = await response.json().catch(() => ({}))
        if (body?.version === expected) {
          log(`Healthy, running version ${expected}.`)
          return
        }
        last = `still running version ${body?.version}`
      } else {
        last = `HTTP ${response.status}`
      }
    } catch (error) {
      last = error.cause?.message ?? error.message
    }
    if (Date.now() >= deadline) {
      throw new DeployError(`${url} did not become healthy on version ${expected} within ${timeoutMs / 1000}s (${last}).`)
    }
    await sleep(5000)
  }
}

const commands = { create: createStack, preflight, deploy, 'wait-healthy': waitHealthy }

// Run only when executed directly, not when imported by the tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = commands[process.argv[2]]
  if (!command) {
    console.error(`Usage: node deploy/portainer.mjs <${Object.keys(commands).join('|')}>`)
    process.exit(2)
  }
  command(process.env).catch((error) => {
    console.error(error instanceof DeployError ? `Error: ${error.message}` : error)
    process.exit(1)
  })
}
