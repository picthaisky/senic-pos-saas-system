import { messageForCode } from '@/lib/api'
import { type DBSchema, type IDBPDatabase, openDB } from 'idb'
import type { InventoryItem } from '@/features/inventory/types'
import type { CreateOrder } from '../types'

/** The sellable items of one tenant as of the last successful sync. */
export interface CatalogSnapshot {
  tenantId: string
  items: InventoryItem[]
  syncedAt: string
}

/**
 * A sale kept on this device until the server has answered. The shape is shared with older
 * releases (a till may be rolled back while sales wait) and with the backup file. Its first form
 * is that of b9f9c01; since then only optional fields inside `request` were added, which an older
 * release posts as they are: `request.offline` and `unitPrice` of its items. Add nothing else:
 * no other field, no other status, no new database version. A test in sale.test.ts holds to it.
 */
export interface QueuedOrder {
  /** Same id as `request.clientOrderId`; the server uses it to ignore duplicates. */
  clientOrderId: string
  /** The order is only ever sent while a user of this tenant is signed in. */
  tenantId: string
  request: CreateOrder
  /** What the cashier saw, for the queue list (the server recalculates the real amounts). */
  summary: { lines: { name: string; quantity: number; unitPrice: number }[]; total: number }
  createdAt: string
  /** 'failed' = the server answered and refused it (e.g. stock ran out); needs a person. */
  status: 'pending' | 'failed'
  /** Why the server refused it, as text in the language in use at that moment. */
  error?: string
  /** The same as a server error code with its values, to say it in the language in use now. */
  errorCode?: string
  errorParams?: Record<string, string | number | null>
}

/** Why the server refused the bill, in the current language when the reason has a code. */
export function refusalOf(order: QueuedOrder): string | undefined {
  return messageForCode(order.errorCode, order.errorParams) ?? order.error
}

interface PosDb extends DBSchema {
  catalog: { key: string; value: CatalogSnapshot }
  orderQueue: { key: string; value: QueuedOrder; indexes: { byTenant: string } }
}

let dbPromise: Promise<IDBPDatabase<PosDb>> | null = null

function db() {
  dbPromise ??= openDB<PosDb>('senic-pos', 1, {
    upgrade(database) {
      database.createObjectStore('catalog', { keyPath: 'tenantId' })
      database
        .createObjectStore('orderQueue', { keyPath: 'clientOrderId' })
        .createIndex('byTenant', 'tenantId')
    },
  })
  return dbPromise
}

export const offlineDb = {
  getCatalog: async (tenantId: string) => (await db()).get('catalog', tenantId),
  /**
   * Reads the copy, changes it and writes it back as one step, so two changes at the same time
   * (a sale lowering the stock, a download replacing the copy, another tab) never undo each
   * other. `change` answers undefined to leave the copy as it is. Returns the copy afterwards.
   */
  changeCatalog: async (
    tenantId: string,
    change: (snapshot: CatalogSnapshot | undefined) => CatalogSnapshot | undefined,
  ) => {
    const transaction = (await db()).transaction('catalog', 'readwrite')
    const before = await transaction.store.get(tenantId)
    const after = change(before)
    if (after) await transaction.store.put(after)
    await transaction.done
    return after ?? before
  },

  /** Oldest first, so orders are sent in the order they were made. */
  listOrders: async (tenantId: string) =>
    (await (await db()).getAllFromIndex('orderQueue', 'byTenant', tenantId)).sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    ),
  /** Of every shop that used this browser. */
  countOrders: async () => (await db()).count('orderQueue'),
  getOrder: async (clientOrderId: string) => (await db()).get('orderQueue', clientOrderId),
  /**
   * Changes an order that is still there, as one step. An order another tab has sent or
   * discarded in the meantime is not put back.
   */
  changeOrder: async (
    clientOrderId: string,
    change: (order: QueuedOrder) => QueuedOrder | undefined,
  ) => {
    const transaction = (await db()).transaction('orderQueue', 'readwrite')
    const order = await transaction.store.get(clientOrderId)
    const changed = order && change(order)
    if (changed) await transaction.store.put(changed)
    await transaction.done
  },
  putOrder: async (order: QueuedOrder) => void (await (await db()).put('orderQueue', order)),
  deleteOrder: async (clientOrderId: string) => (await db()).delete('orderQueue', clientOrderId),
}
