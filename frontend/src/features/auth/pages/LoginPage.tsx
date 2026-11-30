import { Eye, EyeOff } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation, useSearchParams } from 'react-router'
import { HOME_PATH } from '@/app/navigation'
import { Button, Input } from '@/components/ui'
import { errorMessage, getStatus } from '@/lib/api'
import { env } from '@/lib/env'
import { useAuthStore } from '@/stores/auth'
import { authApi } from '../api'
import { rememberedShop, rememberShop } from '../shop-code'

const MIN_PASSWORD_LENGTH = 6

/** Only same-origin paths are accepted, so a crafted link cannot redirect off-site after login. */
function safeReturnUrl(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : HOME_PATH
}

export function LoginPage() {
  const { t } = useTranslation()
  const [searchParams] = useSearchParams()
  const status = useAuthStore((state) => state.status)
  const setSession = useAuthStore((state) => state.setSession)

  // The shop rarely changes on a given device, so it is remembered between visits: its code,
  // or the tenant id that devices used before shops had codes.
  const [shop, setShop] = useState(rememberedShop)
  // The page that follows a password recovery passes the email on.
  const { state } = useLocation()
  const [email, setEmail] = useState(() => (state as { email?: string } | null)?.email ?? '')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (status === 'authenticated') {
    return <Navigate to={safeReturnUrl(searchParams.get('returnUrl'))} replace />
  }

  const passwordError =
    password.length > 0 && password.length < MIN_PASSWORD_LENGTH
      ? t('auth.passwordTooShort')
      : undefined

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (passwordError) return
    setSubmitting(true)
    setError(null)
    try {
      const session = await authApi.login({
        tenantId: shop.trim(),
        email: email.trim(),
        password,
      })
      rememberShop(shop.trim())
      setSession(session) // re-renders into the <Navigate> above
    } catch (err) {
      // 400 = the shop code or email is malformed; to the user that is the same mistake as a 401.
      const status = getStatus(err)
      // 429 = too many wrong passwords for this account, or too many requests from this network.
      // 403 = the password was right, but the shop's plan does not let it work now: say why.
      setError(
        status === 429
          ? t('auth.tooManyAttempts')
          : status === 401 || status === 400
            ? t('auth.invalidCredentials')
            : errorMessage(err, t('common.error')),
      )
      setSubmitting(false)
    }
  }

  const PasswordIcon = showPassword ? EyeOff : Eye

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-8 shadow-sm">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <img src="/logo.svg" alt="" className="size-14" />
          <h1 className="text-2xl font-semibold">{t('app.name')}</h1>
          <p className="text-sm text-muted">{t('app.tagline')}</p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4" aria-label={t('auth.title')}>
          {error && (
            <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}
          <Input
            label={t('auth.shopCode')}
            name="shopCode"
            value={shop}
            onChange={(event) => setShop(event.target.value)}
            hint={t('auth.shopCodeHint')}
            autoComplete="organization"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            maxLength={100}
            required
          />
          <Input
            label={t('auth.email')}
            name="email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="username"
            required
          />
          <Input
            label={t('auth.password')}
            name="password"
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            error={passwordError}
            required
            trailing={
              <button
                type="button"
                onClick={() => setShowPassword((shown) => !shown)}
                aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                aria-pressed={showPassword}
                className="flex size-10 cursor-pointer items-center justify-center rounded-lg text-muted hover:text-fg"
              >
                <PasswordIcon className="size-5" />
              </button>
            }
          />
          <Button type="submit" loading={submitting} className="mt-2 w-full">
            {t('auth.submit')}
          </Button>
        </form>

        <p className="mt-4 text-center text-sm text-muted">{t('auth.forgotPassword')}</p>

        {env.useMocks && (
          <p className="mt-6 rounded-lg bg-warning/10 px-3 py-2 text-xs text-muted">
            {t('auth.mockHint')}
          </p>
        )}
      </div>
    </main>
  )
}
