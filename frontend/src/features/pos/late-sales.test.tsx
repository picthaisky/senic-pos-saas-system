import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { InventoryItem } from '@/features/inventory/types'
import { DEFAULT_SHOP_SETTINGS } from '@/features/shop/api'
import i18n from '@/i18n'
import { api } from '@/lib/api'
import { formatCurrency } from '@/lib/format'
import { mockAudit, mockDiscardedSales, mockLateSales, mockShopSettings } from '@/mocks/mock-data'
import { useNetworkStore } from '@/stores/network'
import { renderApp, signIn } from '@/test/render-app'
import { cart, openPayment, pay, recordButton, scan } from '@/test/till'
import { useCartStore } from './cart-store'
import { offlineDb, type QueuedOrder } from './offline/db'
import { loadQueue, syncQueue, useOrderQueue } from './offline/queue'
import { resetTill } from './till-store'
import type { Order } from './types'

// What people see of sales that came later: the queue, the bill, the stock to count, the report,
// the history; and what the shop lets its cashiers do. Against the in-memory mock API. Seed:
// "น้ำดื่ม 600 มล." costs ฿10 (barcode 8850000000001).

const t = i18n.t.bind(i18n)
const WATER = '8850000000001'
const setOnline = (online: boolean) => act(() => useNetworkStore.setState({ online }))

beforeEach(async () => {
  mockShopSettings.current = { ...DEFAULT_SHOP_SETTINGS }
  mockDiscardedSales.current = []
  localStorage.clear()
  useCartStore.getState().reset()
  resetTill()
  useNetworkStore.setState({ online: true })
  for (const order of await offlineDb.listOrders('t1')) {
    await offlineDb.deleteOrder(order.clientOrderId)
  }
  useOrderQueue.setState({ orders: [] })
})
afterEach(() => vi.restoreAllMocks())

const water = async () => (await api.get<InventoryItem>(`/inventory/barcode/${WATER}`)).data

/** A bill of so many bottles in the queue of this device, made by the signed-in user. */
async function keep(changes: Partial<QueuedOrder> = {}, quantity = 1, soldByUserId = 'u1') {
  const item = await water()
  const clientOrderId = crypto.randomUUID()
  const createdAt = new Date().toISOString()
  const total = item.price * quantity
  const order: QueuedOrder = {
    clientOrderId,
    tenantId: 't1',
    request: {
      customerId: null,
      paymentMethod: 'Cash',
      discountAmount: 0,
      notes: null,
      clientOrderId,
      offline: {
        soldAt: createdAt,
        soldByUserId,
        vatMode: 'None',
        vatRatePercent: 0,
        netAmount: total,
      },
      items: [{ inventoryItemId: item.id, quantity, discount: 0, unitPrice: item.price }],
    },
    summary: { lines: [{ name: item.name, quantity, unitPrice: item.price }], total },
    createdAt,
    status: 'pending',
    ...changes,
  }
  await offlineDb.putOrder(order)
  await loadQueue()
  return order
}

