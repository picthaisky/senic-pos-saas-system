#!/usr/bin/env node
// Checks a RUNNING product's integration API against the contract, over real HTTP.
//
//   cd contracts/tools && npm ci
//   PLATFORM_KEY=<the service key> node check-product.mjs --base-url http://127.0.0.1:8081 [--writes]
//
// What is checked is the raw answer: its status code, its media type and its JSON, against
// ../product-integration.v1.yaml (OpenAPI 3.1, JSON Schema 2020-12). Nothing goes through a
// product's or the platform's own classes, so a field renamed on both sides is still caught.
// Stricter than the YAML alone:
//   * a field the contract does not declare is an error, at every level (a misspelled optional
//     field would otherwise pass and be read as "not there"); limit and usage keys stay free;
//   * `uuid`, `date-time` and `uri` formats are checked;
//   * an error answer must carry one of the codes its response lists (`x-codes`);
//   * an answer the contract has only from a later version than the product declares
//     (`contractVersion`) is an error: 403 `support_access_not_granted` needs 1.3;
//   * a redirect, and an answer of 4 MB or more, are errors.
//
// With --writes, a product that declares 1.3 or higher may refuse to impersonate the tenant made
// here with 403 `support_access_not_granted` (nobody granted support access to a tenant this new).
// That passes, and the output says that no sign-in link was checked.
//
// Without --writes only reads are made. With --writes a tenant, an entitlement and an announcement
// are created and they STAY (the contract has no way to delete a tenant): use it only against a
// disposable stack, such as the one a product's CI starts for its own tests. Never production.
//
// The key is read from the environment (PLATFORM_KEY, or the variable named by --key-env) and is
// never printed. Neither is any answer's body: only status codes, error codes and the places in
// the JSON that do not match.
//
//   --requests <file.json>   Instead of calling a product: check recorded calls
//                            ([{ "method", "path", "body" }]) against the contract's request schemas.
//
// Exit code 0: everything matched. 1: something did not. 2: it could not run.

import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import Ajv2020Module from 'ajv/dist/2020.js'
import addFormatsModule from 'ajv-formats'
import { parse } from 'yaml'

const Ajv2020 = Ajv2020Module.default ?? Ajv2020Module
const addFormats = addFormatsModule.default ?? addFormatsModule

const here = dirname(fileURLToPath(import.meta.url))
export const DEFAULT_CONTRACT = join(here, '..', 'product-integration.v1.yaml')
export const ROOT = '/internal/platform/v1'
export const MAX_ANSWER_BYTES = 4 * 1024 * 1024
const METHODS = ['get', 'put', 'post', 'delete', 'patch']

// ---------------------------------------------------------------------------------------------
// The contract
// ---------------------------------------------------------------------------------------------

/** A copy in which every object that lists its properties refuses any other, and refs point into the bundle. */
function strict(schema) {
  if (Array.isArray(schema)) return schema.map(strict)
  if (schema === null || typeof schema !== 'object') return schema
  const out = {}
  for (const [key, value] of Object.entries(schema)) {
    if (key === '$ref' && typeof value === 'string') out.$ref = value.replace('#/components/schemas/', 'contract#/$defs/')
    else out[key] = strict(value)
  }
  if (out.properties && typeof out.properties === 'object' && out.additionalProperties === undefined && out.type !== undefined) out.additionalProperties = false
  return out
}

