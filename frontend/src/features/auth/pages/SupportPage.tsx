import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router'
import { HOME_PATH, LOGIN_PATH } from '@/app/navigation'
import { PageSpinner } from '@/components/ui'
import { errorMessage, getStatus } from '@/lib/api'
import { queryClient } from '@/lib/query-client'
import { type AuthSession, useAuthStore } from '@/stores/auth'
import { authApi } from '../api'

function tokenIn(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, '')).get('token') || null
}

// A link starts one session, once. React may mount the page twice for one visit (StrictMode),
// so both mounts share the one request.
const started = new Map<string, Promise<AuthSession>>()

function start(token: string): Promise<AuthSession> {
  let request = started.get(token)
  if (!request) {
    request = authApi.startSupportSession(token)
    started.set(token, request)
  }
  return request
}

/**
 * Where a support link from the service provider leads: it starts a session that looks at the
 * shop and cannot change it. The token comes in the fragment, which browsers never send to a
 * server. It is taken out of the address bar (and the history) at once.
 */
export function SupportPage() {
  const { t } = useTranslation()
  const { hash, pathname } = useLocation()
  const navigate = useNavigate()
  const [token] = useState(() => tokenIn(hash))
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    if (hash) void navigate(pathname, { replace: true })
  }, [hash, pathname, navigate])

  useEffect(() => {
    if (!token) return
    let current = true
    start(token).then(
      (session) => {
        if (!current) return
        // Whatever was on screen before belongs to someone else's session.
        queryClient.clear()
        useAuthStore.getState().setSession(session)
        void navigate(HOME_PATH, { replace: true })
      },
      (failure: unknown) => {
        if (current) setError(failure)
      },
    )
    return () => {
      current = false
    }
  }, [token, navigate])

  const message = !token
    ? t('support.linkMissing')
    : error === null
      ? null
      : getStatus(error) === 429
        ? t('auth.tooManyAttempts')
        : getStatus(error) === 400
          ? t('errors.support_link_invalid')
          : errorMessage(error, t('common.error'))

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-8 shadow-sm">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <img src="/logo.svg" alt="" className="size-14" />
          <h1 className="text-2xl font-semibold">{t('support.title')}</h1>
        </div>
        {message === null ? (
          <PageSpinner />
        ) : (
          <div className="flex flex-col gap-4">
            <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
              {message}
            </p>
            <Link to={LOGIN_PATH} className="text-center text-sm text-primary hover:underline">
              {t('recovery.toSignIn')}
            </Link>
          </div>
        )}
      </div>
    </main>
  )
}
