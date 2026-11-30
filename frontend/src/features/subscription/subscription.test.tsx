import { cleanup, screen, waitFor, within } from '@testing-library/react'
import i18n from '@/i18n'
import { formatDateTime } from '@/lib/format'
import { mockSubscription } from '@/mocks/mock-data'
import { renderApp } from '@/test/render-app'
import { nextCheck, type SubscriptionStatus } from './api'

// Against the in-memory mock API, whose subscription the tests replace.

const t = i18n.t.bind(i18n)
const original = mockSubscription.current!

afterEach(() => {
  mockSubscription.current = original
})

describe('subscription page', () => {
  it('shows the plan, status, time left, limits with usage and features, and says when the end is near', async () => {
    mockSubscription.current = { ...original, features: ['audit_log'], enforced: true }
    renderApp('/subscription')

    expect(await screen.findByRole('heading', { name: 'Pro' })).toBeInTheDocument()
    expect(screen.getByText(t('subscription.statuses.Active'))).toBeInTheDocument()
    expect(screen.getByText(t('subscription.days', { count: 10 }))).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(t('subscription.endingSoon', { count: 10 }))
    expect(screen.queryByText(t('subscription.notEnforced'))).not.toBeInTheDocument()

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
    mockSubscription.current = {
      ...original,
      validUntil: null,
      daysUntilExpiry: null,
      enforced: true,
    }
    renderApp('/subscription')

    expect(await screen.findByText(t('subscription.noEnd'))).toBeInTheDocument()
    expect(screen.queryByText(t('subscription.daysLeft'))).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says so when the paid period has ended', async () => {
    mockSubscription.current = { ...original, daysUntilExpiry: -3, enforced: true }
    renderApp('/subscription')

    expect(await screen.findByRole('alert')).toHaveTextContent(t('subscription.ended'))
  })

  it.each([null, '2099-01-31T17:00:00Z'])(
    'says that payment is overdue, and until when the shop can be used (%s)',
    async (blockAfter) => {
      mockSubscription.current = {
        ...original,
        status: 'PastDue',
        daysUntilExpiry: -3,
        blockAfter,
        enforced: true,
      }
      renderApp('/subscription')

      expect(await screen.findByRole('alert')).toHaveTextContent(
        blockAfter
          ? t('subscription.pastDueUntil', { time: formatDateTime(blockAfter) })
          : t('subscription.pastDue'),
      )
      expect(screen.getByText(t('subscription.statuses.PastDue'))).toBeInTheDocument()
      // Without a time, nothing says that the shop will stop.
      expect(screen.queryAllByText(t('subscription.blockAfter'))).toHaveLength(blockAfter ? 1 : 0)
    },
  )

  it.each(['Suspended', 'Cancelled', 'Expired'] as const)(
    'says why the shop cannot be used when its plan is %s',
    async (status) => {
      mockSubscription.current = { ...original, status, enforced: true, mayWork: false }
      renderApp('/subscription')

      expect(await screen.findByRole('alert')).toHaveTextContent(
        t(`subscription.blockedBy.${status}`),
      )
    },
  )

  it.each(['Trial', 'Active', 'PastDue'] as const)(
    'says since when the shop cannot be used once its time is over (%s)',
    async (status) => {
      // The server decides, not this device's clock: to the device, this time is yet to come.
      const blockAfter = '2099-01-31T17:00:00Z'
      mockSubscription.current = {
        ...original,
        status,
        blockAfter,
        enforced: true,
        mayWork: false,
      }
      renderApp('/subscription')

      expect(await screen.findByRole('alert')).toHaveTextContent(
        t('subscription.blockedSince', { time: formatDateTime(blockAfter) }),
      )
    },
  )

  it.each<SubscriptionStatus>(['Trial', 'Active', 'PastDue', 'Suspended', 'Cancelled', 'Expired'])(
    'warns of nothing while plans are not enforced, as during a move or a rollback (%s)',
    async (status) => {
      for (const daysUntilExpiry of [5, -3]) {
        mockSubscription.current = {
          ...original,
          status,
          daysUntilExpiry,
          blockAfter: '2020-01-31T17:00:00Z',
        }
        renderApp('/subscription')

        expect(await screen.findByText(t('subscription.notEnforced'))).toBeInTheDocument()
        // The stored plan is shown as it is, and nothing says that the shop stops or has stopped.
        expect(screen.getByText(t(`subscription.statuses.${status}`))).toBeInTheDocument()
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
        expect(screen.queryByText(t('subscription.blockAfter'))).not.toBeInTheDocument()
        cleanup()
      }
    },
  )

  it('asks the server again around the time the shop stops, until it says it has', () => {
    const now = Date.parse('2027-01-31T17:00:00Z')
    const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString()
    const plan = { ...original, enforced: true, blockAfter: at(60) }
    const minutes = (value: number | false) => (value === false ? false : value / 60_000)

    expect(minutes(nextCheck(plan, now))).toBe(55)
    expect(minutes(nextCheck({ ...plan, blockAfter: at(3) }, now))).toBe(1)
    expect(minutes(nextCheck({ ...plan, blockAfter: at(0) }, now))).toBe(1)
    // This device's clock is fast: the time has passed here, and the shop still works there.
    expect(minutes(nextCheck({ ...plan, blockAfter: at(-30) }, now))).toBe(1)
    // Longer than a browser's timer can wait.
    expect(minutes(nextCheck({ ...plan, blockAfter: at(60 * 24 * 90) }, now))).toBe(24 * 60)

    expect(nextCheck({ ...plan, mayWork: false }, now)).toBe(false)
    expect(nextCheck({ ...plan, enforced: false }, now)).toBe(false)
    expect(nextCheck({ ...plan, blockAfter: null }, now)).toBe(false)
    expect(nextCheck(null, now)).toBe(false)
    expect(nextCheck(undefined, now)).toBe(false)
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
