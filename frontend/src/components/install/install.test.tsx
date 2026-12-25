import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { App } from '@/app/App'
import { offlineDb, type QueuedOrder } from '@/features/pos/offline/db'
import { loadQueue, useOrderQueue } from '@/features/pos/offline/queue'
import i18n, { loadInstallTexts } from '@/i18n'
import { env } from '@/lib/env'
import * as push from '@/lib/push'
import { queryClient } from '@/lib/query-client'
import { type Role, useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { useToastStore } from '@/stores/toast'
import { signIn } from '@/test/render-app'
import guide from './guide.json'
import { useGuideText } from './guide-text'
import { useInstall } from './install'
import { type InstallPlace, installPlaceOf, leavesStorageBehind } from './place'

const t = i18n.t.bind(i18n)

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15'
const SAFARI = `${IPHONE} (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1`
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)'
const CHROME = `${ANDROID} Chrome/143.0.0.0 Mobile Safari/537.36`
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)'
const LINE = `${SAFARI} Line/15.19.0`

const devices: [string, InstallPlace, string, Partial<Navigator>?][] = [
  ['Safari on an iPhone', 'ios-safari', SAFARI],
  [
    'Safari on an iPad, which says it is a Mac',
    'ios-safari',
    `${MAC} Version/26.1 Safari/605.1.15`,
    { platform: 'MacIntel', maxTouchPoints: 5 },
  ],
  [
    'Chrome on an iPhone',
    'ios-other',
    `${IPHONE} (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1`,
  ],
  ['LINE on an iPhone, which also says Safari', 'line', LINE],
  [
    'LINE on Android',
    'line',
    `${ANDROID} Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 Line/15.19.0/IAB`,
  ],
  [
    'Facebook on an iPhone',
    'in-app',
    `${IPHONE} (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/540.0.0.0;]`,
  ],
  [
    'any app that shows a page on an iPhone',
    'in-app',
    `${IPHONE} (KHTML, like Gecko) Mobile/15E148`,
  ],
  [
    'any app that shows a page on Android',
    'in-app',
    'Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36',
  ],
  ['Chrome on Android', 'android-chrome', CHROME],
  [
    'Samsung Internet',
    'android-other',
    `${ANDROID} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`,
  ],
  [
    'Firefox on Android',
    'android-other',
    'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0',
  ],
  [
    'Edge on Windows',
    'desktop-chromium',
    `${WINDOWS} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`,
  ],
  [
    'Safari on a Mac',
    'desktop-other',
    `${MAC} Version/26.1 Safari/605.1.15`,
    { platform: 'MacIntel', maxTouchPoints: 0 },
  ],
  [
    'Firefox on Windows',
    'desktop-other',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0',
  ],
]

describe('where the app is open', () => {
  it.each(devices)('%s: %s', (_, place, userAgent, rest) => {
    expect(installPlaceOf({ userAgent, platform: '', maxTouchPoints: 0, ...rest })).toBe(place)
  })
})

describe('the guide', () => {
  it('has a text for every name and every step it uses, in both languages', async () => {
    const { result } = renderHook(useGuideText)
    const steps = Object.values(guide.places).flatMap((place) => place.steps)
    expect(new Set(steps)).toEqual(new Set(Object.keys(guide.steps)))
    for (const language of ['th', 'en'] as const) {
      await act(() => i18n.changeLanguage(language))
      for (const { text, hint } of Object.values<{
        text: { th: string; en: string }
        hint?: { th: string; en: string }
      }>(guide.steps)) {
        for (const said of [text, hint])
          if (said) expect(result.current(said)).not.toMatch(/undefined|{{/)
      }
    }
    await act(() => i18n.changeLanguage('th'))
  })
})

// ---------- In the app ----------

/** Shows the app as it is on this device, on a day after the first. */
function onDevice(userAgent: string, { language = 'th-TH', installed = false } = {}) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(language)
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: installed && query === '(display-mode: standalone)',
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}
const secondDay = () => localStorage.setItem('senic-pwa-first-day', 'Wed Dec 24 2026')

function openApp(path: string, role: Role | null) {
  signIn(role)
  window.history.replaceState(null, '', path)
  render(<App />)
}

function browserOffers(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const prompt = vi.fn(async () => {})
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt,
    userChoice: Promise.resolve({ outcome }),
  })
  act(() => void window.dispatchEvent(event))
  expect(event.defaultPrevented).toBe(true)
  return prompt
}

