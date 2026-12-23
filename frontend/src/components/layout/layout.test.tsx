import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { mockSubscription } from '@/mocks/mock-data'
import { useCartStore } from '@/features/pos/cart-store'
import { offlineDb } from '@/features/pos/offline/db'
import { useOrderQueue } from '@/features/pos/offline/queue'
import { testItem } from '@/features/pos/testing'
import { resetTill } from '@/features/pos/till-store'
import type { Subscription } from '@/features/subscription/api'
import i18n from '@/i18n'
import { type Role, useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { useThemeStore } from '@/stores/theme'
import { renderApp } from '@/test/render-app'
import { initials } from './initials'
import { planNotice } from './plan-notice'

const t = i18n.t.bind(i18n)
const plan = mockSubscription.current!

/** A window of this width. jsdom has no matchMedia; the queries here all read "(width < 48rem)". */
function screenWidth(px: number) {
  vi.stubGlobal('matchMedia', (query: string) => {
    const [, operator, rem] = /\(width (<|>=) (\d+)rem\)/.exec(query) ?? []
    const limit = Number(rem) * 16
    return {
      matches: operator === '<' ? px < limit : operator === '>=' ? px >= limit : false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }
  })
}

const menu = () => screen.queryByRole('navigation', { name: t('nav.main') })
const bar = () => screen.queryByRole('navigation', { name: t('nav.shortcuts') })
const button = (name: string) => screen.getByRole('button', { name })
/** The page is there; its effects, such as the title of the tab, run a moment later. */
const heading = (name: string) => screen.findByRole('heading', { level: 1, name })
const names = (nav: HTMLElement | null) =>
  nav && [...nav.querySelectorAll('a, button')].map((link) => link.textContent)
/** The names written out beside the icons, and not only given to screen readers. */
const isExpanded = () => within(menu()!).queryByText(t('nav.orders')) !== null

beforeEach(() => localStorage.clear())
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  mockSubscription.current = plan
  useCartStore.getState().reset()
  resetTill()
  useNetworkStore.setState({ online: true })
  useOrderQueue.setState({ orders: [] })
  for (const order of await offlineDb.listOrders('t1')) {
    await offlineDb.deleteOrder(order.clientOrderId)
  }
  await i18n.changeLanguage('th')
  useThemeStore.getState().setTheme('light')
})

function openUserMenu() {
  fireEvent.click(button(t('topbar.userMenu')))
}

