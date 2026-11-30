import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router'
import { LOGIN_PATH } from '@/app/navigation'
import { Button, Input, PageSpinner } from '@/components/ui'
import { errorMessage, getProblem, getStatus } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'
import { authApi, type RecoveryAccount, type RecoveryCompleted } from '../api'
import { rememberShop } from '../shop-code'
import { signOut } from '../sign-out'

// Same limits as the API (PasswordRules in the backend).
const MIN_LENGTH = 8
const MAX_LENGTH = 128

function tokenIn(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, '')).get('token') || null
}

/**
 * Where a recovery link leads: the owner sets a new password. Open to everyone, signed in or
 * not. The token comes in the fragment, which browsers never send to a server. It is taken out
 * of the address bar (and the history) at once and is then held by this page only.
 */
export function RecoveryPage() {
  const { t } = useTranslation()
  const { hash, pathname } = useLocation()
  const navigate = useNavigate()
  const [token, setToken] = useState(() => tokenIn(hash))

  // A second link opened in the same tab, which changes nothing but the fragment.
  const fresh = tokenIn(hash)
  if (fresh && fresh !== token) setToken(fresh)

  useEffect(() => {
    if (hash) void navigate(pathname, { replace: true })
  }, [hash, pathname, navigate])

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-8 shadow-sm">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <img src="/logo.svg" alt="" className="size-14" />
          <h1 className="text-2xl font-semibold">{t('recovery.title')}</h1>
        </div>
        {token ? <Recovery key={token} token={token} /> : <LinkUnusable reason="missing" />}
      </div>
    </main>
  )
}

function Message({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
      {children}
    </p>
  )
}

/**
 * "missing": the page holds no token, as after a reload, and the link itself may still work.
 * "refused": the server would not take the link.
 */
function LinkUnusable({ reason }: { reason: 'missing' | 'refused' }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-4">
      <Message>
        {reason === 'missing' ? t('recovery.linkMissing') : t('errors.recovery_link_invalid')}
      </Message>
      <Link to={LOGIN_PATH} className="text-center text-sm text-primary hover:underline">
        {t('recovery.toSignIn')}
      </Link>
    </div>
  )
}

/** The server says the same for every link that cannot be used, so the page does too. */
const isInvalid = (error: unknown) => getProblem(error)?.code === 'recovery_link_invalid'

function Failure({ error }: { error: unknown }) {
  const { t } = useTranslation()
  return (
    <Message>
      {getStatus(error) === 429
        ? t('auth.tooManyAttempts')
        : errorMessage(error, t('common.error'))}
    </Message>
  )
}

function Recovery({ token }: { token: string }) {
  const { t } = useTranslation()
  const [account, setAccount] = useState<RecoveryAccount | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [checkError, setCheckError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(1)
  const [completed, setCompleted] = useState<RecoveryCompleted | null>(null)

  useEffect(() => {
    let current = true
    authApi.checkRecovery(token).then(
      (found) => {
        if (current) setAccount(found)
      },
      (error: unknown) => {
        if (!current) return
        // Also a token too long to be one, which the server refuses as a malformed request.
        if (getStatus(error) === 400) setInvalid(true)
        else setCheckError(error)
      },
    )
    return () => {
      current = false
    }
  }, [token, attempt])

  if (completed) return <Completed completed={completed} />
  if (invalid) return <LinkUnusable reason="refused" />
  if (checkError) {
    return (
      <div className="flex flex-col gap-4">
        <Failure error={checkError} />
        <Button
          variant="secondary"
          onClick={() => {
            setCheckError(null)
            setAttempt(attempt + 1)
          }}
        >
          {t('common.retry')}
        </Button>
      </div>
    )
  }
  if (!account) return <PageSpinner />
  return (
    <PasswordForm
      account={account}
      onSubmit={async (newPassword) => {
        try {
          setCompleted(await authApi.completeRecovery({ token, newPassword }))
        } catch (error) {
          if (!isInvalid(error)) throw error
          setInvalid(true)
        }
      }}
    />
  )
}

function PasswordForm({
  account,
  onSubmit,
}: {
  account: RecoveryAccount
  onSubmit: (newPassword: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const passwordError =
    password.length < MIN_LENGTH
      ? t('validation.passwordMin')
      : password.length > MAX_LENGTH
        ? t('validation.passwordMax')
        : undefined
  const confirmationError = password !== confirmation ? t('validation.passwordMismatch') : undefined

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setSubmitted(true)
    if (passwordError || confirmationError) return
    setSaving(true)
    setError(null)
    try {
      await onSubmit(password)
    } catch (err) {
      setError(err)
    }
    setSaving(false)
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="flex flex-col gap-4"
      aria-label={t('recovery.title')}
    >
      <p className="text-sm text-muted">
        {t('recovery.intro', { name: account.name, shop: account.shopName })}
      </p>
      {error !== null && <Failure error={error} />}
      {/* Read-only, and there so that password managers save the password under this email. */}
      <Input
        label={t('auth.email')}
        type="email"
        value={account.email}
        autoComplete="username"
        readOnly
      />
      <Input
        label={t('account.newPassword')}
        type="password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        autoComplete="new-password"
        hint={t('recovery.passwordHint')}
        error={submitted ? passwordError : undefined}
      />
      <Input
        label={t('account.confirmPassword')}
        type="password"
        value={confirmation}
        onChange={(event) => setConfirmation(event.target.value)}
        autoComplete="new-password"
        error={submitted ? confirmationError : undefined}
      />
      <Button type="submit" loading={saving} className="mt-2 w-full">
        {t('recovery.submit')}
      </Button>
    </form>
  )
}

function Completed({ completed }: { completed: RecoveryCompleted }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [leaving, setLeaving] = useState(false)

  async function handleSignIn() {
    setLeaving(true)
    // Whoever is signed in on this device is signed out only now that the owner asks to sign in.
    if (useAuthStore.getState().status === 'authenticated') await signOut()
    rememberShop(completed.shopCode)
    void navigate(LOGIN_PATH, { replace: true, state: { email: completed.email } })
  }

  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="text-sm">
        {t('recovery.done')}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted">{t('auth.shopCode')}</dt>
        <dd className="font-mono break-all select-all">{completed.shopCode}</dd>
        <dt className="text-muted">{t('auth.email')}</dt>
        <dd className="break-all">{completed.email}</dd>
      </dl>
      <Button loading={leaving} onClick={() => void handleSignIn()} className="w-full">
        {t('recovery.toSignIn')}
      </Button>
    </div>
  )
}
