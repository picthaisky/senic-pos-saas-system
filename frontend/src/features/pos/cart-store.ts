import { create } from 'zustand'
import { newId } from '@/lib/new-id'
import type { InventoryItem } from '@/features/inventory/types'
import {
  type BillDiscount,
  billTotals,
  lineSubtotal,
  type VatSettings,
} from '@/features/shop/pricing'
import type { PaymentMethod } from './types'

export interface CartLine {
  inventoryItemId: string
  name: string
  unitPrice: number
  quantity: number
  /** Baht off this line, as typed. More than the line is worth is an error: `cartProblems`. */
  discount: number
  /** Stock on hand as last known; the quantity cannot be raised above it. */
  available: number
}

interface CartState {
  lines: CartLine[]
  customerId: string | null
  /** Shown with the cart without loading the customers again. */
  customerName: string | null
  paymentMethod: PaymentMethod
  /** Off the whole bill, after the line discounts. */
  billDiscount: BillDiscount
  /** Points of the chosen customer to use as a discount; back to 0 when the customer changes. */
  pointsToRedeem: number
  /** Idempotency key for the order this cart becomes; renewed whenever the cart is cleared. */
  clientOrderId: string
  /**
   * True while the bill is being sent, waits for its answer, or a kept cart is being brought
   * back. Every change below is then ignored, except `reset`.
   */
  locked: boolean
  /** True for the moment a kept cart is being brought back (cart-session.ts). */
  restoring: boolean
  /** Adds one unit. Returns false when the item is already at its stock limit. */
  addItem: (item: InventoryItem) => boolean
  /** Raised no further than the stock on hand; zero or less removes the line. */
  setQuantity: (inventoryItemId: string, quantity: number) => void
  removeItem: (inventoryItemId: string) => void
  setLineDiscount: (inventoryItemId: string, discount: number) => void
  setBillDiscount: (discount: BillDiscount) => void
  setPointsToRedeem: (points: number) => void
  /** What the item is now, for the line that has it. Never changes the quantity. */
  refreshLine: (item: InventoryItem) => void
  setCustomer: (customerId: string | null, customerName?: string) => void
  setPaymentMethod: (method: PaymentMethod) => void
  clear: () => void
  /** Starts an empty cart, locked or not. For the end of a sale, and of a session. */
  reset: () => void
  setLocked: (locked: boolean) => void
}

const NO_DISCOUNT: BillDiscount = { kind: 'amount', value: 0 }

const emptyCart = () => ({
  lines: [] as CartLine[],
  customerId: null,
  customerName: null,
  paymentMethod: 'Cash' as PaymentMethod,
  billDiscount: NO_DISCOUNT,
  pointsToRedeem: 0,
  clientOrderId: newId(),
  locked: false,
  restoring: false,
})

