// Small pictures for EmptyState (`illustration={<NoSalesIllustration />}`) and full-page notices.
// Each is a module of its own, so a page downloads only the ones it shows. The large scene of the
// sign-in page is not listed here: it is loaded on demand (features/auth/components/AuthLayout).
// Parts of the app's first file take their picture from ./lazy instead.
export { LockedIllustration } from './Locked'
export { NoCustomersIllustration } from './NoCustomers'
export { NoProductsIllustration } from './NoProducts'
export { NoSalesIllustration } from './NoSales'
export { NotFoundIllustration } from './NotFound'
export type { IllustrationProps } from './Picture'