describe('throwing a refused bill away', () => {
  const failed = { status: 'failed', errorCode: 'item_not_found' } as const

  async function openDiscard(role: 'Owner' | 'Cashier' = 'Owner') {
    signIn(role)
    await keep(failed)
    renderApp('/pos', role)
    fireEvent.click(
      await screen.findByRole('button', { name: t('offline.queueButton', { count: 1 }) }),
    )
    return within(await screen.findByRole('dialog', { name: t('offline.queueTitle') }))
  }
  async function openQuestion() {
    fireEvent.click((await openDiscard()).getByRole('button', { name: t('offline.discard') }))
    return within(await screen.findByRole('dialog', { name: t('offline.discardTitle') }))
  }

  it('needs a reason, and is then in the list of the sales history', async () => {
    const question = await openQuestion()
    fireEvent.click(question.getByRole('button', { name: t('offline.discard') }))
    expect(question.getByText(t('offline.discardReasonRequired'))).toBeInTheDocument()
    expect(mockDiscardedSales.current).toEqual([])

    fireEvent.change(question.getByLabelText(new RegExp(t('offline.discardReason'))), {
      target: { value: 'คืนเงินลูกค้าแล้ว' },
    })
    fireEvent.click(question.getByRole('button', { name: t('offline.discard') }))
    expect(await screen.findByText(t('offline.discarded'))).toBeInTheDocument()
    expect(await offlineDb.listOrders('t1')).toEqual([])
  })

  it('keeps the bill and says why when the server cannot be reached', async () => {
    const question = await openQuestion()
    vi.spyOn(api, 'post').mockRejectedValue(new Error('no network'))
    fireEvent.change(question.getByLabelText(new RegExp(t('offline.discardReason'))), {
      target: { value: 'คืนเงินลูกค้าแล้ว' },
    })
    fireEvent.click(question.getByRole('button', { name: t('offline.discard') }))
    expect(await question.findByText(t('offline.discardNeedsServer'))).toBeInTheDocument()
    expect(await offlineDb.listOrders('t1')).toHaveLength(1)
  })

  it('is not offered to a cashier', async () => {
    const queue = await openDiscard('Cashier')
    expect(queue.queryByRole('button', { name: t('offline.discard') })).not.toBeInTheDocument()
    expect(queue.getByText(t('offline.askManager'))).toBeInTheDocument()
  })

  it('leaves a list that managers can open, in any plan', async () => {
    mockDiscardedSales.current = [
      {
        clientOrderId: 'd1',
        discardedAt: '2026-12-22T05:00:00Z',
        discardedByName: 'สมหญิง',
        soldAt: '2026-12-22T03:00:00Z',
        soldByName: 'วิชัย',
        paymentMethod: 'Cash',
        discountAmount: 0,
        total: 75,
        items: [{ name: 'น้ำดื่ม', quantity: 3, unitPrice: 25, discount: 0 }],
        refusalCode: 'item_not_found',
        reason: 'ลงบิลใหม่แล้ว',
      },
    ]
    renderApp('/orders')
    fireEvent.click(await screen.findByRole('button', { name: t('offline.discardedList.title') }))
    const list = within(
      await screen.findByRole('dialog', { name: t('offline.discardedList.title') }),
    )
    expect(await list.findByText(formatCurrency(75))).toBeInTheDocument()
    expect(list.getByText(t('offline.discardedList.note'))).toBeInTheDocument()
    expect(list.getByText(/ลงบิลใหม่แล้ว/)).toBeInTheDocument()
    expect(list.getByText(new RegExp(t('offline.refusals.item_not_found')))).toBeInTheDocument()
    expect(list.getByText(/วิชัย/)).toBeInTheDocument()
    expect(list.getByText(/สมหญิง/)).toBeInTheDocument()
  })

  it('is not in the sales history of a viewer', async () => {
    renderApp('/orders', 'Viewer')
    await screen.findByRole('table', { name: t('nav.orders') })
    expect(
      screen.queryByRole('button', { name: t('offline.discardedList.title') }),
    ).not.toBeInTheDocument()
  })
})

