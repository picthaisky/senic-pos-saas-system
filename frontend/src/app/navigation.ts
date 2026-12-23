import {
  History,
  LayoutDashboard,
  type LucideIcon,
  BadgeCheck,
  Package,
  Receipt,
  ChartColumn,
  Settings,
  ShoppingCart,
  UserCog,
  Users,
} from 'lucide-react'
import type { FeatureKey } from '@/features/subscription/api'
import { hasAnyRole, type Role, type User } from '@/stores/auth'

export interface NavItem {
  path: string
  labelKey:
    | 'nav.dashboard'
    | 'nav.pos'
    | 'nav.orders'
    | 'nav.reports'
    | 'nav.inventory'
    | 'nav.customers'
    | 'nav.users'
    | 'nav.audit'
    | 'nav.subscription'
    | 'nav.settings'
  icon: LucideIcon
  /** Roles allowed to open the page; omitted means every signed-in user. */
  roles?: readonly Role[]
  /**
   * The feature of the shop's plan the page belongs to. Without it the page stays in the menu with
   * a lock, and says why when it is opened: a page that only disappears leaves people guessing.
   */
  feature?: FeatureKey
  /** A page that only does things (selling): not offered to a support session, which can only look. */
  notForSupport?: boolean
}

/** Whether the user may open the page, by role and by the kind of session. */
export function mayOpen(
  user: User | null,
  item: Pick<NavItem, 'roles' | 'notForSupport'>,
): boolean {
  return hasAnyRole(user, item.roles) && !(item.notForSupport && user?.isSupport)
}

/**
 * Single source for the sidebar menu and the route guards in router.tsx. The roles mirror what
 * the API allows (docs/API_REFERENCE.md): a page is only offered to roles whose requests the
 * API will accept.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  {
    path: '/dashboard',
    labelKey: 'nav.dashboard',
    icon: LayoutDashboard,
    roles: ['Admin', 'Owner', 'Viewer'],
  },
  {
    path: '/pos',
    labelKey: 'nav.pos',
    icon: ShoppingCart,
    roles: ['Admin', 'Owner', 'Cashier'],
    notForSupport: true,
  },
  { path: '/orders', labelKey: 'nav.orders', icon: Receipt, roles: ['Admin', 'Owner', 'Viewer'] },
  {
    path: '/reports',
    labelKey: 'nav.reports',
    icon: ChartColumn,
    roles: ['Admin', 'Owner', 'Viewer'],
  },
  { path: '/inventory', labelKey: 'nav.inventory', icon: Package, roles: ['Admin', 'Owner'] },
  { path: '/customers', labelKey: 'nav.customers', icon: Users, roles: ['Admin', 'Owner'] },
  { path: '/users', labelKey: 'nav.users', icon: UserCog, roles: ['Admin', 'Owner'] },
  {
    path: '/audit',
    labelKey: 'nav.audit',
    icon: History,
    roles: ['Admin', 'Owner'],
    feature: 'audit_log',
  },
  {
    path: '/settings',
    labelKey: 'nav.settings',
    icon: Settings,
    roles: ['Admin', 'Owner'],
  },
  {
    path: '/subscription',
    labelKey: 'nav.subscription',
    icon: BadgeCheck,
    roles: ['Admin', 'Owner'],
  },
]

/** The app root. It redirects each user to their own start page (see `startPathFor`). */
export const HOME_PATH = '/'
export const LOGIN_PATH = '/auth/login'
/** Where recovery links lead. The API builds them (OwnerRecoverySettings.PagePath): keep both the same. */
export const RECOVERY_PATH = '/auth/recovery'
/** Where support links lead. The API builds them (SupportAccessSettings.PagePath): keep both the same. */
export const SUPPORT_PATH = '/auth/support'

/** The first page in the menu that the user may open: Dashboard for most, POS for a cashier. */
export function startPathFor(user: User | null): string {
  return NAV_ITEMS.find((item) => mayOpen(user, item))?.path ?? LOGIN_PATH
}
