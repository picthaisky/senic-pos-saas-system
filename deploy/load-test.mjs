// Measures how a stack behaves with a busy shop's worth of data: how long a sale takes while
// several tills sell at once, and how long the screens that read everything (dashboard, sales
// report, lists) take once there are many bills.
//
// IT FILLS THE SHOP WITH THOUSANDS OF ITEMS AND BILLS. Run it only against a stack made for
// the purpose (deploy/README.md, "ทดสอบโหลด"); it refuses to start without LOAD_CONFIRM.
//
//   LOAD_URL=http://localhost:8080 LOAD_TENANT_ID=... LOAD_EMAIL=... LOAD_PASSWORD=... \
//   LOAD_CONFIRM=this-stack-is-disposable node deploy/load-test.mjs
//
// Optional: LOAD_ITEMS (default 2000), LOAD_ORDERS (default 10000),
// LOAD_TILLS (tills selling at once, default "1,8,32"), LOAD_JSON (file for the results).

import { writeFileSync } from 'node:fs'

const env = process.env
const base = (env.LOAD_URL ?? '').replace(/\/$/, '')
const account = { tenantId: env.LOAD_TENANT_ID, email: env.LOAD_EMAIL, password: env.LOAD_PASSWORD }
const ITEMS = Number(env.LOAD_ITEMS ?? 2000)
const ORDERS = Number(env.LOAD_ORDERS ?? 10000)
const TILLS = (env.LOAD_TILLS ?? '1,8,32').split(',').map(Number)

if (!base || !account.tenantId || !account.email || !account.password) {
  console.error('Set LOAD_URL, LOAD_TENANT_ID, LOAD_EMAIL and LOAD_PASSWORD.')
  process.exit(2)
}
if (env.LOAD_CONFIRM !== 'this-stack-is-disposable') {
  console.error('This test fills the shop with thousands of items and bills. To run it against a stack made for the purpose, set LOAD_CONFIRM=this-stack-is-disposable.')
  process.exit(2)
}

let token = ''
async function signIn() {
  const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(account) })
  if (!res.ok) throw new Error(`Sign-in failed: ${res.status}`)
  token = (await res.json()).accessToken
}

/** One request, timed. Signs in again when the access token has run out (it lasts 15 minutes). */
async function timed(method, path, body, raw = false) {
  for (let attempt = 0; ; attempt++) {
    const started = performance.now()
    const res = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? (raw ? body : JSON.stringify(body)) : undefined,
    })
    const payload = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.arrayBuffer()
    const ms = performance.now() - started
    if (res.status === 401 && attempt === 0) {
      await signIn()
      continue
    }
    return { status: res.status, ms, payload }
  }
}

const results = []
function record(name, samples, seconds) {
  const ok = samples.filter((s) => s.status < 400)
  const sorted = ok.map((s) => s.ms).sort((a, b) => a - b)
  const at = (p) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]) : null)
  const refused = {}
  for (const s of samples) if (s.status >= 400) refused[s.status] = (refused[s.status] ?? 0) + 1
  const row = { name, requests: samples.length, p50: at(0.5), p95: at(0.95), max: at(1), perSecond: seconds ? Math.round((ok.length / seconds) * 10) / 10 : null, refused }
  results.push(row)
  const refusedText = Object.keys(refused).length ? `  refused ${JSON.stringify(refused)}` : ''
  console.log(`${name.padEnd(52)} n=${String(row.requests).padStart(6)}  p50 ${String(row.p50).padStart(5)} ms  p95 ${String(row.p95).padStart(5)} ms  max ${String(row.max).padStart(6)} ms${row.perSecond ? `  ${row.perSecond}/s` : ''}${refusedText}`)
}

/** Runs `count` requests, `workers` at a time. */
async function run(name, count, workers, request) {
  const samples = []
  let next = 0
  const started = performance.now()
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (next < count) {
        const n = next++
        samples.push(await request(n))
      }
    }),
  )
  record(name, samples, (performance.now() - started) / 1000)
  return samples
}

const stamp = Date.now()
const pick = (list) => list[Math.floor(Math.random() * list.length)]

await signIn()
const version = await (await fetch(base + '/health')).json().catch(() => ({}))
console.log(`Load test of ${base} (version ${version.version ?? '?'}): ${ITEMS} items, ${ORDERS} bills\n`)

