import { fireEvent, screen, within } from '@testing-library/react'
import i18n from '@/i18n'
import { renderApp } from '@/test/render-app'

// Against the fixed history of the in-memory mock API (src/mocks/mock-data.ts).

const t = i18n.t.bind(i18n)
const rowOf = (text: string) =>
  within(within(screen.getByRole('table')).getByText(text).closest('tr')!)

describe('change history page', () => {
  it('shows who changed what, with old and new values in plain words', async () => {
    renderApp('/audit')
    await screen.findByText('ข้าวสาร 1 กก.')

    const stock = rowOf('ข้าวสาร 1 กก.')
    expect(stock.getByText('Somchai')).toBeInTheDocument()
    expect(stock.getByText(t('audit.actions.Updated'))).toBeInTheDocument()
    const quantity = within(stock.getByText(t('audit.fields.quantity')).closest('li')!)
    expect(quantity.getByText('3')).toBeInTheDocument()
    expect(quantity.getByText('20')).toBeInTheDocument()

    // Enum values and booleans are translated; a cancelled bill reads as such.
    const bill = rowOf('ORD-20261126-AB12CD34')
    expect(bill.getByText(t('audit.values.Cancelled'))).toBeInTheDocument()
    expect(bill.getByText(t('audit.fields.cancelReason')).closest('li')).toHaveTextContent(
      'คิดเงินผิด',
    )
    const user = rowOf('wichai@shop.test')
    expect(user.getByText(t('roles.Viewer'))).toBeInTheDocument()
    expect(user.getByText(t('audit.no'))).toBeInTheDocument()

    // A password change is listed, but no value is shown for it.
    const password = user.getByText(t('audit.fields.passwordHash')).closest('li')!
    expect(password).not.toHaveTextContent('***')

    // The account that made this change no longer exists.
    expect(rowOf('ลูกค้า เก่า').getByText(t('common.unknownUser'))).toBeInTheDocument()
  })

  it('shows a change of the plan by the service provider in plain words', async () => {
    renderApp('/audit')
    await screen.findByText('ข้าวสาร 1 กก.')

    const plan = rowOf('Pro')
    // Not a deleted user: the provider did it.
    expect(plan.getByText(t('audit.byPlatform'))).toBeInTheDocument()
    expect(plan.queryByText(t('common.unknownUser'))).not.toBeInTheDocument()
    expect(plan.getByText(t('audit.types.TenantEntitlement'))).toBeInTheDocument()

    // The plan's status, not a bill's, and in words.
    const status = within(
      plan.getByText(t('audit.fieldsOf.TenantEntitlement.status')).closest('li')!,
    )
    expect(status.getByText(t('subscription.statuses.Trial'))).toBeInTheDocument()
    expect(status.getByText(t('subscription.statuses.Active'))).toBeInTheDocument()

    // Limits and features by name, not as the JSON the API recorded.
    expect(
      plan.getByText(
        `${t('subscription.limitNames.max_users')} 10, ${t('subscription.limitNames.max_products')} ${t('audit.noLimit')}`,
      ),
    ).toBeInTheDocument()
    expect(plan.getByText(t('subscription.featureNames.audit_log'))).toBeInTheDocument()
    expect(plan.queryByText(/max_users|audit_log/)).not.toBeInTheDocument()

    // Its changes can be found by their kind.
    fireEvent.change(screen.getByLabelText(t('audit.filterType')), {
      target: { value: 'TenantEntitlement' },
    })
    await vi.waitFor(() => expect(screen.queryByText('ข้าวสาร 1 กก.')).not.toBeInTheDocument())
    expect(screen.getByText('Pro')).toBeInTheDocument()
  })

  it('shows a recovery link for an owner: why it was made, and that it was used', async () => {
    renderApp('/audit')
    await screen.findByText('ข้าวสาร 1 กก.')
    fireEvent.change(screen.getByLabelText(t('audit.filterType')), {
      target: { value: 'OwnerRecovery' },
    })
    await vi.waitFor(() => expect(screen.queryByText('ข้าวสาร 1 กก.')).not.toBeInTheDocument())

    const [used, made] = screen
      .getAllByText('owner@shop.test')
      .map((label) => within(label.closest('tr')!))
    expect(made.getByText(t('audit.byPlatform'))).toBeInTheDocument()
    expect(made.getByText(t('audit.types.OwnerRecovery'))).toBeInTheDocument()
    expect(made.getByText(t('audit.fields.reason'))).toBeInTheDocument()
    expect(made.getByText('เจ้าของร้านโทรมาแจ้งว่าลืมรหัสผ่าน')).toBeInTheDocument()
    expect(made.getByText(t('audit.fields.expiresAt'))).toBeInTheDocument()
    expect(used.getByText(t('audit.fields.usedAt'))).toBeInTheDocument()
    const password = used.getByText(t('audit.fields.passwordHash')).closest('li')!
    expect(password).not.toHaveTextContent('***')
  })

  it('filters by the kind of record', async () => {
    renderApp('/audit')
    await screen.findByText('ข้าวสาร 1 กก.')

    fireEvent.change(screen.getByLabelText(t('audit.filterType')), { target: { value: 'User' } })

    await vi.waitFor(() => expect(screen.queryByText('ข้าวสาร 1 กก.')).not.toBeInTheDocument())
    expect(screen.getByText('wichai@shop.test')).toBeInTheDocument()
    expect(
      screen.getByText(t('pagination.range', { from: 1, to: 1, total: 1 })),
    ).toBeInTheDocument()
  })

  it('keeps the kind of record in the address, so that a reload shows the same list', async () => {
    const router = renderApp('/audit?type=User')
    await screen.findByRole('table', { name: t('nav.audit') })
    expect(screen.getByLabelText(t('audit.filterType'))).toHaveValue('User')
    expect(screen.queryByText('ข้าวสาร 1 กก.')).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(t('audit.filterType')), { target: { value: '' } })
    expect(await screen.findByText('ข้าวสาร 1 กก.')).toBeInTheDocument()
    expect(router.state.location.search).toBe('')
  })

  it('is closed to a cashier', async () => {
    renderApp('/audit', 'Cashier')
    await screen.findByRole('heading', { name: t('forbidden.title') })
  })
})