describe('a bill that came later', () => {
  const late: Partial<Order> = {
    receivedAt: '2026-12-23T03:00:00Z',
    sentByName: 'สมหญิง',
    deviceSoldAt: '2027-12-23T03:00:00Z',
    overDiscountLimitPercent: 10,
    customerMissing: true,
    tillNetAmount: 107,
  }
  async function openLate(role: 'Owner' | 'Viewer') {
    signIn(role)
    const get = api.get.bind(api)
    vi.spyOn(api, 'get').mockImplementation((async (url: string, config?: object) => {
      const answer = await get(url, config)
      if (url === '/orders') {
        const { items } = answer.data as { items: Order[] }
        const lines = items[0].items.map((line) => ({ ...line, listPrice: 99 }))
        Object.assign((answer.data as { items: Order[] }).items, [
          { ...items[0], ...late, items: lines },
        ])
      }
      return answer
    }) as typeof api.get)
    renderApp('/orders', role)
    fireEvent.click((await screen.findAllByRole('button', { name: /ดูรายละเอียด/ }))[0])
    return within(await screen.findByRole('dialog'))
  }

  it('says who sent it and when, and what in it to look at', async () => {
    const bill = await openLate('Owner')
    expect(bill.getByText(/ส่งเข้าระบบ .* โดย สมหญิง/)).toBeInTheDocument()
    expect(bill.getByText(/เวลาในเครื่องที่ขายคือ/)).toBeInTheDocument()
    expect(bill.getByText(t('orders.late.priceDiffers'))).toBeInTheDocument()
    expect(
      bill.getAllByText(t('orders.late.listPrice', { price: formatCurrency(99) })).length,
    ).toBeGreaterThan(0)
    expect(bill.getByText(t('orders.late.overLimit', { percent: '10' }))).toBeInTheDocument()
    expect(bill.getByText(t('orders.late.customerMissing'))).toBeInTheDocument()
    expect(bill.getByText(/เครื่องขายแสดงยอด ฿107.00/)).toBeInTheDocument()
  })

  it('shows the difference of the amount to managers only', async () => {
    const bill = await openLate('Viewer')
    expect(bill.getByText(t('orders.late.priceDiffers'))).toBeInTheDocument()
    expect(bill.queryByText(/เครื่องขายแสดงยอด/)).not.toBeInTheDocument()
  })
})

describe('stock below zero', () => {
  it('is the first thing to look at, and is counted in the form of the item', async () => {
    signIn()
    const { quantity } = await water()
    await keep({}, quantity + 2)
    expect(await syncQueue()).toEqual({ sent: 1, failed: 0 })
    expect((await water()).quantity).toBe(-2)

    renderApp('/dashboard')
    const attention = within(await screen.findByRole('region', { name: t('dashboard.attention') }))
    const link = await attention.findByRole('link', { name: t('dashboard.viewNegativeStock') })
    expect(attention.getAllByRole('listitem')[0]).toContainElement(link)
    expect(attention.getByText(t('dashboard.negativeStock', { number: 1 }))).toBeInTheDocument()

    fireEvent.click(link)
    const list = within(await screen.findByRole('table', { name: t('nav.inventory') }))
    await waitFor(() => expect(list.getAllByRole('row')).toHaveLength(2))
    expect(list.getByText(t('inventory.negativeLeft', { number: 2 }))).toBeInTheDocument()

    // Another field can be changed, and the stock stays what it is.
    const put = vi.spyOn(api, 'put')
    const edit = async (label: string, value: string) => {
      const { name } = await water()
      fireEvent.click(screen.getByRole('button', { name: t('inventory.editNamed', { name }) }))
      const form = within(await screen.findByRole('dialog', { name: t('inventory.editItem') }))
      expect(form.getByText(t('inventory.countHint'))).toBeInTheDocument()
      fireEvent.change(form.getByLabelText(label), { target: { value } })
      fireEvent.click(form.getByRole('button', { name: t('common.save') }))
      return form
    }
    await edit(t('inventory.price'), '11')
    await waitFor(async () => expect((await water()).price).toBe(11))
    expect(put.mock.calls[0][1]).not.toHaveProperty('quantity')
    expect((await water()).quantity).toBe(-2)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // A count replaces it; it cannot be below 0.
    const form = await edit(t('inventory.quantity'), '-1')
    expect(await form.findByText(t('validation.nonNegative'))).toBeInTheDocument()
    fireEvent.change(form.getByLabelText(t('inventory.quantity')), { target: { value: '10' } })
    fireEvent.click(form.getByRole('button', { name: t('common.save') }))
    await waitFor(async () => expect((await water()).quantity).toBe(10))
    await api.put(`/inventory/${(await water()).id}`, { price: 10, quantity: 100 })
  })
})

