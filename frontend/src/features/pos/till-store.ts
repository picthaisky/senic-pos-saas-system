import { create } from 'zustand'
import type { VatSettings } from '@/features/shop/pricing'
import type { QueuedOrder } from './offline/db'
import type { CreateOrder, Order } from './types'

// Where the till is in a sale. Only the facts live here; what moves them is in sale.ts.

export type TillPhase =
  /** Items are being added. */
  | 'selling'
  /** The payment step is open: the cart can still be left and changed. */
  | 'paying'
  /** The bill is on its way. The cart is locked. */
  | 'sending'
  /**
   * A bill that could not be kept on this device (it uses points) got no answer: the server may
   * have recorded it. The cart stays locked and only the same bill can be sent again.
   */
  | 'unanswered'
  /** The sale is over and its result is on screen, until the next sale starts. */
  | 'done'

/** A sale as it is sent, and what the cashier saw when they sent it. */
export interface Bill {
  request: CreateOrder
  summary: QueuedOrder['summary']
  /** How the shop charges VAT, as far as this device knew; null when it had never been told. */
  vat?: VatSettings | null
}

export type SaleOutcome =
  | {
      kind: 'sent'
      order: Order
      /** The total the cashier saw and asked the customer for. */
      shown: number
      /** Recorded minus shown, in baht: more than 0 = collect more, less = give back. */
      difference: number
      /** The number arrived after the cashier was told "saved on this device". */
      late: boolean
    }
  | { kind: 'queued'; queued: QueuedOrder }

/** Why the last attempt was turned down. Kept as code and values, so it follows the language. */
export interface SaleRefusal {
  code?: string
  params?: Record<string, string | number | null>
  /** For a reason without a code this app knows. */
  message: string
  /** What was turned down. */
  request: CreateOrder
}

interface TillState {
  phase: TillPhase
  /** The bill being sent, or waiting for its answer. */
  bill: Bill | null
  outcome: SaleOutcome | null
  refusal: SaleRefusal | null
  /** After a refusal: the items and settings are being loaded again. */
  reloading: boolean
  /** The last bill the server recorded for this user on this page load, to print it again. */
  lastBill: Order | null
}

const start: TillState = {
  phase: 'selling',
  bill: null,
  outcome: null,
  refusal: null,
  reloading: false,
  lastBill: null,
}

export const useTillStore = create<TillState>(() => start)

/** Forgets the sale and the last bill: another person has the till. */
export const resetTill = () => useTillStore.setState(start)

/** Ends the result of a sale, if one is on screen, so the next bill can start. */
export function startNextSale() {
  if (useTillStore.getState().phase === 'done') {
    useTillStore.setState({ phase: 'selling', outcome: null, refusal: null })
  }
}

/** Resolves once no bill is on its way. Sending ends by itself after the answer limit. */
export function whenNotSending(): Promise<void> {
  if (useTillStore.getState().phase !== 'sending') return Promise.resolve()
  return new Promise((resolve) => {
    const stop = useTillStore.subscribe((state) => {
      if (state.phase === 'sending') return
      stop()
      resolve()
    })
  })
}
