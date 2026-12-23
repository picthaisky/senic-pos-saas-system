import i18n from '@/i18n'
import { errorMessage, getProblem, isNetworkError, messageForCode } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'
import { toast } from '@/stores/toast'
import { markCartUnanswered, unmarkCart, updateLinesFromDevice } from './cart-session'
import { useCartStore } from './cart-store'
import { syncCatalog } from './offline/catalog'
import { amountDifference } from './offline/differences'
import { onLaterAnswer, type SaleResult, submitSale, useOrderQueue } from './offline/queue'
import { sendWaitingSales } from './offline/report'
import { dismissBillNotices } from './scan/notices'
import { type Bill, type SaleRefusal, type TillPhase, useTillStore } from './till-store'
import type { Order } from './types'

// One sale from "pay" to its result. The cart is locked from the first moment, so what is
// recorded is what the cashier saw; it is emptied only when the bill is recorded, or safely on
// this device.

/** The payment step opens. The caller has checked that the bill can be paid (useCheckout). */
export function openPayment() {
  if (useTillStore.getState().phase === 'selling') {
    useTillStore.setState({ phase: 'paying', refusal: null })
  }
}

/** Back to the cart, which is as it was. Does nothing while a bill is on its way. */
export function closePayment() {
  if (useTillStore.getState().phase === 'paying') {
    useTillStore.setState({ phase: 'selling', refusal: null })
  }
}

/** Sends the bill. A second call while one is on its way, or after it, does nothing. */
export async function sendSale(bill: Bill): Promise<void> {
  const { phase } = useTillStore.getState()
  if (phase === 'selling' || phase === 'paying') await send(bill, phase)
}

/** Sends the bill without an answer again, exactly as it was: it cannot be recorded twice. */
export async function retrySale(): Promise<void> {
  const { phase, bill } = useTillStore.getState()
  if (phase === 'unanswered' && bill) await send(bill, phase)
}

const isCurrent = (clientOrderId: string) =>
  useTillStore.getState().bill?.request.clientOrderId === clientOrderId

/** Bills whose answer came in the moment between the limit and the result on screen. */
const answeredEarly = new Map<string, Order>()
/** The sale the cashier made last, sent or not: its number is wanted when it arrives. */
let lastSale: string | null = null

async function send(bill: Bill, from: TillPhase) {
  const { clientOrderId, pointsRedeemed = 0 } = bill.request
  useCartStore.getState().setLocked(true)
  useTillStore.setState({ phase: 'sending', bill, refusal: null })
  // Written down before it leaves: a bill with points has no copy in the queue.
  if (pointsRedeemed > 0) markCartUnanswered(bill)

  let result: SaleResult
  try {
    result = await submitSale(bill.request, bill.summary, { retry: from === 'unanswered' })
  } catch (error) {
    // Signed out meanwhile, or a late answer has already settled it.
    if (isCurrent(clientOrderId)) refuse(clientOrderId, error, from)
    return
  }
  if (!isCurrent(clientOrderId)) return

  if (result.kind === 'unanswered') {
    // Also for a bill this device could not store: from here on it must not be changed.
    markCartUnanswered(bill)
    useTillStore.setState({ phase: 'unanswered' })
    return
  }
  lastSale = clientOrderId
  const early = answeredEarly.get(clientOrderId)
  answeredEarly.clear()
  if (result.kind === 'queued' && !early) {
    // This sale has no number yet; the bill before it belongs to another customer.
    finish({ phase: 'done', outcome: result, lastBill: null })
    return
  }
  recorded(bill, result.kind === 'sent' ? result.order : early!, result.kind === 'queued')
  // The server is there: whatever is still waiting can go too.
  if (useOrderQueue.getState().orders.some((order) => order.status === 'pending')) {
    void sendWaitingSales()
  }
}

function finish(state: Partial<ReturnType<typeof useTillStore.getState>>) {
  useCartStore.getState().reset()
  dismissBillNotices()
  useTillStore.setState({ bill: null, refusal: null, ...state })
}

function recorded(bill: Bill, order: Order, late: boolean) {
  const shown = bill.summary.total
  finish({
    phase: 'done',
    lastBill: order,
    outcome: {
      kind: 'sent',
      order,
      shown,
      difference: amountDifference(order.netAmount, shown),
      late,
    },
  })
}

function refuse(clientOrderId: string, error: unknown, from: TillPhase) {
  unmarkCart(clientOrderId)
  useCartStore.getState().setLocked(false)
  const problem = getProblem(error)
  useTillStore.setState({
    // Also after a bill without an answer: only the payment step says why it was turned down, and
    // without that the cashier takes the sale as recorded.
    phase: from === 'selling' ? 'selling' : 'paying',
    bill: null,
    refusal: {
      code: problem?.code,
      params: problem?.params,
      message: isNetworkError(error) ? '' : errorMessage(error, ''),
    },
  })
  // The server knows something this device does not: a price, a stock, a removed item.
  const refusedAt = Date.now()
  void syncCatalog({ fresh: true }).then(() => updateLinesFromDevice(refusedAt))
}

/** Why the last attempt was turned down, in the current language. */
export function refusalText(refusal: SaleRefusal): string {
  return (
    messageForCode(refusal.code, refusal.params) || refusal.message || i18n.t('pos.checkoutFailed')
  )
}

// Answers that come when the cashier has moved on.
onLaterAnswer((clientOrderId, answer) => {
  const { phase, bill, outcome } = useTillStore.getState()

  if (bill && isCurrent(clientOrderId)) {
    const hasNoCopy = phase === 'unanswered' || (bill.request.pointsRedeemed ?? 0) > 0
    if (answer.kind === 'recorded') {
      if (hasNoCopy) {
        lastSale = clientOrderId
        recorded(bill, answer.order, true)
      } else {
        // `send` is about to show the result.
        answeredEarly.set(clientOrderId, answer.order)
      }
      return
    }
    if (hasNoCopy) {
      // While it is being sent once more, that attempt has the last word.
      if (answer.kind === 'refused' && phase === 'unanswered') {
        refuse(clientOrderId, answer.error, phase)
      }
      return
    }
  }

  if (answer.kind === 'recorded' && lastSale === clientOrderId) {
    const { order } = answer
    useTillStore.setState({ lastBill: order })
    // Still looking at "saved on this device": now there is a number, and a receipt to print.
    if (phase === 'done' && outcome?.kind === 'queued') {
      const shown = outcome.queued.summary.total
      const difference = amountDifference(order.netAmount, shown)
      useTillStore.setState({ outcome: { kind: 'sent', order, shown, difference, late: true } })
    }
  }
  if (answer.kind === 'refused' && !useOrderQueue.getState().syncing) {
    toast.error(i18n.t('offline.syncRefused', { count: 1 }))
  }
})

useAuthStore.subscribe((state, previous) => {
  if (state.user?.id === previous.user?.id) return
  lastSale = null
  answeredEarly.clear()
})
