import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import i18n from '@/i18n'
import type { Page } from '@/lib/paging'
import { signIn } from '@/test/render-app'
import { customersApi, LOYALTY_MAX, LOYALTY_PAGE } from './api'
import { CustomerDetail } from './components/CustomerDetail'
import type { Customer, LoyaltyTransaction } from './types'

const t = i18n.t.bind(i18n)

const customer = {
  id: 'c1',
  firstName: 'สมศรี',
  lastName: 'ใจดี',
  email: null,
  phone: null,
  address: null,
  loyaltyPoints: 1234,
} as unknown as Customer

/** A customer with `total` entries, newest first, of which the API gives the first `pageSize`. */
function historyOf(total: number) {
  return vi
    .spyOn(customersApi, 'loyaltyHistory')
    .mockImplementation((_id: string, pageSize: number): Promise<Page<LoyaltyTransaction>> => {
      const items = Array.from({ length: Math.min(total, pageSize) }, (_, i) => ({
        id: `e${i}`,
        customerId: 'c1',
        type: 'Earned',
        points: total - i,
        orderId: null,
        description: `visit ${total - i}`,
        createdAt: new Date(Date.UTC(2026, 10, 30) - i * 86_400_000).toISOString(),
      })) as LoyaltyTransaction[]
      return Promise.resolve({ items, total, page: 1, pageSize })
    })
}

function open() {
  signIn('Owner')
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <CustomerDetail customer={customer} />
    </QueryClientProvider>,
  )
  return screen.getByRole('region', { name: t('customers.history') })
}

afterEach(() => vi.restoreAllMocks())

describe('a customer’s points history', () => {
  it('asks for the newest entries only, and says nothing more when that is all of them', async () => {
    const history = historyOf(3)
    const section = open()

    expect(await within(section).findByText('visit 3')).toBeInTheDocument()
    expect(history).toHaveBeenCalledExactlyOnceWith('c1', LOYALTY_PAGE)
    expect(within(section).getAllByRole('listitem')).toHaveLength(3)
    expect(
      within(section).queryByRole('button', { name: t('customers.historyMore') }),
    ).not.toBeInTheDocument()
  })

  it('says how many there are when there are more, and shows more when asked', async () => {
    const history = historyOf(120)
    const section = open()

    await within(section).findByText('visit 120')
    expect(within(section).getAllByRole('listitem')).toHaveLength(LOYALTY_PAGE)
    expect(
      within(section).getByText(t('customers.historyShown', { shown: '50', total: '120' })),
    ).toBeInTheDocument()

    fireEvent.click(within(section).getByRole('button', { name: t('customers.historyMore') }))

    await waitFor(() => expect(within(section).getAllByRole('listitem')).toHaveLength(100))
    expect(history).toHaveBeenLastCalledWith('c1', 100)
    // The entries already on screen stayed while the rest loaded.
    expect(within(section).getByText('visit 120')).toBeInTheDocument()
  })

  it('stops offering more at what the API gives in one answer, and still says the total', async () => {
    historyOf(1000)
    const section = open()
    await within(section).findByText('visit 1000')

    for (let shown = LOYALTY_PAGE; shown < LOYALTY_MAX; shown += LOYALTY_PAGE) {
      fireEvent.click(within(section).getByRole('button', { name: t('customers.historyMore') }))
      await waitFor(() =>
        expect(within(section).getAllByRole('listitem')).toHaveLength(shown + LOYALTY_PAGE),
      )
    }

    expect(
      within(section).queryByRole('button', { name: t('customers.historyMore') }),
    ).not.toBeInTheDocument()
    expect(
      within(section).getByText(t('customers.historyShown', { shown: '200', total: '1,000' })),
    ).toBeInTheDocument()
  })
})