describe('the rail', () => {
  it.each([
    [1280, true],
    [1279, false],
    [768, false],
  ])('at %i px shows names: %s', async (width, expanded) => {
    screenWidth(width)
    renderApp('/orders')
    await heading(t('nav.orders'))
    expect(isExpanded()).toBe(expanded)
    expect(bar()).toBeNull()
    // The names are there for screen readers either way.
    expect(within(menu()!).getByRole('link', { name: t('nav.orders') })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('remembers on this device what was chosen, for this kind of screen', async () => {
    screenWidth(1440)
    renderApp('/orders')
    await heading(t('nav.orders'))
    fireEvent.click(button(t('nav.collapse')))
    expect(isExpanded()).toBe(false)
    expect(JSON.parse(localStorage.getItem('senic.sidebar')!)).toEqual({ wide: false })
  })

  it('is always small on the till; opened, it lies over the page and is not remembered', async () => {
    screenWidth(1440)
    renderApp('/pos')
    await heading(t('nav.pos'))
    expect(isExpanded()).toBe(false)

    fireEvent.click(button(t('nav.expand')))
    expect(isExpanded()).toBe(true)
    expect(localStorage.getItem('senic.sidebar')).toBeNull()

    fireEvent.keyDown(button(t('nav.collapse')), { key: 'Escape' })
    expect(isExpanded()).toBe(false)
  })

  it('shows the name of an icon on hover', async () => {
    renderApp('/orders')
    await heading(t('nav.orders'))
    const link = within(menu()!).getByRole('link', { name: t('nav.reports') })
    fireEvent.mouseEnter(link)
    expect(screen.getByText(t('nav.reports'))).toBeInTheDocument()
    fireEvent.mouseLeave(link)
    expect(screen.queryByText(t('nav.reports'))).not.toBeInTheDocument()
  })
})

describe('the bottom bar of a phone', () => {
  beforeEach(() => screenWidth(390))

  it.each<[Role, string[]]>([
    ['Owner', ['nav.dashboard', 'nav.pos', 'nav.orders', 'nav.inventory', 'nav.menu']],
    ['Admin', ['nav.dashboard', 'nav.pos', 'nav.orders', 'nav.inventory', 'nav.menu']],
    ['Viewer', ['nav.dashboard', 'nav.orders', 'nav.reports']],
  ])('has the pages of the role: %s', async (role, tabs) => {
    renderApp('/orders', role)
    await heading(t('nav.orders'))
    expect(names(bar())).toEqual(tabs.map((key) => t(key as 'nav.menu')))
    expect(menu()).toBeNull()
  })

  it('is not there for a cashier, who has one page', async () => {
    renderApp('/pos', 'Cashier')
    await heading(t('nav.pos'))
    expect(bar()).toBeNull()
    expect(menu()).toBeNull()
  })

  it('has no till for a support session', async () => {
    renderApp('/orders')
    act(() => {
      const { user } = useAuthStore.getState()
      useAuthStore.setState({ user: { ...user!, isSupport: true } })
    })
    await heading(t('nav.orders'))
    expect(names(bar())).toEqual([
      t('nav.dashboard'),
      t('nav.orders'),
      t('nav.inventory'),
      t('nav.menu'),
    ])
  })

  it('gives way to the full menu, which closes on a choice and gives the focus back', async () => {
    renderApp('/orders')
    await heading(t('nav.orders'))
    fireEvent.click(button(t('nav.openMenu')))

    const drawer = screen.getByRole('dialog', { name: t('nav.main') })
    // No link is there twice.
    expect(bar()).toBeNull()
    expect(within(drawer).getAllByRole('link')).toHaveLength(10)

    fireEvent.click(button(t('nav.closeMenu')))
    expect(screen.queryByRole('dialog', { name: t('nav.main') })).not.toBeInTheDocument()
    expect(button(t('nav.openMenu'))).toHaveFocus()

    fireEvent.click(button(t('nav.openMenu')))
    fireEvent.click(screen.getByRole('link', { name: t('nav.customers') }))
    const title = await heading(t('nav.customers'))
    expect(screen.queryByRole('dialog', { name: t('nav.main') })).not.toBeInTheDocument()
    await waitFor(() => expect(title).toHaveFocus())
  })
})

describe('going to another page', () => {
  it('names it in the browser tab and puts the focus on its heading', async () => {
    renderApp('/orders')
    const first = await heading(t('nav.orders'))
    await waitFor(() => expect(document.title).toBe(`${t('nav.orders')} · Senic POS`))
    expect(first).not.toHaveFocus()

    fireEvent.click(screen.getByRole('link', { name: t('nav.reports') }))
    const next = await heading(t('nav.reports'))
    await waitFor(() => expect(next).toHaveFocus())
    await waitFor(() => expect(document.title).toBe(`${t('nav.reports')} · Senic POS`))
  })

  it('names a page that is closed to the user by what it says', async () => {
    renderApp('/reports', 'Cashier')
    await heading(t('forbidden.title'))
    await waitFor(() => expect(document.title).toBe(`${t('forbidden.title')} · Senic POS`))
  })

  it('has a way past the menu as the first stop of the keyboard', async () => {
    renderApp('/orders')
    await heading(t('nav.orders'))
    const skip = screen.getByRole('link', { name: t('nav.skip') })
    expect(document.querySelector('a, button, input, select')).toBe(skip)
    fireEvent.click(skip)
    expect(screen.getByRole('main')).toHaveFocus()
  })
})

describe('the user menu', () => {
  it('stays open for the language and the theme, and closes with Esc', async () => {
    renderApp('/orders')
    await heading(t('nav.orders'))
    openUserMenu()
    expect(button(t('topbar.userMenu'))).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('user@shop.test')).toBeInTheDocument()

    fireEvent.click(button(t('topbar.switchToDark')))
    expect(document.documentElement.dataset.theme).toBe('dark')
    fireEvent.click(button(t('topbar.switchLanguage')))
    expect(await screen.findByRole('button', { name: 'Switch to light mode' })).toBeInTheDocument()

    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
    expect(button('User menu')).toHaveFocus()
  })

  it('offers the backup file to those who sell, and only to them', async () => {
    renderApp('/orders', 'Viewer')
    await heading(t('nav.orders'))
    openUserMenu()
    expect(button(t('account.changePassword'))).toBeInTheDocument()
    expect(screen.queryByText(t('offline.restore.hint'))).not.toBeInTheDocument()
  })

  it('has neither password nor backup file for a support session', async () => {
    renderApp('/orders')
    await heading(t('nav.orders'))
    act(() => {
      const { user } = useAuthStore.getState()
      useAuthStore.setState({ user: { ...user!, isSupport: true } })
    })
    openUserMenu()
    expect(button(t('topbar.logout'))).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: t('account.changePassword') }),
    ).not.toBeInTheDocument()
    expect(screen.queryByText(t('offline.restore.hint'))).not.toBeInTheDocument()
  })

  it('asks before signing out with something in the cart, and empties it only then', async () => {
    renderApp('/orders')
    await heading(t('nav.orders'))
    act(() => {
      useCartStore.getState().addItem(testItem())
      useCartStore.getState().addItem(testItem())
    })

    openUserMenu()
    fireEvent.click(button(t('topbar.logout')))
    const dialog = within(screen.getByRole('dialog', { name: t('pos.signOut.title') }))
    expect(dialog.getByText(t('pos.signOut.cart', { count: 2 }))).toBeInTheDocument()

    fireEvent.click(dialog.getByRole('button', { name: t('pos.signOut.stay') }))
    expect(useAuthStore.getState().status).toBe('authenticated')
    expect(useCartStore.getState().lines).toHaveLength(1)

    openUserMenu()
    fireEvent.click(button(t('topbar.logout')))
    fireEvent.click(dialog.getByRole('button', { name: t('pos.signOut.confirm') }))
    await waitFor(() => expect(useAuthStore.getState().status).toBe('anonymous'))
    expect(useCartStore.getState().lines).toHaveLength(0)
  })
})