describe('the discount limit of cashiers', () => {
  beforeEach(() => {
    mockShopSettings.current = { ...DEFAULT_SHOP_SETTINGS, cashierMaxDiscountPercent: 10 }
  })

  async function billWithDiscount(role: 'Owner' | 'Cashier', baht: string) {
    renderApp('/pos', role)
    await scan(WATER)
    await cart().findByText(/น้ำดื่ม/)
    fireEvent.click(cart().getByRole('button', { name: t('pos.bill.addBillDiscount') }))
    fireEvent.change(cart().getByLabelText(t('pos.billDiscount')), { target: { value: baht } })
    return cart().getByRole('button', { name: t('pos.checkout') })
  }
  const over = () =>
    cart().queryByText(t('pos.bill.overDiscountLimit', { max: '฿1.00', percent: '10' }))

  it('is said beside the field, and more than that cannot be paid', async () => {
    const checkout = await billWithDiscount('Cashier', '1.01')
    expect(
      await cart().findByText(t('pos.bill.discountLimit', { max: '฿1.00', percent: '10' })),
    ).toBeInTheDocument()
    expect(over()).toBeInTheDocument()
    expect(checkout).toBeDisabled()

    // Exactly the limit is allowed.
    fireEvent.change(cart().getByLabelText(t('pos.billDiscount')), { target: { value: '1' } })
    expect(over()).not.toBeInTheDocument()
    await waitFor(() => expect(checkout).toBeEnabled())
  })

  it('counts what is taken off the lines too, also without a network', async () => {
    const checkout = await billWithDiscount('Cashier', '0.60')
    await waitFor(() => expect(checkout).toBeEnabled())
    setOnline(false)
    act(() => {
      const { lines, setLineDiscount } = useCartStore.getState()
      setLineDiscount(lines[0].inventoryItemId, 0.41)
    })
    expect(over()).toBeInTheDocument()
    expect(checkout).toBeDisabled()
  })

  it('does not hold for an owner, nor is it mentioned', async () => {
    const checkout = await billWithDiscount('Owner', '5')
    await waitFor(() => expect(checkout).toBeEnabled())
    expect(cart().queryByText(/ลดได้ไม่เกิน/)).not.toBeInTheDocument()
  })

  it('is not mentioned in a shop without one', async () => {
    mockShopSettings.current = { ...DEFAULT_SHOP_SETTINGS }
    const checkout = await billWithDiscount('Cashier', '10')
    await waitFor(() => expect(checkout).toBeEnabled())
    expect(cart().queryByText(/ลดได้ไม่เกิน/)).not.toBeInTheDocument()
  })

  it('is explained by the server when the owner has only just set it', async () => {
    mockShopSettings.current = { ...DEFAULT_SHOP_SETTINGS }
    await billWithDiscount('Cashier', '5')
    const step = await openPayment()
    mockShopSettings.current = { ...DEFAULT_SHOP_SETTINGS, cashierMaxDiscountPercent: 10 }
    fireEvent.click(recordButton(step))
    expect(
      await step.findByText(t('errors.discount_over_limit', { discount: 5, percent: 10, max: 1 })),
    ).toHaveTextContent('฿5.00')
    // The same bill would be refused again.
    await waitFor(() => expect(recordButton(step)).toBeDisabled())
  })
})

