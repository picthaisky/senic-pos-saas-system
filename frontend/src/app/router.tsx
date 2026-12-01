import type { ComponentType } from 'react'
import { Navigate, type RouteObject } from 'react-router'
import { AppLayout } from '@/components/layout/AppLayout'
import { RouteError } from '@/components/layout/RouteError'
import { PageSpinner } from '@/components/ui'
import { RequireAuth, RequireRole, StartRedirect } from '@/features/auth/components/guards'
import { LoginPage } from '@/features/auth/pages/LoginPage'
import { HOME_PATH, LOGIN_PATH, NAV_ITEMS, RECOVERY_PATH, SUPPORT_PATH } from './navigation'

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
    import('@/features/inventory/pages/InventoryPage').then((m) => ({
      Component: m.InventoryPage,
    })),
  '/customers': () =>
    import('@/features/customers/pages/CustomersPage').then((m) => ({
      Component: m.CustomersPage,
    })),
  '/users': () =>
    import('@/features/users/pages/UsersPage').then((m) => ({ Component: m.UsersPage })),
  '/audit': () =>
    import('@/features/audit/pages/AuditPage').then((m) => ({ Component: m.AuditPage })),
  '/settings': () =>
    import('@/features/shop/pages/ShopSettingsPage').then((m) => ({
      Component: m.ShopSettingsPage,
    })),
  '/subscription': () =>
    import('@/features/subscription/pages/SubscriptionPage').then((m) => ({
      Component: m.SubscriptionPage,
    })),
}

// Exported as plain route objects so tests can mount them in a memory router.
export const routes: RouteObject[] = [
  {
    // Shown while the first page chunk downloads.
    // For a failure outside the signed-in layout (the sign-in page, the layout itself).
    errorElement: (
      <div className="flex min-h-screen">
        <RouteError />
      </div>
    ),
    hydrateFallbackElement: (
      <div className="flex min-h-screen">
        <PageSpinner />
      </div>
    ),
    children: [
      { path: LOGIN_PATH, element: <LoginPage /> },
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
                    children: [{ path: item.path, lazy: pages[item.path] }],
                  })),
                ],
              },
            ],
          },
        ],
      },
      { path: '*', element: <Navigate to={HOME_PATH} replace /> },
    ],
  },
]
