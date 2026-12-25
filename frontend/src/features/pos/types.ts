// Shapes from docs/API_REFERENCE.md §5.

import type { VatMode } from '@/features/shop/pricing'

export const PAYMENT_METHODS = [
  'Cash',
  'CreditCard',
  'DebitCard',
  'QRCode',
  'BankTransfer',
] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

/**
 * What only the till knows about a sale the server will get later: it records these instead of
 * working out the bill as if it were sold at that moment. Null = the till did not know.
 */
export interface OfflineFacts {
  /** UTC. */
  soldAt: string
  soldByUserId: string | null
  /** The VAT settings the till had; null when it had never received them. */
  vatMode: VatMode | null
  vatRatePercent: number | null
  /** What the customer paid. */
  netAmount: number
}

export type OrderStatus = 'Pending' | 'Processing' | 'Completed' | 'Cancelled' | 'Refunded'

export interface CreateOrder {
  /** null = walk-in customer. */
  customerId: string | null
  paymentMethod: PaymentMethod
  discountAmount: number
  /** Points of the customer used as a discount. Absent on sales queued by an older version. */
  pointsRedeemed?: number
  notes: string | null
  /** Generated per cart so a retried or re-synced order is not created twice. */
  clientOrderId: string
  /** Only in a kept bill, and absent on one kept by an older version. */
  offline?: OfflineFacts
  /** `unitPrice` is what it was sold for. Like `offline`, only in a kept bill. */
  items: { inventoryItemId: string; quantity: number; discount: number; unitPrice?: number }[]
}

/**
 * A sale as it goes over the wire. `expectedNetAmount` is what the cashier saw; the server then
 * refuses the sale instead of recording another amount. Only for a sale whose customer is still
 * at the counter: it is never part of a kept bill (`CreateOrder` in the queue and the backup
 * file), which must be recorded whatever has changed since.
 */
export interface OrderRequest extends CreateOrder {
  expectedNetAmount?: number
}

export interface OrderItem {
  id: string
  inventoryItemId: string
  itemName: string
  quantity: number
  unitPrice: number
  discount: number
  subtotal: number
  /** The price in the system when a late bill arrived, if it was sold for another; else null. */
  listPrice?: number | null
}

export interface Order {
  id: string
  orderNumber: string
  customerId: string | null
  customerName: string
  totalAmount: number
  discountAmount: number
  taxAmount: number
  netAmount: number
  /** How the shop's prices related to VAT when the bill was made. */
  vatMode: VatMode
  vatRatePercent: number
  /** Points this bill gave its customer. */
  pointsEarned: number
  /** Points the customer used on this bill, and the baht they took off. */
  pointsRedeemed: number
  pointsDiscount: number
  /** Name of the user who recorded the sale; null on bills made before it was kept. */
  soldByName: string | null
  status: OrderStatus
  paymentMethod: PaymentMethod
  createdAt: string
  completedAt: string | null
  /** Why the bill was cancelled; null when it was not, or when an older app sent no reason. */
  cancelReason: string | null
  // The rest only on a bill sold offline. Absent from an older API.
  /** When the server got it; null for a bill recorded while it was sold. */
  receivedAt?: string | null
  sentByName?: string | null
  /** The time of the till's clock, when that could not be used. */
  deviceSoldAt?: string | null
  /** What the till showed as paid, when the amount recorded is another. */
  tillNetAmount?: number | null
  /** The limit for cashiers this bill was over when it arrived. */
  overDiscountLimitPercent?: number | null
  /** The customer it was sold to is not there any more, so nobody got its points. */
  customerMissing?: boolean
  items: OrderItem[]
}

/** The signed-in user's own sales of today. */
export interface OwnSales {
  date: string
  orderCount: number
  netSales: number
  cancelledCount: number
  byPaymentMethod: { paymentMethod: PaymentMethod; orderCount: number; netSales: number }[]
  /** The latest ones, at most 100; cancelled ones too. */
  orders: Pick<
    Order,
    'id' | 'orderNumber' | 'createdAt' | 'paymentMethod' | 'netAmount' | 'status'
  >[]
}

/** A refused offline bill that a manager throws away: as the till has it. */
export interface DiscardSale {
  clientOrderId: string
  soldAt: string
  soldByUserId: string | null
  paymentMethod: PaymentMethod
  discountAmount: number
  total: number
  items: { name: string; quantity: number; unitPrice: number; discount: number }[]
  refusalCode: string | null
  reason: string
}
