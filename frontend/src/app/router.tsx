import type { ComponentType } from 'react'
import type { RouteObject } from 'react-router'
import { AppLayout } from '@/components/layout/AppLayout'
import { NotFound } from '@/components/layout/NotFound'
import { RequireFeature } from '@/components/layout/NotInPlan'
import { RouteError } from '@/components/layout/RouteError'
import { PageSpinner } from '@/components/ui'
import { RequireAuth, RequireRole, StartRedirect } from '@/features/auth/components/guards'
import { loadOfficeTexts } from '@/i18n'
import { LOGIN_PATH, NAV_ITEMS, type NavItem, RECOVERY_PATH, SUPPORT_PATH } from './navigation'
import { TitledPages } from './page-title'

/** A page whose Thai texts are not in the first file of the app. */
async function office<T>(page: Promise<T>): Promise<T> {
  const [loaded] = await Promise.all([page, loadOfficeTexts()])
  return loaded
}

// Each page is its own chunk, downloaded the first time the route is opened.
const pages: Record<string, () => Promise<{ Component: ComponentType }>> = {
  '/dashboard': () =>
    import('@/features/dashboard/pages/DashboardPage').then((m) => ({
      Component: m.DashboardPage,
    })),
  '/pos': () => import('@/features/pos/pages/PosPage').then((m) => ({ Component: m.PosPage })),
  '/orders': () =>
    import('@/features/orders/pages/OrdersPage').then((m) => ({ Component: m.OrdersPage })),
  '/reports': () =>
    import('@/features/reports/pages/ReportsPage').then((m) => ({ Component: m.ReportsPage })),
  '/inventory': () =>
    office(import('@/features/inventory/pages/InventoryPage')).then((m) => ({
      Component: m.InventoryPage,
    })),
  '/customers': () =>
    import('@/features/customers/pages/CustomersPage').then((m) => ({
      Component: m.CustomersPage,
    })),
  '/users': () =>
    office(import('@/features/users/pages/UsersPage')).then((m) => ({ Component: m.UsersPage })),
  '/audit': () =>
    office(import('@/features/audit/pages/AuditPage')).then((m) => ({ Component: m.AuditPage })),
  '/settings': () =>
    office(import('@/features/shop/pages/ShopSettingsPage')).then((m) => ({
      Component: m.ShopSettingsPage,
    })),
  '/subscription': () =>
    import('@/features/subscription/pages/SubscriptionPage').then((m) => ({
      Component: m.SubscriptionPage,
    })),
}

/** The page itself, or a word about the plan where the shop's plan leaves its feature out. */
function pageOf({ path, feature, labelKey }: NavItem): RouteObject {
  const page: RouteObject = { path, lazy: pages[path] }
  return feature
    ? { element: <RequireFeature feature={feature} labelKey={labelKey} />, children: [page] }
    : page
}

// Exported as plain route objects so tests can mount them in a memory router.
export const routes: RouteObject[] = [
  {
    element: <TitledPages />,
    // For a failure outside the signed-in layout (the sign-in page, the layout itself).
    errorElement: (
      <div className="flex min-h-dvh">
        <RouteError />
      </div>
    ),
    // Shown while the first page chunk downloads.
    hydrateFallbackElement: (
      <div className="flex min-h-dvh">
        <PageSpinner />
      </div>
    ),
    children: [
      {
        path: LOGIN_PATH,
        lazy: () =>
          import('@/features/auth/pages/LoginPage').then((m) => ({ Component: m.LoginPage })),
      },
      {
        path: RECOVERY_PATH,
        lazy: () =>
          import('@/features/auth/pages/RecoveryPage').then((m) => ({ Component: m.RecoveryPage })),
      },
      {
        path: SUPPORT_PATH,
        lazy: () =>
          import('@/features/auth/pages/SupportPage').then((m) => ({ Component: m.SupportPage })),
      },
      {
        element: <RequireAuth />,
        children: [
          {
            element: <AppLayout />,
            children: [
              // A page that fails keeps the menu around it, so the user can go elsewhere.
              {
                errorElement: <RouteError />,
                children: [
                  { index: true, element: <StartRedirect /> },
                  ...NAV_ITEMS.map((item) => ({
                    element: <RequireRole roles={item.roles} notForSupport={item.notForSupport} />,
                    children: [pageOf(item)],
                  })),
                  { path: '*', element: <NotFound /> },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
]
