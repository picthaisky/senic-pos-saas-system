import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import * as illustrations from '@/components/illustrations'
import ShopScene from '@/components/illustrations/ShopScene'
import i18n from '@/i18n'
import { api, refreshSession } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { renderApp, signIn } from '@/test/render-app'
import { authApi } from './api'
import { ChangePasswordModal } from './components/ChangePasswordModal'
import { useSessionEnd } from './session-end'
import { signOut } from './sign-out'

const t = i18n.t.bind(i18n)

async function openSignIn() {
  renderApp('/auth/login', null)
  await screen.findByRole('form', { name: t('auth.title') })
}

function refusal(status: number, data: object = {}) {
  return new AxiosError('refused', AxiosError.ERR_BAD_REQUEST, undefined, null, {
    status,
    data,
  } as AxiosResponse)
}

/** Lets the server refuse the next refresh, as `api` sees it. */
async function refuseRefresh(status: number, data: object = {}) {
  const adapter = api.defaults.adapter
  api.defaults.adapter = (config: InternalAxiosRequestConfig) =>
    Promise.reject(
      new AxiosError('refused', AxiosError.ERR_BAD_REQUEST, config, null, {
        status,
        data,
      } as AxiosResponse),
    )
  try {
    await act(() => refreshSession().catch(() => {}))
  } finally {
    api.defaults.adapter = adapter
  }
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

function submit(password = 'secret-123') {
  type(t('auth.shopCode'), 'K7RM-4WXC')
  type(t('auth.email'), 'owner@shop.test')
  type(t('auth.password'), password)
  fireEvent.click(screen.getByRole('button', { name: t('auth.submit') }))
}

beforeEach(() => {
  signIn(null)
  localStorage.clear()
  useAuthStore.setState({ afterSupport: false })
  useSessionEnd.setState({ reason: null })
})
afterEach(async () => {
  vi.restoreAllMocks()
  act(() => useNetworkStore.setState({ online: true }))
  await i18n.changeLanguage('th')
})

describe('why someone is on the sign-in page', () => {
  it('says that the session ended when the server refuses to renew it', async () => {
    renderApp('/customers')
    await screen.findByRole('heading', { name: t('nav.customers') })

    await refuseRefresh(401)

    expect(await screen.findByText(t('auth.sessionEnded'))).toBeInTheDocument()
  })

  it('says that the plan does not allow it when that is why', async () => {
    renderApp('/customers')
    await screen.findByRole('heading', { name: t('nav.customers') })

    await refuseRefresh(403, { code: 'subscription_inactive' })

    expect(await screen.findByText(t('errors.subscription_inactive'))).toBeInTheDocument()
    expect(screen.queryByText(t('auth.sessionEnded'))).not.toBeInTheDocument()
  })

  it('says that the support view is over', async () => {
    const user = { id: '', email: 'nok@provider.test', name: 'Nok', tenantId: 't1' } as const
    useAuthStore.getState().setSession({
      accessToken: 'token',
      expiresAt: '',
      user: { ...user, role: 'Owner', isSupport: true },
    })
    useAuthStore.getState().clearSession()

    expect(useSessionEnd.getState().reason).toBe('support')
  })

  it('says nothing after signing out by hand, and nothing on a device nobody used', async () => {
    signIn('Owner')
    await signOut()
    expect(useSessionEnd.getState().reason).toBeNull()

    signIn('loading')
    useAuthStore.getState().clearSession()
    expect(useSessionEnd.getState().reason).toBeNull()
  })
})

describe('sign-in page', () => {
  it('leaves the focus alone on a device that does not know its shop', async () => {
    await openSignIn()
    expect(document.body).toHaveFocus()
  })

  it('starts on the email when the device knows its shop', async () => {
    localStorage.setItem('senic.tenantId', 'K7RM-4WXC')
    await openSignIn()
    expect(screen.getByLabelText(t('auth.email'))).toHaveFocus()
  })

  it('never says which field was wrong, keeps shop and email, and selects the password', async () => {
    vi.spyOn(authApi, 'login').mockRejectedValueOnce(refusal(401, { code: 'sign_in_failed' }))
    await openSignIn()
    submit()

    expect(await screen.findByRole('alert')).toHaveTextContent(t('auth.invalidCredentials'))
    expect(screen.getByLabelText(t('auth.shopCode'))).toHaveValue('K7RM-4WXC')
    expect(screen.getByLabelText(t('auth.email'))).toHaveValue('owner@shop.test')
    expect(screen.getByLabelText(t('auth.password'))).toHaveFocus()
    for (const field of screen.getAllByRole('textbox')) expect(field).not.toBeInvalid()
  })

  it.each([
    [refusal(429, { code: 'too_many_sign_in_attempts' }), 'errors.too_many_sign_in_attempts'],
    [refusal(429), 'auth.tooManyAttempts'],
    [refusal(403, { code: 'subscription_inactive' }), 'errors.subscription_inactive'],
    [refusal(500), 'common.error'],
    [new AxiosError('Network Error', AxiosError.ERR_NETWORK), 'auth.noConnection'],
  ] as const)('says why it did not work: %#', async (error, key) => {
    vi.spyOn(authApi, 'login').mockRejectedValueOnce(error)
    await openSignIn()
    submit()

    expect(await screen.findByRole('alert')).toHaveTextContent(t(key))
  })

  it('says before anything is typed that there is no internet', async () => {
    useNetworkStore.setState({ online: false })
    await openSignIn()
    expect(screen.getByText(t('auth.noConnection'))).toBeInTheDocument()
  })

  it('does not complain about a password that is still being typed', async () => {
    await openSignIn()
    type(t('auth.password'), 'abc')
    expect(screen.queryByText(t('auth.passwordTooShort'))).not.toBeInTheDocument()

    fireEvent.blur(screen.getByLabelText(t('auth.password')))
    expect(await screen.findByText(t('auth.passwordTooShort'))).toBeInTheDocument()
  })

  it('changes the language, and marks the one in use', async () => {
    await openSignIn()
    const languages = within(screen.getByRole('group', { name: 'ภาษา' }))
    expect(languages.getByRole('button', { name: 'ภาษาไทย' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    fireEvent.click(languages.getByRole('button', { name: 'English' }))

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    )
  })
})

describe('changing the password', () => {
  it('says in the dialog itself what went wrong, and keeps what was typed', async () => {
    vi.spyOn(authApi, 'changePassword').mockRejectedValueOnce(refusal(429))
    const onClose = vi.fn()
    render(<ChangePasswordModal onClose={onClose} />)
    type(t('account.currentPassword'), 'old-password')
    type(t('account.newPassword'), 'new-password-1')
    type(t('account.confirmPassword'), 'new-password-1')
    fireEvent.click(screen.getByRole('button', { name: t('common.save') }))

    const dialog = within(screen.getByRole('dialog'))
    expect(await dialog.findByRole('alert')).toHaveTextContent(t('auth.tooManyAttempts'))
    expect(screen.getByLabelText(t('account.newPassword'))).toHaveValue('new-password-1')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('cannot be closed while the server is working', async () => {
    let finish = () => {}
    vi.spyOn(authApi, 'changePassword').mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve as () => void)),
    )
    const onClose = vi.fn()
    render(<ChangePasswordModal onClose={onClose} />)
    type(t('account.currentPassword'), 'old-password')
    type(t('account.newPassword'), 'new-password-1')
    type(t('account.confirmPassword'), 'new-password-1')
    fireEvent.click(screen.getByRole('button', { name: t('common.save') }))

    await waitFor(() => expect(screen.getByText(t('common.cancel'))).toBeDisabled())
    expect(screen.queryByRole('button', { name: t('common.close') })).not.toBeInTheDocument()

    finish()
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  })
})

describe('illustrations', () => {
  it.each(Object.entries({ ...illustrations, ShopScene }))(
    '%s is drawn, without broken numbers, and hidden from screen readers',
    (_name, Illustration) => {
      const { container } = render(<Illustration />)
      const svg = container.querySelector('svg')
      expect(svg).toHaveAttribute('aria-hidden', 'true')
      expect(svg?.querySelectorAll('path').length).toBeGreaterThan(5)
      expect(container.innerHTML).not.toMatch(/NaN|undefined|Infinity/)
    },
  )
})