describe('my sales today', () => {
  const openMenu = () => fireEvent.click(screen.getByRole('button', { name: t('topbar.userMenu') }))
  const item = () => screen.queryByRole('button', { name: t('ownSales.title') })
  async function open() {
    openMenu()
    fireEvent.click(await screen.findByRole('button', { name: t('ownSales.title') }))
    return within(await screen.findByRole('dialog', { name: t('ownSales.title') }))
  }

  it('is what this person sold, and apart from it what still waits on this device', async () => {
    renderApp('/pos', 'Cashier')
    await scan(WATER)
    await cart().findByText(/น้ำดื่ม/)
    await pay()
    await screen.findByRole('dialog', { name: t('pos.orderCreated') })
    setOnline(false)
    await act(async () => {
      await keep({}, 3)
      await keep({}, 5, 'u2') // of a colleague
    })
    const sales = (await api.get<{ netSales: number; orders: Order[] }>('/orders/mine')).data

    const offline = await open()
    expect(offline.getByText(t('ownSales.offline'))).toBeInTheDocument()
    expect(
      offline.getByText(t('ownSales.waiting', { count: 1, amount: '฿30.00' })),
    ).toBeInTheDocument()
    expect(offline.queryByText(formatCurrency(sales.netSales))).not.toBeInTheDocument()

    vi.spyOn(api, 'post').mockRejectedValue(new Error('the queue stays'))
    setOnline(true)
    expect((await offline.findAllByText(formatCurrency(sales.netSales))).length).toBeGreaterThan(0)
    expect(offline.getByText(t('ownSales.note'))).toBeInTheDocument()
    expect(
      offline.getByRole('button', {
        name: t('ownSales.pdfNamed', { number: sales.orders[0].orderNumber }),
      }),
    ).toBeInTheDocument()
  })

  it('is hidden from cashiers when the owner says so, but not from managers', async () => {
    mockShopSettings.current = { ...DEFAULT_SHOP_SETTINGS, cashierSeesOwnSales: false }
    renderApp('/pos', 'Cashier')
    await screen.findByRole('region', { name: t('pos.cart') })
    openMenu()
    await waitFor(() => expect(item()).not.toBeInTheDocument())
  })

  it('is there for a manager all the same', async () => {
    mockShopSettings.current = { ...DEFAULT_SHOP_SETTINGS, cashierSeesOwnSales: false }
    renderApp('/pos', 'Owner')
    await screen.findByRole('region', { name: t('pos.cart') })
    openMenu()
    expect(await screen.findByRole('button', { name: t('ownSales.title') })).toBeInTheDocument()
  })

  it('is not offered with an API from before it, nor to a viewer', async () => {
    const { cashierSeesOwnSales: _, ...older } = DEFAULT_SHOP_SETTINGS
    mockShopSettings.current = older
    renderApp('/pos', 'Cashier')
    await screen.findByRole('region', { name: t('pos.cart') })
    openMenu()
    await waitFor(() => expect(item()).not.toBeInTheDocument())
  })
})

describe('the settings for cashiers', () => {
  it('are saved with the rest', async () => {
    renderApp('/settings')
    const limit = await screen.findByLabelText(t('settings.cashierMaxDiscount'))
    expect(limit).toHaveValue('100')
    expect(screen.getByText(t('settings.cashierMaxDiscountOff'))).toBeInTheDocument()
    fireEvent.change(limit, { target: { value: '101' } })
    fireEvent.click(screen.getByRole('button', { name: t('common.save') }))
    expect(await screen.findByText(t('settings.rateTooHigh'))).toBeInTheDocument()

    fireEvent.change(limit, { target: { value: '12.5' } })
    expect(
      await screen.findByText(t('settings.cashierMaxDiscountExample', { amount: '฿125.00' })),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: /ให้พนักงานขายดูยอดขาย/ }))
    fireEvent.click(screen.getByRole('button', { name: t('common.save') }))
    expect(await screen.findByText(t('settings.saved'))).toBeInTheDocument()
    expect(mockShopSettings.current).toMatchObject({
      cashierMaxDiscountPercent: 12.5,
      cashierSeesOwnSales: false,
    })
  })
})

