import { fireEvent, screen, within } from '@testing-library/react'
import i18n from '@/i18n'
import { renderApp } from '@/test/render-app'

/** Where the menu leads; null when there is no menu. */
const navLinks = () => {
  const menu = screen.queryByRole('navigation', { name: i18n.t('nav.main') })
  if (!menu) return null
  return within(menu)
    .getAllByRole('link')
    .map((link) => link.getAttribute('href'))
}

describe('routing', () => {
  it('sends anonymous visitors to the login page and remembers where they were going', async () => {
    const router = renderApp('/inventory?lowStock=true', null)

    expect(await screen.findByRole('form', { name: i18n.t('auth.title') })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/auth/login')
    expect(new URLSearchParams(router.state.location.search).get('returnUrl')).toBe(
      '/inventory?lowStock=true',
    )
  })

  it('waits for the session check instead of redirecting while auth is loading', async () => {
    const router = renderApp('/inventory', 'loading')

    // Let the lazy route finish loading so a redirect would have happened by now.
    await vi.waitFor(() => expect(router.state.initialized).toBe(true))

    expect(screen.getByRole('status', { name: i18n.t('common.loading') })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/inventory')
  })

  it('returns a signed-in user from the login page to the requested page', async () => {
    const router = renderApp('/auth/login?returnUrl=%2Fcustomers')

    await screen.findByRole('heading', { name: i18n.t('nav.customers') })
    expect(router.state.location.pathname).toBe('/customers')
  })

  it('ignores a returnUrl that points to another site', async () => {
    const router = renderApp('/auth/login?returnUrl=%2F%2Fevil.example')

    await screen.findByRole('heading', { name: i18n.t('nav.dashboard') })
    expect(router.state.location.pathname).toBe('/dashboard')
  })

  it('shows an owner every menu item and opens the dashboard by default', async () => {
    const router = renderApp('/')

    await screen.findByRole('heading', { name: i18n.t('nav.dashboard') })
    expect(router.state.location.pathname).toBe('/dashboard')
    expect(navLinks()).toEqual([
      '/dashboard',
      '/pos',
      '/orders',
      '/reports',
      '/inventory',
      '/customers',
      '/users',
      '/audit',
      '/settings',
      '/subscription',
    ])
  })

  it('offers a cashier no other page than the till and blocks the pages themselves', async () => {
    const router = renderApp('/inventory', 'Cashier')

    await screen.findByRole('heading', { name: i18n.t('forbidden.title') })
    expect(screen.queryByRole('link', { name: i18n.t('nav.inventory') })).not.toBeInTheDocument()

    // One page is no menu; the way back is on the page.
    expect(navLinks()).toBeNull()
    fireEvent.click(screen.getByRole('link', { name: i18n.t('forbidden.back') }))
    await screen.findByRole('heading', { name: i18n.t('nav.pos') })
    expect(router.state.location.pathname).toBe('/pos')
  })

  it('says so when an address has no page, instead of opening another one', async () => {
    const router = renderApp('/no-such-page', 'Viewer')

    await screen.findByRole('heading', { name: i18n.t('notFound.title') })
    expect(router.state.location.pathname).toBe('/no-such-page')
    expect(navLinks()).toContain('/orders')
    expect(screen.getByRole('link', { name: i18n.t('forbidden.back') })).toHaveAttribute(
      'href',
      '/',
    )
  })

  it('starts a cashier on the till, because the API does not show them sales figures', async () => {
    const router = renderApp('/', 'Cashier')

    await screen.findByRole('heading', { name: i18n.t('nav.pos') })
    expect(router.state.location.pathname).toBe('/pos')
    expect(navLinks()).toBeNull()
  })

  it('starts a viewer on the dashboard and keeps them out of the till', async () => {
    const router = renderApp('/', 'Viewer')

    await screen.findByRole('heading', { name: i18n.t('nav.dashboard') })
    expect(router.state.location.pathname).toBe('/dashboard')
    expect(navLinks()).toEqual(['/dashboard', '/orders', '/reports'])
  })
})
