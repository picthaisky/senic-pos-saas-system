import type { InventoryItem } from '@/features/inventory/types'
import { api } from '@/lib/api'
import type { DiscardSale, Order, OrderRequest } from './types'

/**
 * How long a sale's request may stay open. Longer than the till waits (ANSWER_LIMIT_MS): an
 * answer that comes late still says that the sale was recorded, and under which number.
 */
const REQUEST_LIMIT_MS = 60_000

/** How long a lookup may take before the till goes on without it. */
export const LOOKUP_LIMIT_MS = 3_000

export const ordersApi = {
  create: (order: OrderRequest) =>
    api.post<Order>('/orders', order, { timeout: REQUEST_LIMIT_MS }).then((r) => r.data),

  /** Writes a refused offline bill down as thrown away. Repeating it changes nothing. */
  discard: (sale: DiscardSale) =>
    api.post<void>('/orders/discarded', sale, { timeout: REQUEST_LIMIT_MS }),
}

export const tillItemsApi = {
  /** Rejects with a 404 when no item has this barcode. Answers with items closed for sale too. */
  byBarcode: (barcode: string) =>
    api
      .get<InventoryItem>(`/inventory/barcode/${encodeURIComponent(barcode)}`, {
        timeout: LOOKUP_LIMIT_MS,
      })
      .then((r) => r.data),

  /** The item as the server has it now; undefined when it is not there any more. */
  current: async (item: Pick<InventoryItem, 'id' | 'barcode'>) => {
    const found = item.barcode
      ? await tillItemsApi.byBarcode(item.barcode)
      : await api
          .get<InventoryItem>(`/inventory/${item.id}`, { timeout: LOOKUP_LIMIT_MS })
          .then((r) => r.data)
    return found?.id === item.id ? found : undefined
  },
}
