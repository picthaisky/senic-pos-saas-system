import { CircleCheck } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { LOGIN_PATH } from '@/app/navigation'
import { Button, Input, PageSpinner } from '@/components/ui'
import { errorMessage, getProblem, getStatus } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'
import { authApi, type RecoveryAccount, type RecoveryCompleted } from '../api'
import { AuthLayout } from '../components/AuthLayout'
import { Notice } from '../components/Notice'
import { ToSignIn } from '../components/ToSignIn'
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
    <AuthLayout title={t('recovery.title')}>
      {token ? <Recovery key={token} token={token} /> : <LinkUnusable reason="missing" />}
    </AuthLayout>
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
      <Notice tone="danger">
        {reason === 'missing' ? t('recovery.linkMissing') : t('errors.recovery_link_invalid')}
      </Notice>
      <ToSignIn />
    </div>
  )
}

/** The server says the same for every link that cannot be used, so the page does too. */
const isInvalid = (error: unknown) => getProblem(error)?.code === 'recovery_link_invalid'

function Failure({ error }: { error: unknown }) {
  const { t } = useTranslation()
  return (
    <Notice tone="danger">
      {getStatus(error) === 429
        ? t('auth.tooManyAttempts')
        : errorMessage(error, t('common.error'))}
    </Notice>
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
      className="flex flex-col gap-5"
      aria-label={t('recovery.title')}
    >
      <p className="text-muted">
        {t('recovery.intro', { name: account.name, shop: account.shopName })}
      </p>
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
      {error !== null && <Failure error={error} />}
      <Button type="submit" size="lg" loading={saving} className="mt-1 w-full">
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
      <p
        role="status"
        className="flex items-start gap-2.5 rounded-lg bg-success-soft px-3 py-2.5 text-sm text-success"
      >
        <CircleCheck className="mt-0.5 size-4.5 shrink-0" aria-hidden="true" />
        <span>{t('recovery.done')}</span>
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg border border-border bg-surface-muted p-3.5">
        <dt className="text-muted">{t('auth.shopCode')}</dt>
        <dd className="font-mono break-all select-all">{completed.shopCode}</dd>
        <dt className="text-muted">{t('auth.email')}</dt>
        <dd className="break-all">{completed.email}</dd>
      </dl>
      <Button size="lg" loading={leaving} onClick={() => void handleSignIn()} className="w-full">
        {t('recovery.toSignIn')}
      </Button>
    </div>
  )
}