const waitingSale = (clientOrderId: string, tenantId = 't1'): QueuedOrder => ({
  clientOrderId,
  tenantId,
  request: {
    clientOrderId,
    customerId: null,
    items: [],
    discountAmount: 0,
    paymentMethod: 'Cash',
    notes: null,
  },
  summary: { lines: [], total: 20 },
  createdAt: '2026-12-24T03:00:00.000Z',
  status: 'failed', // refused by the server: a pending one would be sent while the test looks
})

const menu = () => screen.findByRole('button', { name: t('topbar.userMenu') })
const entry = () => screen.queryByRole('button', { name: t('pwa.install') })
const installFromMenu = async () => {
  const trigger = await menu()
  fireEvent.click(trigger)
  // On the till the suggestion has a button of the same name.
  const panel = document.getElementById(trigger.getAttribute('aria-controls')!)!
  fireEvent.click(within(panel).getByRole('button', { name: t('pwa.install') }))
}
const dialog = () => screen.findByRole('dialog', { name: 'ติดตั้ง Senic POS บนเครื่องนี้' })
const stepsIn = (box: HTMLElement) =>
  within(within(box).getAllByRole('list')[0]).getAllByRole('listitem')

beforeAll(loadInstallTexts)
beforeEach(() => localStorage.clear())
afterEach(async () => {
  cleanup() // first: see PwaPrompt.test.tsx
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  queryClient.clear()
  useInstall.setState({ event: null, done: false, guideOpen: false, answered: false })
  useNetworkStore.setState({ online: true })
  useToastStore.setState({ toasts: [] })
  for (const tenant of ['t1', 't2']) {
    for (const { clientOrderId } of await offlineDb.listOrders(tenant)) {
      await offlineDb.deleteOrder(clientOrderId)
    }
  }
  useOrderQueue.setState({ orders: [], listOpen: false })
  useAuthStore.getState().clearSession()
})

describe('"install the app" in the menu', () => {
  it('asks with the question of the browser, which came long before; after a "no" it shows the steps', async () => {
    onDevice(CHROME)
    const prompt = browserOffers('dismissed')
    openApp('/pos', 'Cashier')
    await installFromMenu()
    expect(prompt).toHaveBeenCalledOnce()
    await waitFor(() => expect(useInstall.getState().answered).toBe(true))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await installFromMenu()
    expect(prompt).toHaveBeenCalledOnce()
    expect(within(await dialog()).getByText(/“ติดตั้งและสร้างทางลัด”/)).toBeInTheDocument()
  })

  it('without internet shows the steps with a word about it, and keeps the question', async () => {
    onDevice(CHROME)
    const prompt = browserOffers()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    openApp('/pos', 'Cashier')
    act(() => useNetworkStore.setState({ online: false }))
    await installFromMenu()
    expect(within(await dialog()).getByText('ต้องต่ออินเทอร์เน็ตก่อนติดตั้ง')).toBeInTheDocument()
    expect(prompt).not.toHaveBeenCalled()
    expect(useInstall.getState().event).not.toBeNull()
  })

  it('uses the words of the phone inside the sentence of the app', async () => {
    onDevice(SAFARI, { language: 'en-GB' })
    openApp('/orders', 'Viewer')
    await installFromMenu()
    const box = await dialog()
    expect(stepsIn(box).map((step) => step.textContent)).toEqual([
      expect.stringContaining('แตะ “Share”'),
      expect.stringContaining('เลื่อนลง แล้วแตะ “Add to Home Screen”'),
      expect.stringContaining('เปิดใช้ “Open as Web App” ถ้ามีให้เลือก'),
      expect.stringContaining('แตะ “Add”'),
      expect.stringContaining('เปิด Senic POS จากไอคอนบนหน้าจอ แล้วเข้าสู่ระบบในแอป'),
    ])
    // The other devices, without the one in hand.
    expect(within(box).queryByRole('heading', { name: /iPhone/ })).not.toBeInTheDocument()
    expect(within(box).getByText(/^เปิด localhost.* บนเครื่องนั้น/)).toBeInTheDocument()
  })

  it('on an iPhone comes with a word to who gets alerts: they need the app first', async () => {
    vi.spyOn(push, 'getPushState').mockResolvedValue('install-first')
    vi.spyOn(env, 'useMocks', 'get').mockReturnValue(false)
    onDevice(SAFARI)
    openApp('/orders', 'Owner')
    fireEvent.click(await menu())
    expect(await screen.findByText(t('push.installFirst'))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t('push.turnOn') })).not.toBeInTheDocument()

    act(() => useAuthStore.setState(({ user }) => ({ user: { ...user!, role: 'Cashier' } })))
    expect(entry()).toBeInTheDocument()
    expect(screen.queryByText(t('push.installFirst'))).not.toBeInTheDocument()
  })

  it('in LINE leads to the browser of the phone, on the same page', async () => {
    onDevice(LINE)
    openApp('/orders?page=2', 'Viewer')
    await installFromMenu()
    const link = within(await dialog()).getByRole('link', { name: 'เปิดในเบราว์เซอร์' })
    const { pathname, searchParams } = new URL((link as HTMLAnchorElement).href)
    expect([pathname, searchParams.get('page'), searchParams.get('openExternalBrowser')]).toEqual([
      '/orders',
      '2',
      '1',
    ])
  })

  it.each([
    ['in the installed app', () => onDevice(CHROME, { installed: true })],
    ['over plain HTTP', () => (onDevice(CHROME), vi.stubGlobal('isSecureContext', false))],
  ])('is not there %s', async (_, device) => {
    device()
    openApp('/orders', 'Owner')
    fireEvent.click(await menu())
    expect(entry()).not.toBeInTheDocument()
  })

  it('is not there for a support session, nor once the app was installed from this tab', async () => {
    onDevice(CHROME)
    openApp('/orders', 'Owner')
    fireEvent.click(await menu())
    expect(entry()).toBeInTheDocument()
    act(() => useAuthStore.setState(({ user }) => ({ user: { ...user!, isSupport: true } })))
    expect(entry()).not.toBeInTheDocument()

    act(() => useAuthStore.setState(({ user }) => ({ user: { ...user!, isSupport: false } })))
    act(() => void window.dispatchEvent(new Event('appinstalled')))
    expect(entry()).not.toBeInTheDocument()
    expect(await screen.findByText(t('install.done'))).toBeInTheDocument()
  })
})

