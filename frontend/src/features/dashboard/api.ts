import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

// Shapes from docs/API_REFERENCE.md §6.

export interface DailySales {
  /** `YYYY-MM-DD` */
  date: string
  total: number
  orderCount: number
}

export interface TopItem {
  inventoryItemId: string
  name: string
  quantity: number
  total: number
}

export interface DashboardSummary {
  totalSales: number
  orderCount: number
  averageOrderValue: number
  lowStockCount: number
  /** Items with less than nothing in stock, closed ones too. Absent from an older API. */
  negativeStockCount?: number
  salesByDay: DailySales[]
  topItems: TopItem[]
}

export const DASHBOARD_KEY = ['dashboard'] as const

/** Both days included, as `YYYY-MM-DD`. */
export function useDashboardSummary({ from, to }: { from: string; to: string }) {
  return useQuery({
    // The dates and not "7 days": a page left open over midnight then asks for the new day.
    queryKey: [...DASHBOARD_KEY, 'summary', from, to],
    queryFn: () =>
      api.get<DashboardSummary>('/dashboard/summary', { params: { from, to } }).then((r) => r.data),
    placeholderData: keepPreviousData,
  })
}
