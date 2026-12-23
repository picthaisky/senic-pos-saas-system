// Change at the till. A calculation on the screen only: what was received is not sent, not kept
// and not printed. In whole satang, like the bill itself (features/shop/pricing.ts).

const toSatang = (baht: number) => Math.round(baht * 100)

/** What is accepted while typing: up to 7 digits, so a barcode never fits, and 2 decimals. */
const AMOUNT = /^\d{0,7}(\.\d{0,2})?$/

/** The text as the field may hold it, or null when this is no amount and must not be taken. */
export function amountInput(typed: string): string | null {
  const text = typed.replace(/[,\s]/g, '')
  return AMOUNT.test(text) ? text : null
}

/** The baht in the field; null while it is empty, which means the exact amount was received. */
export function receivedOf(text: string): number | null {
  return /\d/.test(text) ? Number(text) : null
}

/** Received minus due, in baht. Less than 0 = still missing. */
export const changeOf = (received: number, due: number) =>
  (toSatang(received) - toSatang(due)) / 100

/** What a customer is likely to hand over: the amount rounded up to usual notes, ascending. */
export function quickAmounts(due: number): number[] {
  const satang = toSatang(due)
  if (satang <= 0) return []
  const rounded = [20, 50, 100, 500, 1000].map((note) => Math.ceil(satang / (note * 100)) * note)
  return [...new Set(rounded)].filter((baht) => baht * 100 > satang).sort((a, b) => a - b)
}
