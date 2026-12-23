import { create } from 'zustand'
import type { Order } from '../types'
import type { QueuedOrder } from './db'

// The server prices a bill with its own prices at the moment it arrives. For a sale sent later
// that can be another amount than the customer paid, and the customer is gone. Each such bill is
// listed until a person has dealt with it. Kept on the device, per shop.

export interface AmountDifference {
  clientOrderId: string
  orderId: string
  orderNumber: string
  /** When the sale was made at the till. */
  soldAt: string
  shown: number
  recorded: number
}

interface DifferencesState {
  tenantId: string | null
  differences: AmountDifference[]
}

export const useAmountDifferences = create<DifferencesState>(() => ({
  tenantId: null,
  differences: [],
}))

const key = (tenantId: string) => `senic.pos.differences.${tenantId}`
/** Nobody works through more than this; the oldest go first. */
const MAX = 200

function read(tenantId: string): AmountDifference[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key(tenantId)) ?? '[]')
    return Array.isArray(kept) ? (kept as AmountDifference[]) : []
  } catch {
    return []
  }
}

/** Reads the list of a shop from the device; none when nobody is signed in. */
export function loadDifferences(tenantId: string | undefined) {
  useAmountDifferences.setState({
    tenantId: tenantId ?? null,
    differences: tenantId ? read(tenantId) : [],
  })
}

function write(tenantId: string, change: (list: AmountDifference[]) => AmountDifference[]) {
  // From the device, not from memory: another tab may have added to it.
  const differences = change(read(tenantId)).slice(-MAX)
  try {
    localStorage.setItem(key(tenantId), JSON.stringify(differences))
  } catch {
    // Full or blocked storage: shown until the page is reloaded.
  }
  if (useAmountDifferences.getState().tenantId === tenantId) {
    useAmountDifferences.setState({ differences })
  }
}

/** Recorded minus shown, in baht, worked out in whole satang. */
export const amountDifference = (recorded: number, shown: number) =>
  (Math.round(recorded * 100) - Math.round(shown * 100)) / 100

/** Adds a waiting sale to the list if the server recorded another amount than was shown. */
export function noteDifference(queued: QueuedOrder, order: Order) {
  const shown = queued.summary.total
  if (amountDifference(order.netAmount, shown) === 0) return
  write(queued.tenantId, (list) => [
    ...list.filter((other) => other.clientOrderId !== queued.clientOrderId),
    {
      clientOrderId: queued.clientOrderId,
      orderId: order.id,
      orderNumber: order.orderNumber,
      soldAt: queued.createdAt,
      shown,
      recorded: order.netAmount,
    },
  ])
}

/** A person has dealt with it. */
export function dismissDifference(clientOrderId: string) {
  const { tenantId } = useAmountDifferences.getState()
  if (tenantId) write(tenantId, (list) => list.filter((d) => d.clientOrderId !== clientOrderId))
}