describe('sales that wait to be sent', () => {
  const twoWaiting = async () => {
    await offlineDb.putOrder(waitingSale('w1'))
    await offlineDb.putOrder(waitingSale('w2'))
  }

  it.each([
    ['an iPhone', SAFARI],
    ['LINE', LINE],
  ])('on %s come before the steps: the app would not see them', async (_, device) => {
    await twoWaiting()
    onDevice(device)
    openApp('/pos', 'Cashier')
    await waitFor(() => expect(useOrderQueue.getState().orders).toHaveLength(2))
    await installFromMenu()
    const box = await dialog()
    expect(within(box).getByText(t('install.waiting.body', { count: 2 }))).toBeInTheDocument()
    expect(within(box).queryByRole('list')).not.toBeInTheDocument()

    fireEvent.click(within(box).getByRole('button', { name: t('install.waiting.show') }))
    expect(await screen.findByRole('dialog', { name: t('offline.queueTitle') })).toBeInTheDocument()

    // Sent: the steps are there.
    act(() => useOrderQueue.setState({ orders: [], listOpen: false }))
    await installFromMenu()
    expect(within(await dialog()).getAllByRole('list')).not.toHaveLength(0)
  })

  it('stay in reach of the app in Chrome on Android', async () => {
    await twoWaiting()
    onDevice(CHROME)
    const prompt = browserOffers()
    openApp('/pos', 'Cashier')
    await waitFor(() => expect(useOrderQueue.getState().orders).toHaveLength(2))
    await installFromMenu()
    expect(prompt).toHaveBeenCalledOnce()
  })

  it('are told of before anyone has signed in, of whichever shop they are', async () => {
    await offlineDb.putOrder(waitingSale('other', 't2'))
    onDevice(SAFARI)
    openApp('/auth/login', null)
    fireEvent.click(await screen.findByRole('button', { name: t('pwa.install') }))
    const box = await dialog()
    expect(within(box).getByText(t('install.waiting.signIn', { count: 1 }))).toBeInTheDocument()
    expect(
      within(box).queryByRole('button', { name: t('install.waiting.show') }),
    ).not.toBeInTheDocument()
  })

  it('are the number on the icon of the app', async () => {
    const setAppBadge = vi.fn(async () => {})
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { setAppBadge }))
    signIn('Cashier')
    await offlineDb.putOrder(waitingSale('w1'))
    await loadQueue()
    await loadQueue()
    await offlineDb.deleteOrder('w1')
    await loadQueue()
    expect(setAppBadge.mock.calls).toEqual([[1], [1], [0]])
  })

  it('on the icon count for the device: the sales of another shop still wait when this one has none', async () => {
    const setAppBadge = vi.fn(async () => {})
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { setAppBadge }))
    await offlineDb.putOrder(waitingSale('theirs-1', 't2'))
    await offlineDb.putOrder(waitingSale('theirs-2', 't2'))
    signIn('Cashier')
    await loadQueue()
    expect(useOrderQueue.getState().orders).toHaveLength(0)
    await offlineDb.putOrder(waitingSale('ours'))
    await loadQueue()
    expect(setAppBadge.mock.calls).toEqual([[2], [3]])
  })

  it('cannot be sent by somebody who may not sell: the dialog says who must, and offers no button that would open nothing', async () => {
    await twoWaiting()
    onDevice(SAFARI)
    openApp('/orders', 'Viewer')
    await waitFor(() => expect(useOrderQueue.getState().orders).toHaveLength(2))
    await installFromMenu()
    const box = await dialog()
    expect(within(box).getByText(t('install.waiting.notSeller', { count: 2 }))).toBeInTheDocument()
    expect(
      within(box).queryByRole('button', { name: t('install.waiting.show') }),
    ).not.toBeInTheDocument()
    expect(useOrderQueue.getState().listOpen).toBe(false)
  })
})

