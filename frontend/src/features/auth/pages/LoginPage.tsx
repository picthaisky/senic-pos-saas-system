import { CircleQuestionMark, Eye, EyeOff, LockKeyhole, Mail, Store, WifiOff } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation, useSearchParams } from 'react-router'
import { HOME_PATH } from '@/app/navigation'
import { InstallLink } from '@/components/install/InstallLink'
import { Button, Input } from '@/components/ui'
import { errorMessage, getStatus } from '@/lib/api'
import { env } from '@/lib/env'
import { useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { authApi } from '../api'
import { AuthLayout } from '../components/AuthLayout'
import { Notice } from '../components/Notice'
import { type SessionEnd, useSessionEnd } from '../session-end'
import { rememberedShop, rememberShop } from '../shop-code'

const MIN_PASSWORD_LENGTH = 6

/** Why someone is here who did not sign out. */
const REASONS = {
  ended: 'auth.sessionEnded',
  plan: 'errors.subscription_inactive',
  support: 'auth.supportEnded',
} as const satisfies Record<SessionEnd, string>

/** Only same-origin paths are accepted, so a crafted link cannot redirect off-site after login. */
function safeReturnUrl(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : HOME_PATH
}

export function LoginPage() {
  const { t } = useTranslation()
  const [searchParams] = useSearchParams()
  const status = useAuthStore((state) => state.status)
  const setSession = useAuthStore((state) => state.setSession)
  const reason = useSessionEnd((state) => state.reason)
  const online = useNetworkStore((state) => state.online)

  // The shop rarely changes on a given device, so it is remembered between visits: its code,
  // or the tenant id that devices used before shops had codes.
  const [shop, setShop] = useState(rememberedShop)
  // The page that follows a password recovery passes the email on.
  const { state } = useLocation()
  const [email, setEmail] = useState(() => (state as { email?: string } | null)?.email ?? '')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  // Whether the password was left once: nobody is told off for the first letter of it.
  const [passwordLeft, setPasswordLeft] = useState(false)
  // Where typing starts on a device that knows its shop.
  const [firstEmpty] = useState(() => (!shop ? null : email ? 'password' : 'email'))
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
    setPasswordLeft(true)
    if (passwordError) return
    const fields = (event.currentTarget as HTMLFormElement).elements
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
      const refused = status === 401 || status === 400
      // No status = no answer. 429 = too many wrong passwords for this account, or too many
      // requests from this network. 403 = the password was right, but the shop's plan does not
      // let it work now: say why.
      setError(
        refused
          ? t('auth.invalidCredentials')
          : errorMessage(
              err,
              t(
                status === undefined
                  ? 'auth.noConnection'
                  : status === 429
                    ? 'auth.tooManyAttempts'
                    : 'common.error',
              ),
            ),
      )
      setSubmitting(false)
      // Always the password, whichever of the three was wrong: it is the one that cannot be read.
      const field = fields.namedItem('password')
      if (refused && field instanceof HTMLInputElement) {
        field.focus()
        field.select()
      }
    }
  }

  const PasswordIcon = showPassword ? EyeOff : Eye

  return (
    <AuthLayout title={t('auth.title')}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-5" aria-label={t('auth.title')}>
        {!error &&
          (!online ? (
            <Notice tone="warning" icon={WifiOff}>
              {t('auth.noConnection')}
            </Notice>
          ) : (
            reason && (
              <Notice tone={reason === 'plan' ? 'warning' : 'neutral'}>{t(REASONS[reason])}</Notice>
            )
          ))}
        <Input
          label={t('auth.shopCode')}
          name="shopCode"
          leading={<Store className="size-5" />}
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
          leading={<Mail className="size-5" />}
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="username"
          autoFocus={firstEmpty === 'email'}
          required
        />
        <Input
          label={t('auth.password')}
          name="password"
          leading={<LockKeyhole className="size-5" />}
          type={showPassword ? 'text' : 'password'}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          onBlur={() => setPasswordLeft(password.length > 0)}
          autoComplete="current-password"
          autoFocus={firstEmpty === 'password'}
          error={passwordLeft ? passwordError : undefined}
          required
          trailing={
            <button
              type="button"
              onClick={() => setShowPassword((shown) => !shown)}
              aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
              aria-pressed={showPassword}
              className="flex size-11 cursor-pointer items-center justify-center rounded-lg text-muted hover:text-fg"
            >
              <PasswordIcon className="size-5" />
            </button>
          }
        />
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" size="lg" loading={submitting} className="w-full">
          {submitting ? t('auth.submitting') : t('auth.submit')}
        </Button>
      </form>

      <p className="mt-5 flex items-start gap-2.5 rounded-lg border border-border bg-surface-muted p-3.5 text-sm text-muted">
        <CircleQuestionMark className="mt-0.5 size-4.5 shrink-0 text-primary" aria-hidden="true" />
        <span>{t('auth.forgotPassword')}</span>
      </p>
      <InstallLink />

      {env.useMocks && (
        <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs">{t('auth.mockHint')}</p>
      )}
    </AuthLayout>
  )
}
