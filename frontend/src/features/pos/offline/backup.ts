import { z } from '@/lib/zod'
import { saveFile } from '@/lib/save-file'
import { useAuthStore } from '@/stores/auth'
import { PAYMENT_METHODS } from '../types'
import { offlineDb, type QueuedOrder } from './db'
import { loadQueue } from './queue'
import { protectStorage } from './storage'

// A copy of the unsent sales that another device can take over: the .csv export is for a
// person to read, this file is for the app. The case it is for: the till's tablet breaks or
// loses its data while sales are still waiting. The file, saved beforehand, is opened on
// another device signed in to the same shop, and the sales are sent from there.
//
// Sending a sale twice is harmless: each has an id the server has seen at most once
// (clientOrderId), and it answers with the bill it already made. So a sale that did reach the
// server from the first device is not sold again from the second.

const FORMAT = 'senic-pos-offline-sales'
// Stays 1 with the optional fields of a newer app: an older one leaves them out and can still
// send the sales.
const VERSION = 1
/** More than any till could queue; a larger file is not one of ours. */
const MAX_BYTES = 5 * 1024 * 1024
const MAX_ORDERS = 2000

// What comes back from a file is checked field by field: it was outside the app, and it is
// about to be stored and sent. (The server checks every sale again.)
const text = (max: number) => z.string().max(max)
const queuedOrder = z.object({
  clientOrderId: z.uuid(),
  request: z.object({
    customerId: z.uuid().nullable(),
    paymentMethod: z.enum(PAYMENT_METHODS),
    discountAmount: z.number().min(0).max(1e10),
    pointsRedeemed: z.number().int().min(0).optional(),
    notes: text(1000).nullable(),
    clientOrderId: z.uuid(),
    offline: z
      .object({
        soldAt: z.iso.datetime(),
        soldByUserId: z.uuid().nullable(),
        vatMode: z.enum(['None', 'Inclusive', 'Exclusive']).nullable(),
        vatRatePercent: z.number().min(0).max(100).nullable(),
        netAmount: z.number().min(0).max(1e10),
      })
      .optional(),
    items: z
      .array(
        z.object({
          inventoryItemId: z.uuid(),
          quantity: z.number().int().min(1).max(1e6),
          discount: z.number().min(0).max(1e10),
          unitPrice: z.number().min(0).max(1e10).optional(),
        }),
      )
      .min(1)
      .max(500),
  }),
  summary: z.object({
    lines: z
      .array(
        z.object({
          name: text(200),
          quantity: z.number().int().min(1),
          unitPrice: z.number().min(0),
        }),
      )
      .max(500),
    total: z.number().min(0),
  }),
  createdAt: z.iso.datetime(),
  status: z.enum(['pending', 'failed']),
  error: text(1000).optional(),
  errorCode: text(100).optional(),
  errorParams: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).optional(),
})
const backup = z.object({
  format: z.literal(FORMAT),
  version: z.literal(VERSION),
  tenantId: z.string().min(1),
  exportedAt: z.iso.datetime(),
  orders: z.array(queuedOrder).max(MAX_ORDERS),
})

/** Saves the unsent sales as a file another device can restore. */
export function backupQueue(orders: readonly QueuedOrder[]) {
  const tenantId = useAuthStore.getState().user?.tenantId
  if (!tenantId) return
  const content: z.infer<typeof backup> = {
    format: FORMAT,
    version: VERSION,
    tenantId,
    exportedAt: new Date().toISOString(),
    // The shop is named once, above; an order's own copy of it is not trusted on restore.
    orders: orders.map(({ tenantId: _shop, ...order }) => order),
  }
  const now = new Date()
  const stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')
  saveFile(
    `offline-sales-backup-${stamp}.json`,
    new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }),
  )
}

/** Why a file was not restored: not one of ours, or of another shop. */
export class RestoreError extends Error {
  readonly reason: 'unreadable' | 'otherShop'

  constructor(reason: 'unreadable' | 'otherShop') {
    super(reason)
    this.reason = reason
  }
}

export interface RestoreReport {
  /** Sales put into this device's queue. */
  added: number
  /** Sales of the file that this device already has. */
  alreadyHere: number
}

/**
 * Puts the sales of a backup file into this device's queue. Sales the device already has are
 * left as they are. The sales are not sent here: the queue sends them like any other.
 */
export async function restoreQueue(file: Blob): Promise<RestoreReport> {
  const tenantId = useAuthStore.getState().user?.tenantId
  if (!tenantId) throw new RestoreError('unreadable')
  if (file.size > MAX_BYTES) throw new RestoreError('unreadable')

  let parsed: z.infer<typeof backup>
  try {
    parsed = backup.parse(JSON.parse(await file.text()))
  } catch {
    throw new RestoreError('unreadable')
  }
  // A file of another shop names items this shop does not have; its sales belong there.
  if (parsed.tenantId !== tenantId) throw new RestoreError('otherShop')
  // The id a sale is sent with must be the id it is kept under.
  if (parsed.orders.some((order) => order.request.clientOrderId !== order.clientOrderId)) {
    throw new RestoreError('unreadable')
  }

  const here = new Set((await offlineDb.listOrders(tenantId)).map((order) => order.clientOrderId))
  const report: RestoreReport = { added: 0, alreadyHere: 0 }
  for (const order of parsed.orders) {
    if (here.has(order.clientOrderId)) {
      report.alreadyHere++
      continue
    }
    await offlineDb.putOrder({ ...order, tenantId })
    here.add(order.clientOrderId)
    report.added++
  }

  if (report.added > 0) void protectStorage()
  await loadQueue()
  return report
}