describe('the suggestion', () => {
  const beforeSelling = () => screen.findByText(t('install.beforeSelling.title'))
  const suggestion = () => screen.findByRole('heading', { name: 'ติดตั้ง Senic POS บนเครื่องนี้' })
  const products = () => screen.findByRole('region', { name: t('pos.grid.title') })

  it('stands before the products for who sells on an iPhone, from the first day, and goes for good', async () => {
    onDevice(SAFARI)
    openApp('/pos', 'Owner')
    const title = await beforeSelling()
    expect(await products()).toContainElement(title)
    fireEvent.click(within(title.parentElement!).getByRole('button', { name: t('common.close') }))
    expect(screen.queryByText(t('install.beforeSelling.title'))).not.toBeInTheDocument()
    expect(await screen.findByText(t('install.later'))).toBeInTheDocument()
    expect(localStorage.getItem('senic-pwa-install-dismissed')).toBe('1')
  })

  it('becomes the way to send what waits', async () => {
    await offlineDb.putOrder(waitingSale('w1'))
    onDevice(SAFARI)
    openApp('/pos', 'Cashier')
    const title = await screen.findByText(t('install.waiting.title'))
    expect(await products()).toContainElement(title)
    fireEvent.click(screen.getByRole('button', { name: t('install.waiting.show') }))
    expect(await screen.findByRole('dialog', { name: t('offline.queueTitle') })).toBeInTheDocument()
  })

  it('is on the first page of the others from the second day, and "install" does the same as the menu', async () => {
    onDevice(CHROME)
    const prompt = browserOffers('dismissed')
    openApp('/dashboard', 'Owner')
    await screen.findByRole('heading', { level: 1, name: t('nav.dashboard') })
    expect(screen.queryByText('ติดตั้ง Senic POS บนเครื่องนี้')).not.toBeInTheDocument()

    cleanup()
    secondDay()
    openApp('/dashboard', 'Owner')
    await suggestion()
    fireEvent.click(entry()!)
    expect(prompt).toHaveBeenCalledOnce()
    await waitFor(() =>
      expect(screen.queryByText('ติดตั้ง Senic POS บนเครื่องนี้')).not.toBeInTheDocument(),
    )
  })

  it('is on the till for a cashier on Android, who starts there', async () => {
    onDevice(CHROME)
    secondDay()
    openApp('/pos', 'Cashier')
    expect(await products()).toContainElement(await suggestion())
  })

  it.each([
    ['on a computer', `${WINDOWS} Chrome/143.0.0.0 Safari/537.36`, '/dashboard', 'Owner'],
    ['on the dashboard of someone who also sells on an iPhone', SAFARI, '/dashboard', 'Owner'],
    ['on the till of someone who starts elsewhere', CHROME, '/pos', 'Owner'],
  ] as const)('is not there %s', async (_, device, path, role) => {
    onDevice(device)
    secondDay()
    openApp(path, role)
    await screen.findByRole('heading', { level: 1 })
    await act(async () => {})
    expect(screen.queryByText(/^ติดตั้ง(แอปก่อนเริ่มขาย| Senic POS บนเครื่องนี้)$/)).not.toBeInTheDocument()
  })
})

it('knows which devices keep the waiting sales out of the app', () => {
  const kept = [...new Set(devices.map(([, place]) => place))].filter(
    (place) => !leavesStorageBehind(place),
  )
  expect(kept.sort()).toEqual(['android-chrome', 'android-other', 'desktop-chromium'])
})