describe('the status in the top bar', () => {
  it('says that the device is offline, never that it is online', async () => {
    renderApp('/orders')
    await heading(t('nav.orders'))
    expect(screen.queryByText(t('offline.badge'))).not.toBeInTheDocument()

    act(() => useNetworkStore.setState({ online: false }))
    expect(await screen.findByText(t('offline.badge'))).toBeInTheDocument()
    expect(screen.getByText(t('layout.offlineSelling'))).toHaveAttribute('role', 'status')

    act(() => useNetworkStore.setState({ online: true }))
    expect(screen.queryByText(t('offline.badge'))).not.toBeInTheDocument()
    expect(screen.getByText(t('layout.backOnline'))).toHaveAttribute('role', 'status')
  })

  it('does not tell a viewer to go on selling', async () => {
    renderApp('/orders', 'Viewer')
    await heading(t('nav.orders'))
    act(() => useNetworkStore.setState({ online: false }))
    expect(await screen.findByText(t('layout.offline'))).toBeInTheDocument()
  })
})

describe('the plan of the shop', () => {
  const enforced: Subscription = { ...plan, enforced: true, daysUntilExpiry: 90 }

  it('leaves a page it does not include in the menu, locked, and the page says why', async () => {
    mockSubscription.current = { ...enforced, features: [] }
    renderApp('/orders')
    await heading(t('nav.orders'))
    const link = await screen.findByRole('link', {
      name: `${t('nav.audit')} (${t('plan.locked')})`,
    })
    fireEvent.click(link)

    await heading(t('nav.audit'))
    expect(screen.getByText(t('plan.notIncluded'))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: t('plan.view') })).toHaveAttribute(
      'href',
      '/subscription',
    )
  })

  it('is mentioned to an owner when it ends soon, and not to a viewer', async () => {
    mockSubscription.current = { ...enforced, daysUntilExpiry: 12 }
    const notice = t('subscription.endingSoon', { count: 12 })
    renderApp('/orders', 'Owner')
    expect(
      await screen.findByRole('link', { name: `${notice} ${t('plan.view')}` }),
    ).toHaveAttribute('href', '/subscription')

    act(() => {
      const { user } = useAuthStore.getState()
      useAuthStore.setState({ user: { ...user!, role: 'Viewer' } })
    })
    expect(screen.queryByRole('link', { name: new RegExp(t('plan.view')) })).not.toBeInTheDocument()
  })

  it('is worth a notice only when it is enforced and ending, overdue or stopped', () => {
    const of = (changes: Partial<Subscription>) => planNotice({ ...enforced, ...changes }, t)
    expect(planNotice(undefined, t)).toBeNull()
    expect(planNotice(null, t)).toBeNull()
    expect(of({})).toBeNull()
    expect(of({ daysUntilExpiry: null })).toBeNull()
    expect(of({ daysUntilExpiry: 15 })).toBeNull()
    expect(of({ daysUntilExpiry: 14 })).toBe(t('subscription.endingSoon', { count: 14 }))
    expect(of({ daysUntilExpiry: 3, enforced: false })).toBeNull()
    expect(of({ daysUntilExpiry: -1 })).toBe(t('subscription.ended'))
    expect(of({ status: 'PastDue' })).toBe(t('subscription.pastDue'))
    expect(of({ status: 'Suspended', mayWork: false })).toBe(t('subscription.blockedBy.Suspended'))
    expect(of({ mayWork: false })).toBe(t('subscription.blocked'))
  })
})

describe('the letters for a person', () => {
  it('are the first of two names, without a Thai vowel in front', () => {
    expect(initials('สมชาย ใจดี')).toBe('สจ')
    expect(initials('เจ้าของร้าน')).toBe('จ')
    expect(initials('  senic support team ')).toBe('SS')
    expect(initials('')).toBe('')
  })
})