/** Reads the YAML into the operations a check needs: their paths, request schemas and responses. */
export function loadContract(path = DEFAULT_CONTRACT) {
  const doc = parse(readFileSync(path, 'utf8'))
  if (!String(doc.openapi ?? '').startsWith('3.1')) throw new Error(`${path} is not an OpenAPI 3.1 document.`)
  const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: true })
  addFormats(ajv)
  const defs = Object.fromEntries(Object.entries(doc.components?.schemas ?? {}).map(([name, s]) => [name, strict(s)]))
  ajv.addSchema({ $id: 'contract', $defs: defs })

  const deref = (node, kind) => {
    if (!node?.$ref) return node
    const name = node.$ref.replace(`#/components/${kind}/`, '')
    const found = doc.components?.[kind]?.[name]
    if (!found) throw new Error(`The contract refers to ${node.$ref}, which it does not define.`)
    return found
  }
  const compile = (schema) => (schema ? ajv.compile(strict(schema)) : null)

  const operations = {}
  for (const [template, item] of Object.entries(doc.paths ?? {})) {
    for (const method of METHODS) {
      const op = item[method]
      if (!op) continue
      if (!op.operationId) throw new Error(`${method.toUpperCase()} ${template} has no operationId.`)
      const responses = {}
      for (const [status, raw] of Object.entries(op.responses ?? {})) {
        const response = deref(raw, 'responses')
        const content = response.content ?? {}
        const types = Object.keys(content)
        responses[status] = {
          types,
          validate: compile(types.length ? content[types[0]].schema : null),
          codes: response['x-codes'] ?? null,
        }
      }
      const body = deref(op.requestBody, 'requestBodies')?.content?.['application/json']?.schema
      operations[op.operationId] = {
        id: op.operationId,
        method: method.toUpperCase(),
        template,
        // /tenants/{tenantId}/usage -> ^/tenants/[^/]+/usage$
        pattern: new RegExp('^' + template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{[^/]+?\\\}/g, '[^/]+') + '$'),
        responses,
        validateRequest: compile(body),
        hasBody: Boolean(body),
      }
    }
  }
  return { version: doc.info?.version, operations }
}

/** Where the JSON does not match, without any of its values. */
const places = (errors) => [...new Set((errors ?? []).map((e) => {
  const extra = e.keyword === 'additionalProperties' ? ` '${e.params.additionalProperty}' is not in the contract`
    : e.keyword === 'required' ? ` '${e.params.missingProperty}' is missing`
      : ` ${e.message}`
  return `${e.instancePath || '(body)'}:${extra}`
}))].slice(0, 12).join('; ')

// ---------------------------------------------------------------------------------------------
// Recorded requests (what the platform's own client sent)
// ---------------------------------------------------------------------------------------------

/** One line per request that the contract does not allow. */
export function checkRequests(contract, calls) {
  const problems = []
  for (const call of calls) {
    const path = String(call.path ?? '').split('?')[0]
    const rest = path.startsWith(ROOT) ? path.slice(ROOT.length) : null
    const op = rest === null ? null
      : Object.values(contract.operations).find((o) => o.method === String(call.method).toUpperCase() && o.pattern.test(rest))
    const name = `${call.method} ${path}`
    if (!op) { problems.push(`${name}: the contract has no such operation.`); continue }
    const text = call.body ?? ''
    if (!op.hasBody) {
      if (text !== '') problems.push(`${name} (${op.id}): a body was sent, and the contract has none.`)
      continue
    }
    let json
    try { json = JSON.parse(text) } catch { problems.push(`${name} (${op.id}): the body is not JSON.`); continue }
    if (!op.validateRequest(json)) problems.push(`${name} (${op.id}): ${places(op.validateRequest.errors)}`)
  }
  return problems
}

// ---------------------------------------------------------------------------------------------
// A running product
// ---------------------------------------------------------------------------------------------

/**
 * One HTTP call on a connection of its own, which is closed with the answer. Redirects are not
 * followed, and no more of an answer is read than the size a product may send.
 * @returns {Promise<{ status: number, headers: Record<string, string | string[] | undefined>, bytes: Buffer, size: number }>}
 */
function send(url, { method, headers, body }) {
  return new Promise((resolveAnswer, reject) => {
    const target = new URL(url)
    const all = { ...headers, Connection: 'close' }
    if (body !== undefined) all['Content-Length'] = Buffer.byteLength(body)
    const request = (target.protocol === 'https:' ? https : http).request(target, { method, headers: all, agent: false, timeout: 20_000 }, (res) => {
      const chunks = []
      let size = 0
      res.on('data', (chunk) => {
        size += chunk.length
        if (size <= MAX_ANSWER_BYTES) chunks.push(chunk)
      })
      res.on('end', () => resolveAnswer({ status: res.statusCode ?? 0, headers: res.headers, bytes: Buffer.concat(chunks), size }))
      res.on('error', reject)
    })
    request.on('timeout', () => request.destroy(Object.assign(new Error('no answer within 20 seconds'), { code: 'ETIMEDOUT' })))
    request.on('error', reject)
    request.end(body)
  })
}

