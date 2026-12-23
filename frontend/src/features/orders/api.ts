import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CUSTOMERS_KEY } from '@/features/customers/api'
import { DASHBOARD_KEY } from '@/features/dashboard/api'
import { INVENTORY_KEY } from '@/features/inventory/api'
import { useTillStore } from '@/features/pos/till-store'
import type { Order, OrderStatus, OwnSales, PaymentMethod } from '@/features/pos/types'
import { api } from '@/lib/api'
import { fetchAllPages, type Page, type PageQuery } from '@/lib/paging'

// docs/API_REFERENCE.md §5.

export interface OrderFilter {
  /** `YYYY-MM-DD`, days of the shop's time zone, both inclusive. */
  from: string
  to: string
  status?: OrderStatus
}

/** A page of bills, with the completed sales of every bill matching the filter. */
export interface OrderPage extends Page<Order> {
  completedCount: number
  completedTotal: number
}

export const ordersApi = {
  page: (filter: OrderFilter, query: PageQuery) =>
    api.get<OrderPage>('/orders', { params: { ...filter, ...query } }).then((r) => r.data),

  /** Every bill matching the filter, read page by page (for an export). Newest first. */
  list: (filter: OrderFilter) => fetchAllPages((query) => ordersApi.page(filter, query)),
}

/** A refused offline bill a manager threw away, as the till reported it. */
export interface DiscardedSale {
  clientOrderId: string
  discardedAt: string
  discardedByName: string | null
  soldAt: string
  soldByName: string | null
  paymentMethod: PaymentMethod
  discountAmount: number
  total: number
  items: { name: string; quantity: number; unitPrice: number; discount: number }[]
  refusalCode: string | null
  reason: string
}

export const ORDERS_KEY = ['orders'] as const

/** Newest first. */
export function useOrdersPage(filter: OrderFilter, query: PageQuery, enabled = true) {
  return useQuery({
    queryKey: [...ORDERS_KEY, 'page', filter, query],
    queryFn: () => ordersApi.page(filter, query),
    placeholderData: keepPreviousData,
    enabled,
  })
}

/** The offline bills that were thrown away, latest first. In every plan, unlike the history. */
export function useDiscardedSales(query: PageQuery) {
  return useQuery({
    queryKey: [...ORDERS_KEY, 'discarded', query],
    queryFn: () =>
      api.get<Page<DiscardedSale>>('/orders/discarded', { params: query }).then((r) => r.data),
    placeholderData: keepPreviousData,
  })
}

/** What the signed-in user sold today, on any device. Asked again each time it is opened. */
export function useOwnSales(userId: string | undefined) {
  return useQuery({
    queryKey: [...ORDERS_KEY, 'mine', userId],
    queryFn: () => api.get<OwnSales>('/orders/mine').then((r) => r.data),
    staleTime: 0,
  })
}

/** Longest reason for cancelling the server keeps. */
export const CANCEL_REASON_MAX = 200

/** Cancels a bill and puts its items back in stock. Cancelling twice is harmless. */
export function useCancelOrder() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post<void>(`/orders/${id}/cancel`, { reason }),
    onSuccess: (_, { id, reason: cancelReason }) => {
      // The till offers this bill for printing again: the paper must say that it is cancelled.
      const { lastBill } = useTillStore.getState()
      if (lastBill?.id === id) {
        useTillStore.setState({ lastBill: { ...lastBill, status: 'Cancelled', cancelReason } })
      }
      // The bill changed, its items are back in stock, the day's sales dropped, the customer's
      // points were put right, and the change history has a new line.
      const changed = [
        ORDERS_KEY,
        INVENTORY_KEY,
        DASHBOARD_KEY,
        CUSTOMERS_KEY,
        ['reports'],
        ['audit'],
      ]
      for (const queryKey of changed) {
        void queryClient.invalidateQueries({ queryKey })
      }
    },
  })
}