export const useCartStore = create<CartState>((set, get) => {
  /** `set` for the changes a person makes, which a locked cart does not take. */
  const change = (changes: Partial<CartState>) => {
    if (!get().locked) set(changes)
  }
  /**
   * With its last line the bill is over: an empty cart shows no customer, discount or method, and
   * what is left of them would be on the bill of the next customer.
   */
  const keepLines = (lines: CartLine[]) =>
    change(lines.length === 0 && get().lines.length > 0 ? emptyCart() : { lines })
  const changeLine = (inventoryItemId: string, next: (line: CartLine) => CartLine) =>
    keepLines(
      get()
        .lines.map((line) => (line.inventoryItemId === inventoryItemId ? next(line) : line))
        .filter((line) => line.quantity > 0),
    )

  return {
    ...emptyCart(),

    addItem: (item) => {
      if (get().locked) return false
      const existing = get().lines.find((line) => line.inventoryItemId === item.id)
      if ((existing?.quantity ?? 0) >= item.quantity) return false
      if (existing) {
        changeLine(item.id, (line) => ({
          ...line,
          quantity: line.quantity + 1,
          available: item.quantity,
        }))
      } else {
        const line: CartLine = {
          inventoryItemId: item.id,
          name: item.name,
          unitPrice: item.price,
          quantity: 1,
          discount: 0,
          available: item.quantity,
        }
        change({ lines: [...get().lines, line] })
      }
      return true
    },

    setQuantity: (inventoryItemId, quantity) =>
      changeLine(inventoryItemId, (line) => ({
        ...line,
        // Lowering is always possible, also on a line that is above the stock by now.
        quantity:
          quantity > line.quantity
            ? Math.max(line.quantity, Math.min(quantity, line.available))
            : quantity,
      })),

    removeItem: (inventoryItemId) =>
      keepLines(get().lines.filter((line) => line.inventoryItemId !== inventoryItemId)),

    setLineDiscount: (inventoryItemId, discount) =>
      changeLine(inventoryItemId, (line) => ({
        ...line,
        discount: Number.isFinite(discount) ? Math.max(0, discount) : 0,
      })),

    setBillDiscount: (billDiscount) =>
      change({
        billDiscount: {
          kind: billDiscount.kind,
          value: Number.isFinite(billDiscount.value) ? Math.max(0, billDiscount.value) : 0,
        },
      }),

    setPointsToRedeem: (points) =>
      change({ pointsToRedeem: Number.isFinite(points) ? Math.max(0, Math.floor(points)) : 0 }),

    refreshLine: (item) =>
      changeLine(item.id, (line) => ({
        ...line,
        name: item.name,
        unitPrice: item.price,
        available: item.quantity,
      })),

    // The points belong to the customer: another customer starts from none.
    setCustomer: (customerId, customerName) =>
      change({
        customerId,
        customerName: customerId ? (customerName ?? null) : null,
        pointsToRedeem: 0,
      }),
    setPaymentMethod: (paymentMethod) => change({ paymentMethod }),
    clear: () => change(emptyCart()),
    reset: () => set(emptyCart()),
    setLocked: (locked) => set({ locked }),
  }
})

/** Resolves once a kept cart, if there was one, is back or given up. */
export function whenCartReady(): Promise<void> {
  if (!useCartStore.getState().restoring) return Promise.resolve()
  return new Promise((resolve) => {
    const stop = useCartStore.subscribe((state) => {
      if (state.restoring) return
      stop()
      resolve()
    })
  })
}

/** The discounts that are larger than what they are taken off, with the most each may be. */
export interface CartProblems {
  /** By inventoryItemId: the most baht this line can be reduced by. */
  lineDiscounts: Record<string, number>
  /** The most the bill can be reduced by, in the unit it was typed in. */
  billDiscount: { kind: BillDiscount['kind']; max: number } | null
}

/**
 * Such a discount is never cut down without a word: it is usually a typing error, or a barcode
 * that landed in the field, and a cut one makes the goods free. The field says so and the bill
 * cannot be paid until it is corrected.
 */
export function cartProblems(lines: CartLine[], billDiscount: BillDiscount): CartProblems {
  const lineDiscounts: Record<string, number> = {}
  for (const line of lines) {
    const worth = lineSubtotal({ ...line, discount: 0 })
    if (line.discount > worth) lineDiscounts[line.inventoryItemId] = worth
  }
  const max =
    billDiscount.kind === 'percent'
      ? 100
      : billTotals(lines, NO_DISCOUNT, { vatMode: 'None', vatRatePercent: 0 }).itemsTotal
  return {
    lineDiscounts,
    billDiscount:
      lines.length > 0 && billDiscount.value > max ? { kind: billDiscount.kind, max } : null,
  }
}

/**
 * What the till shows before the sale. The amounts on the saved bill come from the backend,
 * which does the same arithmetic (features/shop/pricing.ts).
 */
export function cartTotals(
  lines: CartLine[],
  billDiscount: BillDiscount,
  vat: VatSettings,
  pointsDiscount = 0,
) {
  return {
    itemCount: lines.reduce((sum, line) => sum + line.quantity, 0),
    ...billTotals(lines, billDiscount, vat, pointsDiscount),
  }
}