/** The contract version in which createImpersonation first has 403 `support_access_not_granted`. */
export const SUPPORT_ACCESS_SINCE = [1, 3]

/** Whether a product's `contractVersion` (`major.minor`, a patch number allowed) is at least `major.minor`. */
export function declaresAtLeast(version, [major, minor]) {
  const parts = String(version ?? '').split('.')
  if (parts.length < 2 || parts.length > 3 || !parts.every((p) => /^(0|[1-9][0-9]{0,3})$/.test(p))) return false
  const [declaredMajor, declaredMinor] = parts.map(Number)
  return declaredMajor > major || (declaredMajor === major && declaredMinor >= minor)
}

const iso = (ms) => new Date(ms).toISOString()
const sameMoment = (a, b) => (a == null || b == null ? a == null && b == null : Date.parse(a) === Date.parse(b))
const sameSet = (a, b) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')
/** JSON with its keys in one order, to compare two answers. */
const canonical = (value) => JSON.stringify(value, (_, v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)

/**
 * Runs the checks. `log` gets one line per check. Returns the counts.
 * @param {{ baseUrl: string, key: string, contract?: object, writes?: boolean, expectProduct?: string, log?: (line: string) => void }} options
 */
export async function checkProduct(options) {
  const contract = options.contract ?? loadContract()
  const log = options.log ?? ((line) => console.log(line))
  const base = options.baseUrl.replace(/\/+$/, '')
  let passed = 0
  let failed = 0
  const check = (name, ok, detail = '') => {
    if (ok) { passed++; log(`  ok   ${name}`) } else { failed++; log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`) }
    return ok
  }

  /** Calls one operation. Never throws for an answer; a connection that fails is a failed check by the caller. */
  async function call(opId, { path = {}, query = '', body, key = options.key } = {}) {
    const op = contract.operations[opId]
    if (!op) throw new Error(`The contract has no operation ${opId}.`)
    const url = base + ROOT + op.template.replace(/\{(\w+)\}/g, (_, name) => encodeURIComponent(path[name])) + query
    const headers = { 'X-Platform-Actor': 'contract-check', 'X-Correlation-Id': randomUUID().replaceAll('-', '') }
    if (key) headers['X-Platform-Key'] = key
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await send(url, { method: op.method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    let json
    try { json = res.bytes.length ? JSON.parse(res.bytes.toString('utf8')) : undefined } catch { json = undefined }
    return { op, status: res.status, type: String(res.headers['content-type'] ?? '').toLowerCase(), cache: String(res.headers['cache-control'] ?? '').toLowerCase(), bytes: res.size, json }
  }

  /** The answer is one the contract lists for the operation (and one of `allowed`), in the shape it gives. */
  function matches(name, res, allowed) {
    const { op } = res
    if (res.status >= 300 && res.status < 400) return check(name, false, `${op.id} answered with a redirect (${res.status})`)
    if (res.bytes >= MAX_ANSWER_BYTES) return check(name, false, `${op.id} answered ${res.bytes} bytes; answers stay under 4 MB`)
    const response = op.responses[String(res.status)]
    if (!response) return check(name, false, `${op.id} answered ${res.status}, which the contract does not list (${Object.keys(op.responses).join(', ')})`)
    if (allowed && !allowed.includes(res.status)) return check(name, false, `${op.id} answered ${res.status}${res.json?.code ? ` ${res.json.code}` : ''}; expected ${allowed.join(' or ')}`)
    if (!response.validate) return check(name, res.bytes === 0, `${op.id} answered ${res.status} with a body; the contract has none`)
    if (!response.types.some((t) => res.type.startsWith(t))) return check(name, false, `${op.id} answered ${res.status} as '${res.type || 'no media type'}'; the contract says ${response.types.join(' or ')}`)
    if (res.json === undefined) return check(name, false, `${op.id} answered ${res.status} with a body that is not JSON`)
    if (!response.validate(res.json)) return check(name, false, `${op.id} ${res.status}: ${places(response.validate.errors)}`)
    if (response.codes) {
      if (!response.codes.includes(res.json.code)) return check(name, false, `${op.id} answered ${res.status} with the code '${res.json.code}'; the contract lists ${response.codes.join(', ')}`)
      if (res.json.status !== res.status) return check(name, false, `${op.id}: the problem's status (${res.json.status}) is not the answer's (${res.status})`)
    }
    return check(name, true)
  }
  const coded = (name, res, status, code) => matches(name, res, [status]) && check(`${name}: the code is ${code}`, res.json?.code === code, `got '${res.json?.code}'`)

  const unknown = randomUUID()

  // ---- access ----
  matches('no key is refused (401 invalid_platform_key)', await call('getCapabilities', { key: null }), [401])
  matches('a wrong key is refused (401 invalid_platform_key)', await call('getCapabilities', { key: 'not-the-key' }), [401])

  // ---- capabilities ----
  const capsAnswer = await call('getCapabilities')
  if (!matches('capabilities match the contract', capsAnswer, [200])) return { passed, failed }
  const caps = capsAnswer.json
  if (options.expectProduct) check(`the product is '${options.expectProduct}'`, caps.product === options.expectProduct, `it says '${caps.product}'`)
  const keys = caps.limitKeys.map((k) => k.key)
  check('limit keys are not repeated', new Set(keys).size === keys.length)
  check('feature keys are not repeated', new Set(caps.featureKeys.map((k) => k.key)).size === caps.featureKeys.length)

  // ---- reads ----
  const firstPage = await call('listTenants', { query: '?page=1&pageSize=2' })
  if (matches('a page of tenants matches the contract', firstPage, [200]))
    check('the page is the one asked for, with no more items than its size',
      firstPage.json.page === 1 && firstPage.json.pageSize === 2 && firstPage.json.items.length <= 2)
  const defaults = await call('listTenants')
  if (matches('tenants without paging use the defaults', defaults, [200]))
    check('the default page is 1 of 50', defaults.json.page === 1 && defaults.json.pageSize === 50)
  const beyond = await call('listTenants', { query: '?page=100000&pageSize=200' })
  if (matches('a page past the end still answers 200', beyond, [200]))
    check('with no items and the same total', beyond.json.items.length === 0 && beyond.json.total === (defaults.json?.total ?? beyond.json.total))
  // 400, or the nearest valid value: both are in the contract.
  for (const query of ['?page=0', '?pageSize=0', '?pageSize=201', '?page=abc'])
    matches(`paging outside its range is refused or corrected (${query})`, await call('listTenants', { query }), [200, 400])
  coded('a tenant the product does not have: 404 with a code', await call('getTenant', { path: { tenantId: unknown } }), 404, 'tenant_not_found')
  coded('usage of a tenant it does not have: 404 with a code', await call('getUsage', { path: { tenantId: unknown } }), 404, 'tenant_not_found')

  if (caps.supportsLegacyImport) {
    const plans = await call('listLegacyPlans')
    if (matches('legacy plans match the contract', plans, [200])) {
      const codes = plans.json.items.map((p) => p.code)
      check('legacy plan codes are not repeated', new Set(codes).size === codes.length)
      check('legacy plans limit only what the capabilities list', plans.json.items.every((p) => Object.keys(p.limits).every((k) => keys.includes(k))))
    }
  }
  if (caps.supportsAnnouncements) matches('the announcements held match the contract', await call('listAnnouncements'), [200])
  if (caps.supportsOwnerRecovery)
    coded('owners of a tenant it does not have: 404 with a code', await call('listOwners', { path: { tenantId: unknown } }), 404, 'tenant_not_found')

  if (!options.writes) {
    log('  (reads only: --writes also checks creating a tenant, entitlements, announcements, impersonation and owner recovery)')
    return { passed, failed }
  }

  // ---- a tenant ----
  const stamp = Date.now().toString(36) + randomBytes(3).toString('hex')
  const tenantId = randomUUID()
  const owner = { email: `contract-owner-${stamp}@example.com`, username: `contract${stamp}`, displayName: 'Contract Check', password: `Contract-check-${stamp}` }
  const profile = {
    name: `Contract check ${stamp}`,
    taxId: Array.from(randomBytes(13), (b) => b % 10).join(''),
    email: `contract-office-${stamp}@example.com`,
    phone: '020000000',
    address: '1 Contract Road, Bangkok 10110',
  }
  coded('creating a tenant without an owner is refused', await call('upsertTenant', { path: { tenantId }, body: { ...profile, owner: null } }), 400, 'owner_required')
  coded('and made nothing', await call('getTenant', { path: { tenantId } }), 404, 'tenant_not_found')

  const created = await call('upsertTenant', { path: { tenantId }, body: { ...profile, owner } })
  if (!matches('creating a tenant answers 201 with its state', created, [201])) return { passed, failed }
  check('the state is of the tenant asked for, with no entitlement yet', created.json.tenantId === tenantId && created.json.entitlement === null)
  const repeated = await call('upsertTenant', { path: { tenantId }, body: { ...profile, owner } })
  if (matches('the same call again answers 200', repeated, [200]))
    check('with the same body as the first time', canonical(repeated.json) === canonical(created.json))
  const read = await call('getTenant', { path: { tenantId } })
  if (matches('the tenant can be read', read, [200])) check('and is the same again', canonical(read.json) === canonical(created.json))

  // ---- its entitlement ----
  const now = Date.now()
  const entitlement = (version, planName) => ({
    version, status: 'Active', planCode: 'contract-check', planName,
    validUntil: iso(now + 30 * 86_400_000), blockAfter: iso(now + 37 * 86_400_000),
    limits: Object.fromEntries(keys.map((k) => [k, 5])), features: caps.featureKeys.map((f) => f.key), issuedAt: iso(now),
  })
  const sameEntitlement = (sent, held) => held.status === sent.status && held.planCode.trim() === sent.planCode && held.planName.trim() === sent.planName
    && sameMoment(held.validUntil, sent.validUntil) && sameMoment(held.blockAfter, sent.blockAfter)
    && keys.every((k) => (held.limits[k] ?? -1) === sent.limits[k]) && sameSet([...new Set(held.features)], sent.features)
  const first = entitlement(1, 'Contract check')
  let res = await call('putEntitlement', { path: { tenantId }, body: first })
  if (matches('an entitlement is taken', res, [200])) check('and answered as it was sent', res.json.version === 1 && sameEntitlement(first, res.json))
  res = await call('putEntitlement', { path: { tenantId }, body: entitlement(1, 'Another name, same version') })
  if (matches('the same version again changes nothing', res, [200])) check('the answer is the one in force', res.json.version === 1 && sameEntitlement(first, res.json))
  const third = entitlement(3, 'Contract check v3')
  res = await call('putEntitlement', { path: { tenantId }, body: third })
  if (matches('a higher version replaces it', res, [200])) check('and is answered', res.json.version === 3 && sameEntitlement(third, res.json))
  res = await call('putEntitlement', { path: { tenantId }, body: entitlement(2, 'Older') })
  if (matches('a lower version changes nothing', res, [200])) check('the higher one stays in force', res.json.version === 3 && sameEntitlement(third, res.json))
  matches('an entitlement without its required fields is refused', await call('putEntitlement', { path: { tenantId }, body: {} }), [400])
  coded('an entitlement for a tenant it does not have: 404 with a code', await call('putEntitlement', { path: { tenantId: unknown }, body: first }), 404, 'tenant_not_found')
  res = await call('getTenant', { path: { tenantId } })
  if (matches('the tenant now carries the entitlement', res, [200])) check('at the version in force', res.json.entitlement?.version === 3)

  // ---- usage ----
  res = await call('getUsage', { path: { tenantId } })
  if (matches('usage matches the contract', res, [200])) {
    check('usage is keyed like the limits', keys.every((k) => Number.isInteger(res.json.metrics[k])), `expected ${keys.join(', ')}`)
    check('usage is from now', Math.abs(Date.parse(res.json.asOf) - Date.now()) < 3_600_000)
  }

  // ---- impersonation ----
  const reason = 'Contract check: no person is behind this request.'
  res = await call('createImpersonation', { path: { tenantId }, body: { actor: 'contract-check@example.com', reason } })
  if (caps.supportsImpersonation) {
    if (res.status === 403 && !declaresAtLeast(caps.contractVersion, SUPPORT_ACCESS_SINCE)) {
      // The YAML lists the answer, but not for the contract this product says it implements.
      check('impersonation answers a sign-in link', false,
        `createImpersonation answered 403${res.json?.code ? ` ${res.json.code}` : ''}; the contract has that answer from ${SUPPORT_ACCESS_SINCE.join('.')} on, and the product declares ${caps.contractVersion}`)
    } else if (res.status === 403) {
      // The tenant was made a moment ago and nobody granted support access to it. A product that
      // asks its tenants for a grant can answer nothing else here, so this is not a failure; a
      // 403 with any other code still is.
      if (coded('impersonation is refused for a tenant that has not granted support access, and says so (no link is made)', res, 403, 'support_access_not_granted'))
        log('  (the sign-in link was not checked: this product gives one only for a tenant that has granted support access)')
    } else if (matches('impersonation answers a sign-in link', res, [200]))
      check('that has not expired', Date.parse(res.json.expiresAt) > Date.now() - 120_000 && /^https?:\/\//.test(res.json.loginUrl))
    coded('impersonating a tenant it does not have: 404 with a code', await call('createImpersonation', { path: { tenantId: unknown }, body: { actor: 'contract-check@example.com', reason } }), 404, 'tenant_not_found')
  } else {
    coded('impersonation is not supported, and says so', res, 501, 'impersonation_not_supported')
  }

  // ---- announcements ----
  if (caps.supportsAnnouncements) {
    const announcementId = randomUUID()
    // Only for the tenant made here: nobody else is shown it.
    const announcement = (version, title) => ({
      id: announcementId, version, title, message: 'Contract check.\nSecond line.', severity: 'Info',
      startsAt: iso(now - 60_000), endsAt: iso(now + 3_600_000), audience: { planCodes: [], tenantIds: [tenantId] },
    })
    const sameAnnouncement = (sent, held) => held.id === sent.id && held.title === sent.title && held.message === sent.message && held.severity === sent.severity
      && sameMoment(held.startsAt, sent.startsAt) && sameMoment(held.endsAt, sent.endsAt)
      && sameSet(held.audience.tenantIds.map((t) => t.toLowerCase()), sent.audience.tenantIds) && held.audience.planCodes.length === 0
    const one = announcement(1, `Contract check ${stamp}`)
    const path = { announcementId }
    res = await call('putAnnouncement', { path, body: one })
    if (matches('an announcement is taken', res, [200])) check('and answered as it was sent', res.json.version === 1 && sameAnnouncement(one, res.json))
    res = await call('putAnnouncement', { path, body: announcement(1, 'Same version, other title') })
    if (matches('the same version again changes nothing', res, [200])) check('the answer is the one held', res.json.version === 1 && sameAnnouncement(one, res.json))
    const two = announcement(2, `Contract check ${stamp}, edited`)
    res = await call('putAnnouncement', { path, body: two })
    if (matches('a higher version replaces it', res, [200])) check('and is answered', res.json.version === 2 && sameAnnouncement(two, res.json))
    matches('an announcement whose id is not the one in the path is refused', await call('putAnnouncement', { path: { announcementId: randomUUID() }, body: two }), [400])
    res = await call('listAnnouncements')
    if (matches('the list holds it', res, [200])) check('once, at the version held', res.json.items.filter((a) => a.id.toLowerCase() === announcementId).length === 1)
    matches('withdrawing it answers 204', await call('deleteAnnouncement', { path }), [204])
    matches('withdrawing it again answers 204 too', await call('deleteAnnouncement', { path }), [204])
    res = await call('listAnnouncements')
    if (matches('the list no longer holds it', res, [200])) check('it is gone', res.json.items.every((a) => a.id.toLowerCase() !== announcementId))
  }

  // ---- owner recovery ----
  if (caps.supportsOwnerRecovery) {
    res = await call('listOwners', { path: { tenantId } })
    let ownerId = null
    if (matches('the owners of the tenant match the contract', res, [200])) {
      const found = res.json.items.find((o) => o.email.toLowerCase() === owner.email)
      check('and name the owner it was created with, by the address given', Boolean(found))
      ownerId = found?.id ?? null
    }
    if (ownerId) {
      const requestId = randomUUID()
      // The link itself is never printed, whatever happens.
      res = await call('createOwnerRecovery', { path: { tenantId }, body: { requestId, ownerId, reason } })
      if (res.status === 503) {
        coded('owner recovery is not set up on this stack, and says so (no link is made)', res, 503, 'recovery_not_configured')
        log('  (owner recovery links were not checked: give the stack a public HTTPS address to check them)')
      } else if (matches('a recovery link is made (201)', res, [201])) {
        check('it has not expired, and must not be cached', Date.parse(res.json.expiresAt) > Date.now() && res.cache.includes('no-store'))
        coded('the same request id again makes none', await call('createOwnerRecovery', { path: { tenantId }, body: { requestId, ownerId, reason } }), 409, 'recovery_already_requested')
        coded('an owner the tenant does not have: 404 with a code', await call('createOwnerRecovery', { path: { tenantId }, body: { requestId: randomUUID(), ownerId: randomUUID(), reason } }), 404, 'owner_not_found')
        coded('a tenant it does not have: 404 with a code', await call('createOwnerRecovery', { path: { tenantId: unknown }, body: { requestId: randomUUID(), ownerId, reason } }), 404, 'tenant_not_found')
        matches('a request without its fields is refused', await call('createOwnerRecovery', { path: { tenantId }, body: {} }), [400])
      }
    }
  }

  return { passed, failed }
}

// ---------------------------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { writes: false, keyEnv: 'PLATFORM_KEY' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const value = () => { if (i + 1 >= argv.length) throw new Error(`${a} needs a value.`); return argv[++i] }
    if (a === '--writes') args.writes = true
    else if (a === '--base-url') args.baseUrl = value()
    else if (a === '--contract') args.contract = value()
    else if (a === '--key-env') args.keyEnv = value()
    else if (a === '--expect-product') args.expectProduct = value()
    else if (a === '--requests') args.requests = value()
    else throw new Error(`Unknown option ${a}.`)
  }
  return args
}

async function main() {
  let args
  try { args = parseArgs(process.argv.slice(2)) } catch (e) { console.error(e.message); return 2 }
  let contract
  try { contract = loadContract(args.contract ? resolve(args.contract) : DEFAULT_CONTRACT) } catch (e) { console.error(`The contract could not be read: ${e.message}`); return 2 }

  if (args.requests) {
    let calls
    try { calls = JSON.parse(readFileSync(resolve(args.requests), 'utf8')) } catch (e) { console.error(`The recorded requests could not be read: ${e.message}`); return 2 }
    const problems = checkRequests(contract, calls)
    for (const p of problems) console.log(`  FAIL ${p}`)
    console.log(`${calls.length} request(s) against contract ${contract.version}: ${problems.length} do not match.`)
    return problems.length ? 1 : 0
  }

  if (!args.baseUrl) { console.error('Give --base-url, the address of the product\'s internal port (for example http://127.0.0.1:8081).'); return 2 }
  const key = process.env[args.keyEnv]
  if (!key) { console.error(`Set ${args.keyEnv} to the service key the product accepts. It is not taken from the command line.`); return 2 }
  console.log(`Checking ${args.baseUrl} against contract ${contract.version}${args.writes ? ', with writes' : ', reads only'}`)
  try {
    const { passed, failed } = await checkProduct({ baseUrl: args.baseUrl, key, contract, writes: args.writes, expectProduct: args.expectProduct })
    console.log(`${passed} passed, ${failed} failed`)
    return failed ? 1 : 0
  } catch (e) {
    // The cause of a failed connection, never a body.
    console.error(`Stopped: ${e.code ?? e.name}: ${e.message}`)
    return 2
  }
}

// Not process.exit(): the answer's exit code is set, and Node ends by itself once nothing is open.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await main()
