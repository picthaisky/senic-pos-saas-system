import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AxiosError, type AxiosResponse } from 'axios'
import { StrictMode } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import recoverySettings from '../../../../backend/SenicPosSaaS.API/Auth/OwnerRecoveryOptions.cs?raw'
import { RECOVERY_PATH } from '@/app/navigation'
import { routes } from '@/app/router'
import i18n from '@/i18n'
import { renderApp, signIn } from '@/test/render-app'
import { useAuthStore } from '@/stores/auth'
import { authApi } from './api'

const t = i18n.t.bind(i18n)
const SAVED_SHOP = 'senic.tenantId'

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

function answer(status: number, data: object) {
  const response = { status, data } as AxiosResponse
  return new AxiosError('refused', AxiosError.ERR_BAD_REQUEST, undefined, null, response)
}

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('signing in with a shop code', () => {
  it('asks for the shop code in both languages', () => {
    expect(i18n.getResource('th', 'translation', 'auth.shopCode')).toBe('รหัสร้าน')
    expect(i18n.getResource('en', 'translation', 'auth.shopCode')).toBe('Shop code')
  })

  it('sends what was typed and remembers it once it has worked', async () => {
    const login = vi.spyOn(authApi, 'login')
    renderApp('/auth/login', null)
    await screen.findByRole('form', { name: t('auth.title') })

    type(t('auth.shopCode'), ' k7rm-4wxc ')
    type(t('auth.email'), 'owner@shop.test')
    type(t('auth.password'), 'secret-123')
    click(t('auth.submit'))

    await screen.findByRole('heading', { name: t('nav.dashboard') })
    expect(login).toHaveBeenCalledWith({
      tenantId: 'k7rm-4wxc',
      email: 'owner@shop.test',
      password: 'secret-123',
    })
    expect(localStorage.getItem(SAVED_SHOP)).toBe('k7rm-4wxc')
  })

  it('does not remember a shop that was refused', async () => {
    vi.spyOn(authApi, 'login').mockRejectedValueOnce(answer(401, { code: 'sign_in_failed' }))
    renderApp('/auth/login', null)
    await screen.findByRole('form', { name: t('auth.title') })

    type(t('auth.shopCode'), 'WRONG')
    type(t('auth.email'), 'owner@shop.test')
    type(t('auth.password'), 'secret-123')
    click(t('auth.submit'))

    expect(await screen.findByText(t('auth.invalidCredentials'))).toBeInTheDocument()
    expect(localStorage.getItem(SAVED_SHOP)).toBeNull()
  })

  it('still signs in with the tenant id a device saved before shops had codes', async () => {
    const saved = '3fa85f64-5717-4562-b3fc-2c963f66afa6'
    localStorage.setItem(SAVED_SHOP, saved)
    const login = vi.spyOn(authApi, 'login')
    renderApp('/auth/login', null)
    await screen.findByRole('form', { name: t('auth.title') })

    expect(screen.getByLabelText(t('auth.shopCode'))).toHaveValue(saved)
    type(t('auth.email'), 'owner@shop.test')
    type(t('auth.password'), 'secret-123')
    click(t('auth.submit'))

    await screen.findByRole('heading', { name: t('nav.dashboard') })
    expect(login.mock.calls[0][0].tenantId).toBe(saved)
    expect(localStorage.getItem(SAVED_SHOP)).toBe(saved)
  })
})

