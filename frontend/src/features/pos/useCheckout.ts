import { useQueryClient } from '@tanstack/react-query'
import { CUSTOMERS_KEY } from '@/features/customers/api'
import { DASHBOARD_KEY } from '@/features/dashboard/api'
import { INVENTORY_KEY } from '@/features/inventory/api'
import {
  lineDiscountOf,
  maxDiscountOf,
  maxRedeemablePoints,
  pointsDiscountOf,
  pointsFor,
} from '@/features/shop/pricing'
import { hasAnyRole, useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { cartProblems, cartTotals, useCartStore } from './cart-store'
import { openPayment, retrySale, sendSale } from './sale'
import { useScanList } from './scan/scan-list'
import { type Bill, useTillStore } from './till-store'
import type { CreateOrder } from './types'
import { useTillSettings } from './useTillSettings'

/** Why the bill cannot be paid at this moment. */
export type PaymentBlock =
  /** On its way, or waiting for an answer. */
  | 'locked'
  | 'empty'
  /** A scan is still being looked up: its item belongs on this bill. */
  | 'scanning'
  /** The first sale of a new device, before the shop's VAT mode is known. */
  | 'settings'
  /** A discount is larger than what it is taken off (`problems` says which). */
  | 'discount'
  /** More discount than the shop lets a cashier give. */
  | 'discountLimit'
  /**
   * Fewer points can be used than when the payment step was opened (no connection, or a smaller
   * balance), so the amount the customer was told is not the amount any more.
   */
  | 'points'

/** Two amounts in baht, compared in whole satang. */
const exceeds = (amount: number, max: number) => Math.round(amount * 100) > Math.round(max * 100)

/** Everything of a sale that decides its amount; how it is paid does not. */
const pricedParts = ({ customerId, discountAmount, pointsRedeemed, items }: CreateOrder) =>
  JSON.stringify([customerId, discountAmount, pointsRedeemed ?? 0, items])

/**
 * The bill in the cart: its amounts, what stands in the way of paying it, and the steps to pay.
 * `customer` is the customer chosen in the cart, once their points are known.
 */
export function useCheckout(customer?: { id: string; loyaltyPoints: number }) {
  const cart = useCartStore()
  const phase = useTillStore((state) => state.phase)
  const bill = useTillStore((state) => state.bill)
  const refusal = useTillStore((state) => state.refusal)
  const isScanning = useScanList((state) => state.waiting.length > 0)
  const online = useNetworkStore((state) => state.online)
  const { shop, state: settings } = useTillSettings()
  const queryClient = useQueryClient()

  // Points as a discount: only for a chosen customer with points, in a shop that has set what
  // a point is worth, and only while online, because the balance on this device may be stale.
  const balance = customer && customer.id === cart.customerId ? customer.loyaltyPoints : 0
  const canUsePoints = shop.pointValueBaht > 0 && balance > 0
  const beforePoints = cartTotals(cart.lines, cart.billDiscount, shop)
  const maxPoints =
    canUsePoints && online
      ? maxRedeemablePoints(
          beforePoints.itemsTotal - beforePoints.billDiscount,
          shop.pointValueBaht,
          balance,
        )
      : 0
  // A bill on its way keeps the points it was sent with, whatever the balance says by now.
  const pointsUsed = bill
    ? (bill.request.pointsRedeemed ?? 0)
    : Math.min(cart.pointsToRedeem, maxPoints)

  const totals = cartTotals(
    cart.lines,
    cart.billDiscount,
    shop,
    pointsDiscountOf(pointsUsed, shop.pointValueBaht),
  )
  const problems = cartProblems(cart.lines, cart.billDiscount)

  // The shop may limit what a cashier gives away; the server checks it too, for a sale at the
  // counter. Offline this is the only check, with the limit as this device last saw it.
  const isManager = useAuthStore((state) => hasAnyRole(state.user, ['Admin', 'Owner']))
  const limitPercent = shop.cashierMaxDiscountPercent
  const maxDiscount = maxDiscountOf(totals.gross, limitPercent)
  const discountLimit =
    isManager || limitPercent >= 100
      ? null
      : {
          percent: limitPercent,
          max: maxDiscount,
          isExceeded: exceeds(totals.lineDiscounts + totals.billDiscount, maxDiscount),
        }

  let blocked: PaymentBlock | null = null
  if (cart.locked) blocked = 'locked'
  else if (cart.lines.length === 0) blocked = 'empty'
  else if (isScanning) blocked = 'scanning'
  else if (settings === 'loading') blocked = 'settings'
  else if (problems.billDiscount || Object.keys(problems.lineDiscounts).length > 0)
    blocked = 'discount'
  else if (discountLimit?.isExceeded) blocked = 'discountLimit'
  else if (phase === 'paying' && cart.pointsToRedeem > pointsUsed) blocked = 'points'

  const request: CreateOrder = {
    customerId: cart.customerId,
    paymentMethod: cart.paymentMethod,
    discountAmount: totals.billDiscount,
    pointsRedeemed: pointsUsed,
    notes: null,
    clientOrderId: cart.clientOrderId,
    items: cart.lines.map((line) => ({
      inventoryItemId: line.inventoryItemId,
      quantity: line.quantity,
      discount: lineDiscountOf(line),
    })),
  }
  // The server has said what exactly this sale comes to. Its word counts, also when the new prices
  // could not be loaded: otherwise the same amount would be sent and refused again and again.
  const said =
    refusal?.code === 'sale_total_changed' && pricedParts(refusal.request) === pricedParts(request)
      ? Number(refusal.params?.netAmount)
      : NaN
  const total = Number.isFinite(said) ? said : totals.total

  const currentBill = (): Bill => ({
    request,
    summary: {
      lines: cart.lines.map(({ name, quantity, unitPrice }) => ({ name, quantity, unitPrice })),
      total,
    },
    vat:
      settings === 'missing'
        ? null
        : { vatMode: shop.vatMode, vatRatePercent: shop.vatRatePercent },
  })

  async function andRefresh(sending: Promise<void>) {
    await sending
    const { phase: now, outcome, refusal: reason } = useTillStore.getState()
    if (reason?.code === 'not_enough_points') {
      void queryClient.invalidateQueries({ queryKey: CUSTOMERS_KEY })
    }
    if (now !== 'done' || outcome?.kind !== 'sent') return
    // A sale changes stock levels, the figures of dashboard and reports, and the customer's points.
    for (const queryKey of [INVENTORY_KEY, DASHBOARD_KEY, ['reports']]) {
      void queryClient.invalidateQueries({ queryKey })
    }
    if (outcome.order.customerId) {
      void queryClient.invalidateQueries({ queryKey: CUSTOMERS_KEY })
    }
  }

  return {
    phase,
    shop,
    settings,
    totals,
    problems,
    /** Null when this person may give any discount. */
    discountLimit,
    blocked,
    /** What the customer is asked for. On a bill being sent, the amount it was sent with. */
    amountDue: bill?.summary.total ?? total,
    /** Discounts make the goods free: ask before `pay`. */
    isFree: cart.lines.length > 0 && total === 0,
    points: {
      canUse: canUsePoints,
      balance,
      max: maxPoints,
      used: pointsUsed,
      toEarn: cart.customerId ? pointsFor(total, shop.bahtPerPoint) : 0,
    },
    openPayment: () => {
      if (blocked) return
      // What the cart shows is what is paid. Points it could not count do not come back later.
      if (cart.pointsToRedeem !== pointsUsed) cart.setPointsToRedeem(pointsUsed)
      openPayment()
    },
    pay: () => (blocked ? Promise.resolve() : andRefresh(sendSale(currentBill()))),
    /** For the phase 'unanswered': the same bill again. */
    retry: () => andRefresh(retrySale()),
  }
}