describe('late bills in the report', () => {
  const none = { orderCount: 0, netSales: 0, taxAmount: 0 }
  afterEach(() => {
    mockLateSales.current = {
      orderCount: 0,
      netSales: 0,
      afterMonthEnd: none,
      cancelledAfterMonthEnd: none,
    }
  })
  const section = () => screen.findByRole('region', { name: t('reports.late.title') })

  it('are named with those that came after the end of their month', async () => {
    mockLateSales.current = {
      orderCount: 3,
      netSales: 321,
      afterMonthEnd: { orderCount: 1, netSales: 107, taxAmount: 7 },
      cancelledAfterMonthEnd: { orderCount: 2, netSales: 214, taxAmount: 14 },
    }
    renderApp('/reports')
    const text = (await section()).textContent
    expect(text).toContain('รวมบิลที่ส่งหลังวันขาย 3 ใบ ฿321.00')
    expect(text).toContain('มาถึงหลังสิ้นเดือนที่ขาย 1 ใบ ยอด ฿107.00 VAT ฿7.00')
    expect(text).toContain('ถูกยกเลิกหลังสิ้นเดือนที่ขาย 2 ใบ ยอด ฿214.00 VAT ฿14.00')
    expect(text).toContain('ถ้ายื่น ภ.พ.30 ของเดือนนั้นแล้ว อาจต้องยื่นเพิ่มเติม ให้ปรึกษาผู้ทำบัญชี')
  })

  it('do not bring up the tax return while they stay in their month', async () => {
    mockLateSales.current = {
      orderCount: 1,
      netSales: 20,
      afterMonthEnd: none,
      cancelledAfterMonthEnd: none,
    }
    renderApp('/reports')
    expect(await section()).not.toHaveTextContent('ภ.พ.30')
  })

  it('are not mentioned when there are none, but the page says what it cannot see', async () => {
    renderApp('/reports')
    await screen.findByRole('region', { name: t('reports.totals') })
    expect(screen.queryByRole('region', { name: t('reports.late.title') })).not.toBeInTheDocument()
    expect(screen.getByText(t('reports.late.note'))).toBeInTheDocument()
  })

  it('comes with the discounts each person gave', async () => {
    renderApp('/reports?view=byCashier')
    const table = within(await screen.findByRole('table', { name: t('reports.views.byCashier') }))
    expect(
      table.getByRole('columnheader', { name: t('reports.givenDiscounts') }),
    ).toBeInTheDocument()
  })
})

describe('the history', () => {
  it('shows all that is known of a bill that was thrown away', async () => {
    const before = mockAudit.current
    mockAudit.current = [
      {
        id: 'x1',
        createdAt: '2026-12-22T05:00:00Z',
        userId: 'u1',
        userName: 'Somchai',
        byPlatform: false,
        action: 'Deleted',
        entityType: 'OfflineSale',
        entityId: 'd1',
        entityLabel: '2026-12-22 10:00 · 75.00',
        changes: {
          total: { old: 75, new: null },
          paymentMethod: { old: 'Cash', new: null },
          items: { old: [{ name: 'น้ำดื่ม', quantity: 3, unitPrice: 25 }], new: null },
          refusalCode: { old: 'item_not_found', new: null },
          reason: { old: null, new: 'ลงบิลใหม่แล้ว' },
        },
      },
    ]
    renderApp('/audit?type=OfflineSale')
    const row = within((await screen.findByText('2026-12-22 10:00 · 75.00')).closest('tr')!)
    expect(row.getByText(t('audit.types.OfflineSale'))).toBeInTheDocument()
    expect(row.getByText(/ลงบิลใหม่แล้ว/)).toBeInTheDocument()
    expect(row.getByText(/น้ำดื่ม × 3 \(฿25.00\)/)).toBeInTheDocument()
    expect(row.getByText(new RegExp(t('payment.Cash')))).toBeInTheDocument()
    expect(row.getByText(new RegExp(t('offline.refusals.item_not_found')))).toBeInTheDocument()
    mockAudit.current = before
  })
})