describe('password recovery page', () => {
  const link = (token: string) => `${RECOVERY_PATH}#token=${token}`

  it('is where the API says its links lead', () => {
    expect(recoverySettings).toContain(`PagePath = "${RECOVERY_PATH}"`)
  })

  it('sets a new password, then goes to sign-in with the shop and email filled in', async () => {
    const check = vi.spyOn(authApi, 'checkRecovery')
    const complete = vi.spyOn(authApi, 'completeRecovery')
    const router = renderApp(link('abc_-123'), null)

    expect(await screen.findByLabelText(t('auth.email'))).toHaveValue('owner@shop.test')
    expect(screen.getByText(/ร้านสมชาย/)).toBeInTheDocument()
    // The token is gone from the address bar, and going back does not bring it back.
    expect(router.state.location).toMatchObject({ pathname: RECOVERY_PATH, hash: '', search: '' })
    expect(router.state.historyAction).toBe('REPLACE')
    expect(check).toHaveBeenCalledWith('abc_-123')

    type(t('account.newPassword'), 'short')
    type(t('account.confirmPassword'), 'different')
    click(t('recovery.submit'))
    expect(await screen.findByText(t('validation.passwordMin'))).toBeInTheDocument()
    expect(screen.getByText(t('validation.passwordMismatch'))).toBeInTheDocument()
    expect(complete).not.toHaveBeenCalled()

    type(t('account.newPassword'), 'a-new-password')
    type(t('account.confirmPassword'), 'a-new-password')
    click(t('recovery.submit'))
    expect(await screen.findByText(t('recovery.done'))).toBeInTheDocument()
    expect(complete).toHaveBeenCalledExactlyOnceWith({
      token: 'abc_-123',
      newPassword: 'a-new-password',
    })
    // Nobody has been signed in, and nothing secret is kept on the device.
    expect(useAuthStore.getState().status).toBe('anonymous')
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('abc_-123')

    click(t('recovery.toSignIn'))
    expect(await screen.findByRole('form', { name: t('auth.title') })).toBeInTheDocument()
    expect(screen.getByLabelText(t('auth.shopCode'))).toHaveValue('K7RM-4WXC')
    expect(screen.getByLabelText(t('auth.email'))).toHaveValue('owner@shop.test')
  })

  it('keeps the token when React mounts the page twice', async () => {
    signIn(null)
    const router = createMemoryRouter(routes, { initialEntries: [link('twice')] })
    render(
      <StrictMode>
        <RouterProvider router={router} />
      </StrictMode>,
    )

    expect(await screen.findByLabelText(t('account.newPassword'))).toBeInTheDocument()
    expect(router.state.location.hash).toBe('')
  })

  it('takes the token of a second link opened in the same tab', async () => {
    const check = vi.spyOn(authApi, 'checkRecovery')
    const router = renderApp(link('invalid'), null)
    expect(await screen.findByText(t('errors.recovery_link_invalid'))).toBeInTheDocument()

    await router.navigate(link('newer'))

    expect(await screen.findByLabelText(t('account.newPassword'))).toBeInTheDocument()
    expect(check).toHaveBeenLastCalledWith('newer')
    await waitFor(() => expect(router.state.location.hash).toBe(''))
  })

  it.each(['', '#', '#token=', '#something=else'])(
    'asks to open the link again when the address ends in "%s"',
    async (fragment) => {
      const check = vi.spyOn(authApi, 'checkRecovery')
      renderApp(RECOVERY_PATH + fragment, null)

      // Nothing was refused: the link from the email may still work.
      expect(await screen.findByText(t('recovery.linkMissing'))).toBeInTheDocument()
      expect(screen.queryByText(t('errors.recovery_link_invalid'))).not.toBeInTheDocument()
      expect(check).not.toHaveBeenCalled()
    },
  )

  it('has the message for a page opened without its link in both languages', () => {
    for (const language of ['th', 'en']) {
      const missing: unknown = i18n.getResource(language, 'translation', 'recovery.linkMissing')
      expect(missing).toEqual(expect.any(String))
      expect(missing).not.toBe(
        i18n.getResource(language, 'translation', 'errors.recovery_link_invalid'),
      )
    }
  })

  it('says the same when the link stops working before the password is set', async () => {
    renderApp(link('expiring'), null)
    await screen.findByLabelText(t('account.newPassword'))
    vi.spyOn(authApi, 'completeRecovery').mockRejectedValueOnce(
      answer(400, { code: 'recovery_link_invalid' }),
    )

    type(t('account.newPassword'), 'a-new-password')
    type(t('account.confirmPassword'), 'a-new-password')
    click(t('recovery.submit'))

    expect(await screen.findByText(t('errors.recovery_link_invalid'))).toBeInTheDocument()
  })

  it('lets the owner try again after too many requests', async () => {
    vi.spyOn(authApi, 'checkRecovery').mockRejectedValueOnce(answer(429, {}))
    renderApp(link('busy'), null)

    expect(await screen.findByText(t('auth.tooManyAttempts'))).toBeInTheDocument()
    click(t('common.retry'))

    expect(await screen.findByLabelText(t('account.newPassword'))).toBeInTheDocument()
  })

  it('signs out whoever uses this device only once the owner goes on to sign in', async () => {
    const logout = vi.spyOn(authApi, 'logout')
    renderApp(link('on-a-till'), 'Cashier')
    await screen.findByLabelText(t('account.newPassword'))

    type(t('account.newPassword'), 'a-new-password')
    type(t('account.confirmPassword'), 'a-new-password')
    click(t('recovery.submit'))
    await screen.findByText(t('recovery.done'))
    expect(useAuthStore.getState().status).toBe('authenticated')
    expect(logout).not.toHaveBeenCalled()

    click(t('recovery.toSignIn'))
    expect(await screen.findByRole('form', { name: t('auth.title') })).toBeInTheDocument()
    expect(logout).toHaveBeenCalledOnce()
  })
})
