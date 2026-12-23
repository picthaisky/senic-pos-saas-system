import { act, render, screen, waitFor } from '@testing-library/react'
import { AxiosError, type AxiosResponse } from 'axios'
import { StrictMode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router'
import supportSettings from '../../../../backend/SenicPosSaaS.API/Auth/SupportAccess.cs?raw'
import { LOGIN_PATH, mayOpen, NAV_ITEMS, startPathFor, SUPPORT_PATH } from '@/app/navigation'
import { routes } from '@/app/router'
import i18n from '@/i18n'
import { api, refreshSession } from '@/lib/api'
import { type AuthSession, useAuthStore, type User } from '@/stores/auth'
import { shopApi, useShopSettings } from '@/features/shop/api'
import { useToastStore } from '@/stores/toast'
import { renderApp, signIn } from '@/test/render-app'
import { authApi } from './api'
import { signOut } from './sign-out'

const t = i18n.t.bind(i18n)
const link = (token: string) => `${SUPPORT_PATH}#token=${token}`

const supportUser: User = {
  id: '00000000-0000-0000-0000-000000000000',
  email: 'nok@provider.test',
  name: 'Senic support',
  tenantId: 't1',
  role: 'Owner',
  isSupport: true,
}
const supportSession = (minutes = 30): AuthSession => ({
  accessToken: 'support-token',
  expiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
  user: supportUser,
})

function answer(status: number, data: object) {
  const response = { status, data } as AxiosResponse
  return new AxiosError('refused', AxiosError.ERR_BAD_REQUEST, undefined, null, response)
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  useAuthStore.setState({ afterSupport: false })
  useToastStore.setState({ toasts: [] })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('support link page', () => {
  it('is where the API says its links lead', () => {
    expect(supportSettings).toContain(`PagePath = "${SUPPORT_PATH}"`)
  })

  it('starts the session, says whose it is on every page, and keeps nothing on the device', async () => {
    const start = vi.spyOn(authApi, 'startSupportSession')
    const router = renderApp(link('abc_-123'), null)

    expect(
      await screen.findByText(new RegExp(t('support.banner', { email: 'nok@provider.test' }))),
    ).toBeInTheDocument()
    expect(start).toHaveBeenCalledExactlyOnceWith('abc_-123')
    // The token is gone from the address bar, and going back does not bring it back.
    await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'))
    expect(router.state.location.hash).toBe('')
    expect(useAuthStore.getState().user).toMatchObject({ isSupport: true, role: 'Owner' })
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('abc_-123')
    expect(localStorage.getItem('senic.user')).toBeNull()

    // It looks; it does not sell, change a password or receive alerts.
    expect(screen.queryByRole('link', { name: t('nav.pos') })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: t('nav.inventory') })).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: t('account.changePassword') }),
    ).not.toBeInTheDocument()
  })

  it('spends the link once when React mounts the page twice', async () => {
    signIn(null)
    const start = vi.spyOn(authApi, 'startSupportSession')
    const router = createMemoryRouter(routes, { initialEntries: [link('twice')] })
    render(
      <StrictMode>
        <RouterProvider router={router} />
      </StrictMode>,
    )

    await waitFor(() => expect(useAuthStore.getState().user?.isSupport).toBe(true))
    expect(start).toHaveBeenCalledOnce()
  })

  it('says so when the link cannot be used, and signs nobody in', async () => {
    renderApp(link('invalid'), null)

    expect(await screen.findByText(t('errors.support_link_invalid'))).toBeInTheDocument()
    expect(useAuthStore.getState().status).toBe('anonymous')
    expect(screen.getByRole('link', { name: t('recovery.toSignIn') })).toHaveAttribute(
      'href',
      LOGIN_PATH,
    )
  })

  it('leaves whoever is signed in on this device as they are when the link cannot be used', async () => {
    renderApp(link('invalid'), 'Cashier')

    expect(await screen.findByText(t('errors.support_link_invalid'))).toBeInTheDocument()
    expect(useAuthStore.getState().user).toMatchObject({ role: 'Cashier' })
  })

  it('asks for the link again when the page holds no token', async () => {
    renderApp(SUPPORT_PATH, null)

    expect(await screen.findByText(t('support.linkMissing'))).toBeInTheDocument()
  })

  it('says to wait after too many requests', async () => {
    vi.spyOn(authApi, 'startSupportSession').mockRejectedValueOnce(answer(429, {}))
    renderApp(link('busy'), null)

    expect(await screen.findByText(t('auth.tooManyAttempts'))).toBeInTheDocument()
  })

  it('says that the shop is blocked in the words for that', async () => {
    vi.spyOn(authApi, 'startSupportSession').mockRejectedValueOnce(
      answer(403, { code: 'subscription_inactive' }),
    )
    renderApp(link('blocked'), null)

    expect(await screen.findByText(t('errors.subscription_inactive'))).toBeInTheDocument()
  })
})

