import { create } from 'zustand'
import { inventoryApi } from '@/features/inventory/api'
import type { InventoryItem } from '@/features/inventory/types'
import { isNetworkError } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { useTillStore } from '../till-store'
import { type CatalogSnapshot, offlineDb, type QueuedOrder } from './db'

// The till's own copy of the items for sale. Scans and the product grid are answered from it, at
// once and without a connection. It is downloaded again when it is over ten minutes old, when
// the connection returns, after waiting sales were sent, and after a sale was turned down. In
// between, every sale made here lowers its stock.
//
// It never holds what an item costs the shop. The server does not send that to a cashier, but
// the copy is shared by everybody who uses the device, and an owner may have downloaded it.

/** The copy is downloaded again when it is older than this. */
export const CATALOG_MAX_AGE_MS = 10 * 60_000

interface CatalogState {
  /** Whose copy this is; null until it has been read from the device. */
  tenantId: string | null
  /** The items for sale. */
  items: InventoryItem[]
  /** When the copy was downloaded; absent when this device never got one. */
  syncedAt?: string
  /** The last download did not work, so the copy is older than it should be. */
  refreshFailed: boolean
}

/** The copy in memory, for the screens. Filled by `loadCatalog`, kept current by every change. */
export const useCatalog = create<CatalogState>(() => ({
  tenantId: null,
  items: [],
  refreshFailed: false,
}))

const tenantId = () => useAuthStore.getState().user?.tenantId

function withoutCost(snapshot: CatalogSnapshot): CatalogSnapshot {
  if (!snapshot.items.some((item) => 'cost' in item)) return snapshot
  const items = snapshot.items.map((item) => {
    const kept = { ...item }
    delete kept.cost
    return kept
  })
  return { ...snapshot, items }
}

function show(tenant: string, snapshot: CatalogSnapshot | undefined) {
  if (tenant !== tenantId()) return
  useCatalog.setState({
    tenantId: tenant,
    items: snapshot?.items ?? [],
    syncedAt: snapshot?.syncedAt,
  })
}

/** Reads the copy of the signed-in shop from the device, unless it is in memory already. */
export async function loadCatalog({ again = false } = {}): Promise<CatalogState> {
  const tenant = tenantId()
  if (tenant && (again || useCatalog.getState().tenantId !== tenant)) {
    // Without storage on this device, what was downloaded since the page opened has to do.
    const kept = await offlineDb.getCatalog(tenant).catch(() => inMemory(tenant))
    show(tenant, kept && withoutCost(kept))
    // Written by a version from before costs were left out.
    if (kept && withoutCost(kept) !== kept) await change(tenant, (snapshot) => snapshot)
  }
  return useCatalog.getState()
}

function inMemory(tenant: string): CatalogSnapshot | undefined {
  const { tenantId: owner, items, syncedAt } = useCatalog.getState()
  return owner === tenant && syncedAt ? { tenantId: tenant, items, syncedAt } : undefined
}

/** Every change of the copy goes through here, one after another (see `changeCatalog`). */
async function change(
  tenant: string,
  next: (snapshot: CatalogSnapshot | undefined) => CatalogSnapshot | undefined,
) {
  const kept: typeof next = (before) => {
    const after = next(before)
    return after && withoutCost(after)
  }
  const snapshot = await offlineDb
    .changeCatalog(tenant, kept)
    .catch(() => kept(inMemory(tenant)) ?? inMemory(tenant))
  show(tenant, snapshot)
}

// ---------- Stock sold on this device ----------

type SoldLines = readonly { inventoryItemId: string; quantity: number }[]

/** The sales of the last minutes. A download that began before one of them does not know it. */
let recentSales: { clientOrderId: string; at: number; lines: SoldLines }[] = []
const REMEMBER_SALES_MS = 30 * 60_000
/** The sales the downloaded figures were already lowered by, when the copy was written. */
let inCopy: ReadonlySet<string> = new Set()

const isRecent = (clientOrderId: string) =>
  recentSales.some((sale) => sale.clientOrderId === clientOrderId)

function lowered(items: InventoryItem[], sold: SoldLines): InventoryItem[] {
  const pieces = new Map<string, number>()
  for (const { inventoryItemId, quantity } of sold) {
    pieces.set(inventoryItemId, (pieces.get(inventoryItemId) ?? 0) + quantity)
  }
  return items.map((item) =>
    pieces.has(item.id)
      ? { ...item, quantity: Math.max(0, item.quantity - pieces.get(item.id)!) }
      : item,
  )
}

/**
 * Lowers the local stock by what was just sold, sent or not, so the till does not keep offering
 * units that are already gone. The server's figures replace these on the next download. A second
 * call for the same sale does nothing: a late answer and a second attempt can both report it.
 */
export async function deductLocalStock(clientOrderId: string, lines: SoldLines) {
  const tenant = tenantId()
  if (!tenant) return
  const now = Date.now()
  recentSales = recentSales.filter((sale) => now - sale.at < REMEMBER_SALES_MS)
  if (isRecent(clientOrderId)) return
  recentSales.push({ clientOrderId, at: now, lines })
  await change(tenant, (snapshot) => {
    // A copy that was downloaded while this sale was on its way has it already.
    if (!snapshot || inCopy.has(clientOrderId)) return snapshot
    return { ...snapshot, items: lowered(snapshot.items, lines) }
  })
}

async function waitingSales(tenant: string): Promise<QueuedOrder[]> {
  const orders = await offlineDb.listOrders(tenant).catch(() => [])
  return orders.filter((order) => order.status === 'pending')
}