// ---------- items, through the import (which is also what is being timed) ----------
const categories = ['เครื่องดื่ม', 'ขนม', 'ของแห้ง', 'ของใช้', 'เครื่องเขียน', 'ผักผลไม้', 'แช่แข็ง', 'อื่น ๆ']
for (let from = 0; from < ITEMS; from += 5000) {
  const rows = Math.min(5000, ITEMS - from)
  let csv = 'sku,name,barcode,category,price,cost,quantity,minimumStock\n'
  for (let n = from; n < from + rows; n++) {
    const price = 5 + (n % 200)
    csv += `LOAD-${stamp}-${n},สินค้าทดสอบโหลด ${n},77${stamp}${String(n).padStart(5, '0')},${categories[n % categories.length]},${price},${(price * 0.6).toFixed(2)},1000000,10\n`
  }
  const form = () => {
    const data = new FormData()
    data.append('file', new Blob([csv], { type: 'text/csv' }), 'items.csv')
    return data
  }
  const check = await timed('POST', '/api/inventory/import?dryRun=true', form(), true)
  record(`import: check a file of ${rows} items`, [check])
  const save = await timed('POST', '/api/inventory/import', form(), true)
  if (!save.payload?.applied) throw new Error(`The import was refused: ${JSON.stringify(save.payload).slice(0, 300)}`)
  record(`import: save a file of ${rows} items`, [save])
}

const itemIds = []
for (let page = 1; itemIds.length < ITEMS; page++) {
  const list = await timed('GET', `/api/inventory?search=LOAD-${stamp}&page=${page}&pageSize=200`)
  if (!list.payload.items?.length) break
  itemIds.push(...list.payload.items.map((item) => item.id))
}
if (itemIds.length < ITEMS) throw new Error(`Only ${itemIds.length} of ${ITEMS} items were found after the import.`)

// ---------- sales ----------
const sale = () => {
  const lines = new Map()
  for (let n = 1 + Math.floor(Math.random() * 4); n > 0; n--) lines.set(pick(itemIds), 1 + Math.floor(Math.random() * 3))
  return {
    paymentMethod: pick(['Cash', 'Cash', 'Cash', 'QRCode', 'CreditCard']),
    clientOrderId: crypto.randomUUID(),
    items: [...lines].map(([inventoryItemId, quantity]) => ({ inventoryItemId, quantity })),
  }
}
// The same number of bills at each level, so the levels can be compared; the largest level
// also sells whatever is left to reach the total.
const perLevel = Math.floor(ORDERS / TILLS.length)
for (const [index, tills] of TILLS.entries()) {
  const count = index === TILLS.length - 1 ? ORDERS - perLevel * (TILLS.length - 1) : perLevel
  await run(`sale: ${tills} till${tills === 1 ? '' : 's'} at once, different items`, count, tills, () => timed('POST', '/api/orders', sale()))
}
// The worst case for the stock check: every till sells the same item at the same moment.
const hot = itemIds[0]
await run('sale: 16 tills at once, all the same item', 800, 16, () =>
  timed('POST', '/api/orders', { paymentMethod: 'Cash', clientOrderId: crypto.randomUUID(), items: [{ inventoryItemId: hot, quantity: 1 }] }),
)

// ---------- the screens that read ----------
const today = new Date()
const day = (offset) => {
  const date = new Date(today)
  date.setDate(date.getDate() - offset)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
const period = `from=${day(29)}&to=${day(0)}`
const reads = [
  ['dashboard, 30 days', `/api/dashboard/summary?${period}`],
  ['sales report, 30 days', `/api/reports/sales?${period}`],
  ['sales report as .xlsx, 30 days', `/api/reports/sales.xlsx?${period}`],
  ['bills, first page of 20', `/api/orders?${period}&page=1&pageSize=20`],
  ['bills, page 200 of 20', `/api/orders?${period}&page=200&pageSize=20`],
  ['items, first page of 20', '/api/inventory?page=1&pageSize=20'],
  ['items, search by name', `/api/inventory?search=${encodeURIComponent('ทดสอบโหลด 15')}&page=1&pageSize=20`],
  ['item by barcode (a scan at the till)', `/api/inventory/barcode/77${stamp}00042`],
  ['low stock list', '/api/inventory/low-stock'],
]
console.log()
for (const [name, path] of reads) await run(`read: ${name}`, 20, 2, () => timed('GET', path))

if (env.LOAD_JSON) writeFileSync(env.LOAD_JSON, JSON.stringify({ base, version: version.version, items: ITEMS, orders: ORDERS, results }, null, 2))

const failed = results.filter((row) => Object.keys(row.refused).some((status) => Number(status) >= 500))
if (failed.length) {
  console.error(`\nServer errors in: ${failed.map((row) => row.name).join('; ')}`)
  process.exit(1)
}