describe('a support session', () => {
  it('is not offered the selling page, and starts on the dashboard', () => {
    const pos = NAV_ITEMS.find((item) => item.path === '/pos')!

    expect(mayOpen(supportUser, pos)).toBe(false)
    expect(mayOpen({ ...supportUser, isSupport: false }, pos)).toBe(true)
    expect(startPathFor(supportUser)).toBe('/dashboard')
    expect(
      NAV_ITEMS.filter((item) => !mayOpen(supportUser, item)).map((item) => item.path),
    ).toEqual(['/pos'])
  })

  it('is refused the selling page when its address is typed', async () => {
    const router = renderApp('/dashboard', 'Owner')
    await screen.findByRole('link', { name: t('nav.inventory') })
    act(() => useAuthStore.getState().setSession(supportSession()))

    await act(() => router.navigate('/pos'))

    expect(await screen.findByText(t('forbidden.title'))).toBeInTheDocument()
  })

  it('ends by itself when its time is up', async () => {
    renderApp('/dashboard', 'Owner')
    await screen.findByRole('link', { name: t('nav.inventory') })
    // The page must be listening to the session before the clock stops: faked timers stop React's
    // own scheduler as well.
    act(() => useAuthStore.getState().setSession(supportSession()))
    await screen.findByText(new RegExp(supportUser.email))
    vi.useFakeTimers()
    act(() => useAuthStore.getState().setSession(supportSession(1)))

    act(() => void vi.advanceTimersByTime(30_000))
    expect(useAuthStore.getState().status).toBe('authenticated')
    act(() => void vi.advanceTimersByTime(31_000))
    expect(useAuthStore.getState().status).toBe('anonymous')
  })

  it("signs out without touching the cookie or the alerts of the shop's own user", async () => {
    signIn(null)
    const logout = vi.spyOn(authApi, 'logout')
    localStorage.setItem('senic.user', JSON.stringify({ id: 'u1', role: 'Cashier' }))
    useAuthStore.getState().setSession(supportSession())

    await signOut()

    expect(logout).not.toHaveBeenCalled()
    expect(useAuthStore.getState().status).toBe('anonymous')
    // The profile the till needs to work offline is still the cashier's.
    expect(localStorage.getItem('senic.user')).toContain('Cashier')
  })
})

describe('the API client in a support session', () => {
  let calls: string[] = []
  const adapter = api.defaults.adapter

  beforeEach(() => {
    calls = []
    api.defaults.adapter = async (config) => {
      await Promise.resolve()
      calls.push(`${config.method?.toUpperCase()} ${config.url}`)
      const status = config.url === '/gone' ? 401 : 403
      const data = status === 403 ? { code: 'support_read_only' } : {}
      const response = { data, status, statusText: '', headers: {}, config }
      throw new AxiosError(`status ${status}`, AxiosError.ERR_BAD_REQUEST, config, null, response)
    }
    useAuthStore.getState().setSession(supportSession())
  })
  afterEach(() => {
    api.defaults.adapter = adapter
    useAuthStore.getState().clearSession()
  })

  it('says once, for every screen, that nothing can be changed', async () => {
    await expect(api.post('/inventory', {})).rejects.toMatchObject({ response: { status: 403 } })

    expect(useToastStore.getState().toasts.map((toast) => toast.message)).toEqual([
      t('errors.support_read_only'),
    ])
    expect(useAuthStore.getState().user?.isSupport).toBe(true)
  })

  it('ends when its token does, and never asks for another with the cookie of this browser', async () => {
    await expect(api.get('/gone')).rejects.toMatchObject({ response: { status: 401 } })

    expect(calls).toEqual(['GET /gone'])
    expect(useAuthStore.getState().status).toBe('anonymous')
  })

  it('cannot be refreshed', async () => {
    await expect(refreshSession()).rejects.toThrow()

    expect(calls).toEqual([])
    expect(useAuthStore.getState().user?.isSupport).toBe(true)
  })
})

