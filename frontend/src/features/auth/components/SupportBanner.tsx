import { Eye } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDateTime } from '@/lib/format'
import { useAuthStore } from '@/stores/auth'

/**
 * Shown on every page of a support session: whose it is, that it cannot change anything, and
 * when it ends. At that moment the session is dropped here too, which leads to the sign-in page.
 */
export function SupportBanner() {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.user)
  const expiresAt = useAuthStore((state) => state.accessTokenExpiresAt)
  const support = user?.isSupport === true

  useEffect(() => {
    if (!support || expiresAt === null) return
    const timer = setTimeout(
      () => useAuthStore.getState().clearSession(),
      Math.max(0, expiresAt - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [support, expiresAt])

  if (!support) return null
  return (
    <p role="status" className="flex items-start gap-2 bg-warning-soft px-4 py-2 text-sm sm:px-6">
      <Eye className="mt-0.5 size-4.5 shrink-0 text-warning" aria-hidden="true" />
      <span>
        {t('support.banner', { email: user.email })}
        {expiresAt !== null &&
          ` ${t('support.endsAt', { time: formatDateTime(new Date(expiresAt).toISOString()) })}`}
      </span>
    </p>
  )
}
