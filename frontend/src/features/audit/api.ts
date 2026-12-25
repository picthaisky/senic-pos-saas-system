import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

// Shapes from docs/API_REFERENCE.md (audit trail).

export const AUDIT_ENTITY_TYPES = [
  'InventoryItem',
  'Customer',
  'Order',
  'User',
  'ShopSettings',
  // Done by the service provider (the tenants platform): the shop's registered profile, its
  // plan, links for an owner to set a new password, and its staff looking at the shop.
  'Tenant',
  'TenantEntitlement',
  'OwnerRecovery',
  'SupportSession',
  // A refused offline bill that a manager threw away. It never was a bill of the shop.
  'OfflineSale',
] as const
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number]

/** The lines of a discarded offline bill come as a list. */
export type AuditValue =
  string | number | boolean | null | { name: string; quantity: number; unitPrice: number }[]

export interface AuditEntry {
  id: string
  createdAt: string
  /** Empty (all zeros) when the change came from the service provider. */
  userId: string
  /** Null when the account no longer exists, or when byPlatform is true. */
  userName: string | null
  /** The change came from the service provider, not from a user of the shop. */
  byPlatform: boolean
  action: 'Created' | 'Updated' | 'Deleted'
  entityType: AuditEntityType
  entityId: string
  /** Item name, bill number, customer name or user email, as it was at the time. */
  entityLabel: string
  changes: Record<string, { old: AuditValue; new: AuditValue }>
}

export interface AuditPage {
  items: AuditEntry[]
  total: number
  /** One-based. */
  page: number
  pageSize: number
}

export interface AuditQuery {
  entityType?: AuditEntityType
  page: number
  pageSize: number
}

export function useAuditLog(query: AuditQuery) {
  return useQuery({
    queryKey: ['audit', query],
    queryFn: () => api.get<AuditPage>('/audit-logs', { params: query }).then((r) => r.data),
    // Keep the current rows on screen while the next page loads.
    placeholderData: keepPreviousData,
  })
}