describe('a support session and the shop user of the same browser', () => {
  // Fake server: the browser holds the refresh cookie of a cashier of the shop.
  let calls: string[] = []
  const adapter = api.defaults.adapter
  const cashier: AuthSession = {
    accessToken: 'cashier-token',
    expiresAt: '',
    user: {
      id: 'u9',
      email: 'cashier@shop.test',
      name: 'Cashier',
      tenantId: 't1',
      role: 'Cashier',
    },
  }

  beforeEach(() => {
    calls = []
    api.defaults.adapter = async (config) => {
      await Promise.resolve()
      calls.push(`${config.method?.toUpperCase()} ${config.url}`)
      const ok = (data: unknown) => ({ data, status: 200, statusText: '', headers: {}, config })
      if (config.url === '/auth/refresh') return ok(cashier)
      if (config.headers.get('Authorization') === 'Bearer cashier-token') return ok({ done: true })
      const response = { data: {}, status: 401, statusText: '', headers: {}, config }
      throw new AxiosError('status 401', AxiosError.ERR_BAD_REQUEST, config, null, response)
    }
  })
  afterEach(() => {
    api.defaults.adapter = adapter
    useAuthStore.getState().clearSession()
    useAuthStore.setState({ afterSupport: false })
  })

  it('never repeats a request of the support session as the shop user', async () => {
    useAuthStore.getState().setSession(supportSession())

    // Both were sent with the support token, which has run out. The first answer ends the
    // session; the second arrives when nobody is signed in any more.
    const answers = await Promise.allSettled([api.get('/inventory'), api.put('/shop-settings', {})])

    expect(answers.map((answer) => answer.status)).toEqual(['rejected', 'rejected'])
    expect(calls).toEqual(['GET /inventory', 'PUT /shop-settings'])
    expect(useAuthStore.getState().status).toBe('anonymous')
  })

  it('does not sign the shop user in by itself when the support session ends', async () => {
    useAuthStore.getState().setSession(supportSession())
    useAuthStore.getState().clearSession()

    await expect(refreshSession()).rejects.toThrow()

    expect(calls).toEqual([])
    expect(useAuthStore.getState().status).toBe('anonymous')
  })

  it('nor after the page is reloaded during the support session', async () => {
    useAuthStore.getState().setSession(supportSession())
    expect(sessionStorage.getItem('senic.after-support')).not.toBeNull()
    // A reload: the memory is gone, the mark of this tab is not.
    useAuthStore.setState({ status: 'loading', user: null, accessToken: null, afterSupport: true })

    await expect(refreshSession()).rejects.toThrow()

    expect(calls).toEqual([])
    expect(useAuthStore.getState().status).toBe('anonymous')
  })

  it('lets them sign in by hand, after which the cookie is used again', async () => {
    useAuthStore.getState().setSession(supportSession())
    useAuthStore.getState().clearSession()

    useAuthStore.getState().setSession(cashier)

    expect(useAuthStore.getState().afterSupport).toBe(false)
    expect(sessionStorage.getItem('senic.after-support')).toBeNull()
    await refreshSession()
    expect(calls).toEqual(['POST /auth/refresh'])
  })

  it('keeps the offline profile of the shop user through the visit and its end', () => {
    useAuthStore.getState().setSession(cashier)
    useAuthStore.getState().setSession(supportSession())
    useAuthStore.getState().clearSession()

    expect(localStorage.getItem('senic.user')).toContain('cashier@shop.test')
  })
})

describe('what a support session leaves on the device', () => {
  it('is not the shop\u2019s settings', async () => {
    signIn(null)
    useAuthStore.getState().setSession(supportSession())
    vi.spyOn(shopApi, 'get').mockResolvedValue({ shopName: 'Visited shop' } as never)
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    function Probe() {
      return <p>{useShopSettings().data?.shopName}</p>
    }
    render(
      <QueryClientProvider client={queryClient}>
        <Probe />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Visited shop')).toBeInTheDocument()
    expect(JSON.stringify({ ...localStorage })).not.toContain('Visited shop')
    expect(
      Object.keys(localStorage).filter((key) => key.startsWith('senic.shop-settings')),
    ).toEqual([])
  })
})
