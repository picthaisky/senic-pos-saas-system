import { create } from 'zustand'
import { DASHBOARD_KEY } from '@/features/dashboard/api'
import { INVENTORY_KEY } from '@/features/inventory/api'
import { errorMessage, getProblem, getStatus, isNetworkError, isSaleNotTaken } from '@/lib/api'
import { queryClient } from '@/lib/query-client'
import { useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { markCartQueued, unmarkCart } from '../cart-session'
import type { CreateOrder, Order } from '../types'
import { deductLocalStock, syncCatalog } from './catalog'
import { offlineDb, type QueuedOrder } from './db'
import { loadDifferences, noteDifference } from './differences'
import { type Answer, sendBill } from './send'
import { protectStorage } from './storage'

// Every sale is written to IndexedDB before it is sent, and leaves it only when the server has
// recorded or refused it. So a crash, a dead connection or a fault in the server cannot lose a
// sale. Sending is safe to repeat: every order carries a clientOrderId, and the server answers a
// second one with the bill it already made.

interface QueueState {
  /** Queued orders of the signed-in user's tenant, oldest first. */
  orders: QueuedOrder[]
  syncing: boolean
}

export const useOrderQueue = create<QueueState>(() => ({ orders: [], syncing: false }))

const tenantId = () => useAuthStore.getState().user?.tenantId

/** Sales the till of this tab is sending right now. In the queue, but not "waiting" yet. */
const atTheTill = new Set<string>()

/** Reloads the list from IndexedDB for the current tenant. */
export async function loadQueue(): Promise<void> {
  const tenant = tenantId()
  const orders = tenant ? await offlineDb.listOrders(tenant) : []
  loadDifferences(tenant)
  useOrderQueue.setState({ orders: orders.filter((o) => !atTheTill.has(o.clientOrderId)) })
}

// ---------- Answers nobody was waiting for ----------

type AnswerListener = (clientOrderId: string, answer: Answer) => void
const listeners = new Set<AnswerListener>()

/**
 * Hears of the answer to every bill that was no longer in front of the cashier: a late one, and
 * those to waiting sales. Returns the function that stops it.
 */
export function onLaterAnswer(listener: AnswerListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function announce(clientOrderId: string, answer: Answer) {
  for (const listener of listeners) listener(clientOrderId, answer)
}

// ---------- One sale at the till ----------

export type SaleResult =
  | { kind: 'sent'; order: Order }
  /** On this device, to be sent later. The customer can go. */
  | { kind: 'queued'; queued: QueuedOrder }
  /** Only for a bill that cannot be queued: it may or may not have been recorded. */
  | { kind: 'unanswered' }

/**
 * Records a sale: on this device first, then on the server. Without an answer that settles it
 * the sale stays on the device and is sent again later. Rejects only when the server refused the
 * sale (e.g. not enough stock), or certainly did not take one that cannot be queued.
 *
 * A bill that spends points is never queued: only the server knows the balance, and it could
 * refuse the bill after the customer has left. `retry` says that such a bill was sent before.
 */
export async function submitSale(
  request: CreateOrder,
  summary: QueuedOrder['summary'],
  { retry = false } = {},
): Promise<SaleResult> {
  const tenant = tenantId()
  if (!tenant) throw new Error('Cannot record a sale without a signed-in user')
  const { online } = useNetworkStore.getState()
  const { clientOrderId } = request

  const queued: QueuedOrder = {
    clientOrderId,
    tenantId: tenant,
    request,
    summary,
    createdAt: new Date().toISOString(),
    status: 'pending',
  }

  atTheTill.add(clientOrderId)
  try {
    const usesPoints = (request.pointsRedeemed ?? 0) > 0
    if (usesPoints || !(await putInQueue(queued))) return await sendUnqueued(request, online, retry)

    if (online) {
      const answer = await sendBill(request, {
        settle: async (answer) => {
          if (answer.kind === 'recorded') await offlineDb.deleteOrder(clientOrderId)
          if (answer.kind === 'refused') {
            // In this order: a crash in between must leave the sale in the queue, not nowhere.
            unmarkCart(clientOrderId)
            await offlineDb.deleteOrder(clientOrderId)
          }
        },
        settleLate: (answer) => settleWaitingLate(queued, answer),
      })
      if (answer.kind === 'refused') throw answer.error
      if (answer.kind === 'recorded') {
        await deductLocalStock(clientOrderId, request.items)
        return { kind: 'sent', order: answer.order }
      }
    }
    await deductLocalStock(clientOrderId, request.items)
    return { kind: 'queued', queued }
  } finally {
    atTheTill.delete(clientOrderId)
    await loadQueue().catch(() => {})
  }
}

/** False when this device cannot store the sale (blocked or full storage). */
async function putInQueue(queued: QueuedOrder): Promise<boolean> {
  try {
    await offlineDb.putOrder(queued)
  } catch {
    return false
  }
  markCartQueued(queued.clientOrderId)
  // This device may be the only place that has the sale.
  void protectStorage()
  return true
}

async function sendUnqueued(
  request: CreateOrder,
  online: boolean,
  retry: boolean,
): Promise<SaleResult> {
  if (!online) {
    if (retry) return { kind: 'unanswered' }
    throw new Error('Neither the server nor this device can take the sale')
  }
  const answer = await sendBill(request, {
    settle: async () => {},
    settleLate: async (late) => {
      announce(request.clientOrderId, late)
      if (late.kind !== 'recorded') return
      refreshFigures()
      await deductLocalStock(request.clientOrderId, request.items)
    },
  })
  if (answer.kind === 'recorded') {
    await deductLocalStock(request.clientOrderId, request.items)
    return { kind: 'sent', order: answer.order }
  }
  if (answer.kind === 'refused') throw answer.error
  // The first attempt was certainly not taken: the cart may be changed. After an attempt
  // without an answer that cannot be said any more.
  if (!retry && answer.kind === 'open' && isSaleNotTaken(answer.error)) throw answer.error
  return { kind: 'unanswered' }
}

// ---------- Waiting sales ----------

/** Writes down what the answer to a waiting sale means for it. */
async function settleWaiting(queued: QueuedOrder, answer: Answer) {
  if (answer.kind === 'recorded') {
    noteDifference(queued, answer.order)
    await offlineDb.deleteOrder(queued.clientOrderId)
  } else if (answer.kind === 'refused') {
    const problem = getProblem(answer.error)
    // Not put back if it is gone: another attempt was recorded, or someone discarded it.
    await offlineDb.changeOrder(queued.clientOrderId, (order) => ({
      ...order,
      status: 'failed',
      error: errorMessage(answer.error, ''),
      errorCode: problem?.code,
      errorParams: problem?.params,
    }))
  } else {
    return
  }
  announce(queued.clientOrderId, answer)
}

async function settleWaitingLate(queued: QueuedOrder, answer: Answer) {
  await settleWaiting(queued, answer)
  if (answer.kind === 'recorded') refreshFigures()
  await loadQueue()
}

/** A sale was recorded behind the cashier's back: stock, sales figures and points have changed. */
function refreshFigures() {
  // The last two are written out: this file is loaded with the app, their pages are not.
  for (const queryKey of [INVENTORY_KEY, DASHBOARD_KEY, ['reports'], ['customers']]) {
    void queryClient.invalidateQueries({ queryKey })
  }
}

export interface SyncReport {
  sent: number
  failed: number
}

/** True when the next bill would fare no better: no connection, no session, too many requests. */
function stopsSending(error: unknown): boolean {
  if (error === undefined || isNetworkError(error)) return true
  return [401, 403, 408, 429].includes(getStatus(error) ?? 0)
}

/**
 * Sends the pending orders, oldest first. Stops at the first sign the server cannot take any
 * (the rest stay pending); a fault with one bill does not hold up the others. An order the
 * server refuses is marked 'failed' and left for a person to retry or discard; it is not
 * retried automatically.
 */
export async function syncQueue(): Promise<SyncReport> {
  const report: SyncReport = { sent: 0, failed: 0 }
  const tenant = tenantId()
  if (!tenant || useOrderQueue.getState().syncing || !useNetworkStore.getState().online) {
    return report
  }

  useOrderQueue.setState({ syncing: true })
  try {
    const pending = (await offlineDb.listOrders(tenant)).filter(
      (order) => order.status === 'pending' && !atTheTill.has(order.clientOrderId),
    )
    for (const queued of pending) {
      // Someone of another shop has signed in meanwhile: these are not theirs to send.
      if (tenantId() !== tenant) break
      const answer = await sendBill(queued.request, {
        // Another tab may have sent it while this one waited for its turn.
        wanted: async () =>
          (await offlineDb.getOrder(queued.clientOrderId))?.status === 'pending' &&
          tenantId() === tenant,
        settle: (answer) => settleWaiting(queued, answer),
        settleLate: (answer) => settleWaitingLate(queued, answer),
      })
      if (answer.kind === 'recorded') report.sent++
      if (answer.kind === 'refused') report.failed++
      if (answer.kind === 'open' && stopsSending(answer.error)) break
    }
  } finally {
    useOrderQueue.setState({ syncing: false })
    await loadQueue()
  }

  if (report.sent > 0) {
    // The server now has new sales: refresh stock everywhere, including the offline copy. A
    // download that began when the connection returned may have been too early for them.
    refreshFigures()
    void syncCatalog({ fresh: true })
  }
  return report
}

/** Puts a refused order back in line (e.g. after restocking) and tries to send it. */
export async function retryOrder(queued: QueuedOrder): Promise<SyncReport> {
  await offlineDb.changeOrder(queued.clientOrderId, (order) => ({
    ...order,
    status: 'pending',
    error: undefined,
  }))
  await loadQueue()
  return syncQueue()
}

/** Removes an order for good. The sale is then not recorded anywhere. */
export async function discardOrder(clientOrderId: string): Promise<void> {
  await offlineDb.deleteOrder(clientOrderId)
  await loadQueue()
}
