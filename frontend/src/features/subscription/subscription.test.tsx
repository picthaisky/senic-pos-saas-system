import { screen, waitFor, within } from '@testing-library/react'
import i18n from '@/i18n'
import { mockSubscription } from '@/mocks/mock-data'
import { renderApp } from '@/test/render-app'

// Against the in-memory mock API, whose subscription the tests replace.

const t = i18n.t.bind(i18n)
const original = mockSubscription.current!

afterEach(() => {
  mockSubscription.current = original
})

describe('subscription page', () => {
  it('shows the plan, status, time left, limits with usage and features, and says when the end is near', async () => {
    mockSubscription.current = { ...original, features: ['audit_log'] }
    renderApp('/subscription')

    expect(await screen.findByRole('heading', { name: 'Pro' })).toBeInTheDocument()
    expect(screen.getByText(t('subscription.statuses.Active'))).toBeInTheDocument()
    expect(screen.getByText(t('subscription.days', { count: 10 }))).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(t('subscription.endingSoon', { count: 10 }))

    expect(screen.getByText(t('subscription.used', { used: '3', limit: '5' }))).toBeInTheDocument()
    expect(screen.getByText(t('subscription.unlimited', { used: '120' }))).toBeInTheDocument()

    const features = within(screen.getByRole('list', { name: t('subscription.features') }))
    const audit = features.getByText(t('subscription.featureNames.audit_log')).closest('li')!
    expect(within(audit).getByText(t('subscription.included'))).toBeInTheDocument()
    const exportFeature = features
      .getByText(t('subscription.featureNames.reports_export'))
      .closest('li')!
    expect(within(exportFeature).getByText(t('subscription.notIncluded'))).toBeInTheDocument()
  })

  it('gives no warning while the end is far away, and copes with a plan that has no end', async () => {
    mockSubscription.current = { ...original, validUntil: null, daysUntilExpiry: null }
    renderApp('/subscription')

    expect(await screen.findByText(t('subscription.noEnd'))).toBeInTheDocument()
    expect(screen.queryByText(t('subscription.daysLeft'))).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says so when the paid period has ended', async () => {
    mockSubscription.current = { ...original, status: 'PastDue', daysUntilExpiry: -3 }
    renderApp('/subscription')

    expect(await screen.findByRole('alert')).toHaveTextContent(t('subscription.ended'))
    expect(screen.getByText(t('subscription.statuses.PastDue'))).toBeInTheDocument()
  })

  it('says so when the plan does not let the shop work', async () => {
    mockSubscription.current = { ...original, status: 'Suspended' }
    renderApp('/subscription')

    expect(await screen.findByRole('alert')).toHaveTextContent(t('subscription.blocked'))
  })

  it('explains when the shop has no plan on record', async () => {
    mockSubscription.current = null
    renderApp('/subscription')

    expect(await screen.findByText(t('subscription.none'))).toBeInTheDocument()
  })

  it('is closed to a cashier', async () => {
    renderApp('/subscription', 'Cashier')
    await screen.findByRole('heading', { name: t('forbidden.title') })
  })
})

describe('features of the plan', () => {
  const withoutFeatures = { ...original, features: [], enforced: true }

  it('hides what the plan leaves out once plans are enforced', async () => {
    mockSubscription.current = withoutFeatures
    renderApp('/inventory')

    expect(await screen.findByRole('heading', { name: t('nav.inventory') })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: t('inventory.addItem') })).toBeInTheDocument()
    // Once the plan has loaded.
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: t('import.open') })).not.toBeInTheDocument(),
    )
    expect(screen.queryByRole('link', { name: t('nav.audit') })).not.toBeInTheDocument()
  })

  it('hides the spreadsheet of the sales report but not the report', async () => {
    mockSubscription.current = withoutFeatures
    renderApp('/reports')

    expect(await screen.findByRole('heading', { name: t('nav.reports') })).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: t('reports.download') })).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('link', { name: t('nav.reports') })).toBeInTheDocument()
  })

  it('shows everything while plans are not enforced, whatever the plan lists', async () => {
    mockSubscription.current = { ...withoutFeatures, enforced: false }
    renderApp('/reports')

    expect(await screen.findByRole('button', { name: t('reports.download') })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: t('nav.audit') })).toBeInTheDocument()
  })

  it('shows everything when the shop has no plan on record', async () => {
    mockSubscription.current = null
    renderApp('/inventory')

    expect(await screen.findByRole('button', { name: t('import.open') })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: t('nav.audit') })).toBeInTheDocument()
  })
})
