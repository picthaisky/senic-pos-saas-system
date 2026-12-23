import type { TFunction } from 'i18next'
import { create } from 'zustand'
import { formatCurrency, formatNumber } from '@/lib/format'
import { playScanError } from './tone'

// What the till has to tell the cashier about a scan or the bill. Unlike a toast, a notice stays
// until someone closes it: a message that goes away by itself lets an unpaid item leave the shop.

export type TillNotice =
  /** No item has this code. Nothing was added. */
  | { kind: 'unknownBarcode'; code: string }
  /** The server could not be asked. Not the same as "no such item": scan again. */
  | { kind: 'lookupFailed'; code: string }
  /** The item is closed for sale. It is not in the cart. */
  | { kind: 'itemInactive'; name: string }
  | { kind: 'outOfStock'; name: string }
  /** The system has fewer than the cart asks for. */
  | { kind: 'stockLimit'; name: string; available: number }
  /** The server has another price by now; the line has it too. */
  | { kind: 'priceUpdated'; name: string; oldPrice: number; newPrice: number }
  /** A scan while the payment step was open, or a bill without an answer. Not added. */
  | { kind: 'scanDuringPayment'; code: string }
  /** A scan made while a bill was being sent, which was then refused. Not added. */
  | { kind: 'scanNotAdded'; code: string }
  /** The open bill is back after a reload. */
  | { kind: 'cartRestored' }
  /** The kept cart was already paid: that sale is recorded, or waits to be sent. */
  | { kind: 'saleKept' }

export type ShownNotice = TillNotice & {
  id: number
  /** How often the same thing happened, e.g. the same unknown code scanned three times. */
  count: number
}

export const useTillNotices = create<{ notices: ShownNotice[] }>(() => ({ notices: [] }))

let nextId = 1

const QUIET: TillNotice['kind'][] = ['priceUpdated', 'cartRestored', 'saleKept']
/** News, not a problem: shown without the tone. */
export const isQuiet = (notice: TillNotice) => QUIET.includes(notice.kind)

/** These are about the bill on screen and mean nothing to the next one. */
const OF_THE_BILL: TillNotice['kind'][] = [
  'outOfStock',
  'stockLimit',
  'priceUpdated',
  'cartRestored',
  'saleKept',
]

/** Shows a notice, newest first. The same one again only counts up. */
export function notify(notice: TillNotice) {
  if (!isQuiet(notice)) playScanError()
  const { notices } = useTillNotices.getState()
  const same = notices.find(({ id: _id, count: _count, ...shown }) => isSame(shown, notice))
  const next = { ...notice, id: same?.id ?? nextId++, count: (same?.count ?? 0) + 1 }
  useTillNotices.setState({ notices: [next, ...notices.filter((other) => other !== same)] })
}

function isSame(a: object, b: object) {
  const values = b as Record<string, unknown>
  return Object.entries(a).every(([key, value]) => values[key] === value)
}

export function dismissNotice(id: number) {
  useTillNotices.setState(({ notices }) => ({ notices: notices.filter((n) => n.id !== id) }))
}

export function dismissBillNotices() {
  useTillNotices.setState(({ notices }) => ({
    notices: notices.filter((notice) => !OF_THE_BILL.includes(notice.kind)),
  }))
}

export const clearNotices = () => useTillNotices.setState({ notices: [] })

/** The sentence of a notice in the current language. */
export function noticeText(t: TFunction, notice: TillNotice): string {
  switch (notice.kind) {
    case 'unknownBarcode':
      return t('pos.barcodeNotFound', { barcode: notice.code })
    case 'lookupFailed':
      return t('pos.notice.lookupFailed', { barcode: notice.code })
    case 'itemInactive':
      return t('pos.notice.itemInactive', { name: notice.name })
    case 'outOfStock':
      return t('pos.notice.outOfStock', { name: notice.name })
    case 'stockLimit':
      return t('pos.notice.stockLimit', {
        name: notice.name,
        available: formatNumber(notice.available),
      })
    case 'priceUpdated':
      return t('pos.notice.priceUpdated', {
        name: notice.name,
        old: formatCurrency(notice.oldPrice),
        new: formatCurrency(notice.newPrice),
      })
    case 'scanDuringPayment':
      return t('pos.notice.scanDuringPayment', { barcode: notice.code })
    case 'scanNotAdded':
      return t('pos.notice.scanNotAdded', { barcode: notice.code })
    case 'cartRestored':
      return t('pos.notice.cartRestored')
    case 'saleKept':
      return t('pos.notice.saleKept')
  }
}
