import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Outlet, useLocation } from 'react-router'
import { useAuthStore } from '@/stores/auth'
import {
  HOME_PATH,
  LOGIN_PATH,
  mayOpen,
  NAV_ITEMS,
  RECOVERY_PATH,
  SUPPORT_PATH,
} from './navigation'

const OTHER_TITLES = {
  [LOGIN_PATH]: 'auth.title',
  [RECOVERY_PATH]: 'recovery.title',
  [SUPPORT_PATH]: 'support.title',
} as const

/** Around every route: names the page in the browser tab, "Reports · Senic POS". */
export function TitledPages() {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.user)
  // "/orders/" is the same page as "/orders".
  const path = useLocation().pathname.replace(/(.)\/+$/, '$1')

  const item = NAV_ITEMS.find((candidate) => candidate.path === path)
  const other = OTHER_TITLES[path as keyof typeof OTHER_TITLES]
  const page = item
    ? // Without a user the session is still being checked, or the sign-in page is next.
      user && !mayOpen(user, item)
      ? t('forbidden.title')
      : t(item.labelKey)
    : other
      ? t(other)
      : path === HOME_PATH
        ? null
        : t('notFound.title')
  const title = page ? `${page} · ${t('app.name')}` : t('app.name')

  useEffect(() => {
    document.title = title
  }, [title])

  return <Outlet />
}
