import { useQuery } from '@tanstack/react-query'
import { api, getStatus } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'

// docs/API_REFERENCE.md §7. The plan is set on the tenants platform and is read-only here.

export type SubscriptionStatus =
  'Trial' | 'Active' | 'PastDue' | 'Suspended' | 'Cancelled' | 'Expired'

/** The limits this product knows (backend PlatformCatalog). */
export const LIMIT_KEYS = ['max_users', 'max_products'] as const
export type LimitKey = (typeof LIMIT_KEYS)[number]

/** The features a plan may switch on (backend PlatformCatalog). */
export const FEATURE_KEYS = [
  'reports_export',
  'item_import',
  'audit_log',
  'push_notifications',
] as const
export type FeatureKey = (typeof FEATURE_KEYS)[number]

export interface Subscription {
  planCode: string
  planName: string
  status: SubscriptionStatus
  /** End of the paid or trial period; null when the plan has no end. */
  validUntil: string | null
  /** When the shop stops working even though its status allows work; null when no time is set. */
  blockAfter: string | null
  /** Whole days left, counted by the server; negative once it has passed; null with no end. */
  daysUntilExpiry: number | null
  /** Every limit key → the plan's maximum; -1 means unlimited. */
  limits: Record<string, number>
  /** The features the plan switches on. */
  features: string[]
  /** What the shop uses now, keyed like `limits`. */
  usage: Record<string, number>
  /** False while this installation does not enforce plans yet: nothing is blocked. */
  enforced: boolean
  /**
   * Whether the shop may be used now, decided by the server with its own clock. Always true
   * while plans are not enforced.
   */
  mayWork: boolean
}

const MINUTE = 60_000

/**
 * How long to wait before asking again whether the shop may still work, or false when no time
 * is set for it to stop. Once the time is near, every minute until the server says it has
 * come: this device's clock may be fast or slow.
 */
export function nextCheck(plan: Subscription | null | undefined, now: number): number | false {
  if (!plan?.enforced || !plan.mayWork || !plan.blockAfter) return false
  const wait = Date.parse(plan.blockAfter) - now - 5 * MINUTE
  // At most a day at a time: browsers' timers cannot wait longer than about 24 days.
  return Math.min(Math.max(wait, MINUTE), 24 * 60 * MINUTE)
}

/**
 * `null` when the shop has no plan on record (the API answers 404). With `watch`, it is asked
 * for again around the time the shop stops working, for a page that says whether it has.
 */
export function useSubscription({ watch = false } = {}) {
  const signedIn = useAuthStore((state) => state.status === 'authenticated')
  return useQuery({
    queryKey: ['subscription', 'current'],
    enabled: signedIn,
    // Changes only when the platform changes the plan; no need to ask on every page.
    staleTime: 5 * MINUTE,
    refetchInterval: (query) => watch && nextCheck(query.state.data, Date.now()),
    queryFn: () =>
      api
        .get<Subscription>('/subscriptions/current')
        .then((r) => r.data)
        .catch((error: unknown) => {
          if (getStatus(error) === 404) return null
          throw error
        }),
  })
}

/**
 * Whether the shop's plan includes a feature, for hiding what the server would refuse. True
 * unless the plan is known, enforced and leaves the feature out: while it is loading, missing
 * or not enforced the server allows everything, and so does the app.
 */
export function useFeature(feature: FeatureKey): boolean {
  return featureOn(useSubscription().data, feature)
}

export function featureOn(plan: Subscription | null | undefined, feature: FeatureKey): boolean {
  return !plan || !plan.enforced || plan.features.includes(feature)
}