/** The sales, by id, that figures the server was asked for at `since` cannot include. */
function soldWithoutServer(waiting: QueuedOrder[], since: number): Map<string, SoldLines> {
  return new Map([
    ...waiting.map((order) => [order.clientOrderId, order.request.items] as const),
    ...recentSales
      .filter((sale) => sale.at >= since)
      .map((sale) => [sale.clientOrderId, sale.lines] as const),
  ])
}

// ---------- Download ----------

interface Download {
  tenant: string
  startedAt: number
  done: Promise<void>
}
let download: Download | null = null
/** On a dead connection a download can hang for minutes; it must not block the next one. */
const DOWNLOAD_LIMIT_MS = 60_000

/**
 * Downloads the sellable items. Does nothing when offline; never throws. A call while a download
 * is under way waits for that one, unless it asks for a `fresh` one: the server just learned or
 * said something, and the figures on their way may be from before that. A new download then takes
 * its place at once. Waiting for the old one could take minutes on a bad connection.
 */
export function syncCatalog({ fresh = false } = {}): Promise<void> {
  const tenant = tenantId()
  if (!tenant || !useNetworkStore.getState().online) return Promise.resolve()
  const now = Date.now()
  if (!fresh && download?.tenant === tenant && now - download.startedAt < DOWNLOAD_LIMIT_MS) {
    return download.done
  }
  const run: Download = {
    tenant,
    startedAt: now,
    done: fetchCatalog(tenant, () => download === run).finally(() => {
      if (download === run) download = null
    }),
  }
  download = run
  return run.done
}

/** `isLatest`: no other download has begun since. Its figures are newer, so these are dropped. */
async function fetchCatalog(tenant: string, isLatest: () => boolean) {
  try {
    const startedAt = Date.now()
    const items = await inventoryApi.list({ isActive: true })
    const waiting = await waitingSales(tenant)
    if (!isLatest()) return
    await change(tenant, () => {
      // Looked up at the moment the copy is replaced, so that a sale made until then counts once.
      const sold = soldWithoutServer(waiting, startedAt)
      inCopy = new Set(sold.keys())
      return {
        tenantId: tenant,
        items: lowered(items, [...sold.values()].flat()),
        syncedAt: new Date().toISOString(),
      }
    })
    if (tenant === tenantId()) useCatalog.setState({ refreshFailed: false })
  } catch {
    // Best effort: the previous copy stays in place, and the till says how old it is.
    if (tenant === tenantId() && isLatest()) useCatalog.setState({ refreshFailed: true })
  }
}

/** Downloads the copy if there is none, or it is too old. */
export async function refreshCatalog(): Promise<void> {
  const { syncedAt } = await loadCatalog()
  if (!syncedAt || Date.now() - Date.parse(syncedAt) > CATALOG_MAX_AGE_MS) await syncCatalog()
}

/**
 * Puts what the server said about one item, when it was asked at `askedAt`, into the copy; an
 * item closed for sale leaves it. Without a copy nothing is kept: one item would look like the
 * whole shop.
 *
 * Resolves to the item as the till must take it: less what was sold here and the server does not
 * know yet.
 */
export async function keepOnDevice(
  fromServer: InventoryItem,
  askedAt = Date.now(),
): Promise<InventoryItem> {
  const tenant = tenantId()
  if (!tenant) return fromServer
  const waiting = await waitingSales(tenant)
  let item = fromServer
  await change(tenant, (snapshot) => {
    const sold = soldWithoutServer(waiting, askedAt)
    // The bill on its way is in the queue as well. It is taken off when it has its answer, unless
    // that was done already.
    const sending = useTillStore.getState().bill?.request.clientOrderId
    if (sending && !inCopy.has(sending) && !isRecent(sending)) sold.delete(sending)
    item = lowered([fromServer], [...sold.values()].flat())[0]
    if (!snapshot) return undefined
    const known = snapshot.items.some((other) => other.id === item.id)
    const items = !item.isActive
      ? snapshot.items.filter((other) => other.id !== item.id)
      : known
        ? snapshot.items.map((other) => (other.id === item.id ? item : other))
        : [...snapshot.items, item]
    return { ...snapshot, items }
  })
  return item
}

// ---------- Search ----------

export function matchesSearch(item: InventoryItem, text: string): boolean {
  const term = text.toLowerCase()
  return (
    item.name.toLowerCase().includes(term) ||
    item.sku.toLowerCase().includes(term) ||
    !!item.barcode?.includes(term)
  )
}

/** The item with exactly this barcode, or else exactly this SKU in any case. */
export async function findOnDevice(code: string): Promise<InventoryItem | undefined> {
  const { items } = await loadCatalog()
  const sku = code.toLowerCase()
  return (
    items.find((item) => item.barcode === code) ??
    items.find((item) => item.sku.toLowerCase() === sku)
  )
}

export interface ProductLookup<T> {
  result: T
  /** 'local' = answered from the copy on this device; stock levels may be out of date. */
  source: 'server' | 'local'
  /** For 'local': when the copy was downloaded; absent when this device never got one. */
  syncedAt?: string
}

/** Asks the server; if it cannot be reached, answers from the local copy instead. */
export async function searchProducts(query: string): Promise<ProductLookup<InventoryItem[]>> {
  if (useNetworkStore.getState().online) {
    try {
      const items = await inventoryApi.list({ search: query, isActive: true })
      return { result: items, source: 'server' }
    } catch (error) {
      if (!isNetworkError(error)) throw error
    }
  }
  const { items, syncedAt } = await loadCatalog()
  return { result: items.filter((item) => matchesSearch(item, query)), source: 'local', syncedAt }
}
