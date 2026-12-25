import { QueryClient } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { AxiosError, type AxiosResponse } from 'axios'
import { DEFAULT_SHOP_SETTINGS } from '@/features/shop/api'
import i18n from '@/i18n'
import { api } from '@/lib/api'
import { queryClient } from '@/lib/query-client'
import { mockShopSettings } from '@/mocks/mock-data'
import { useNetworkStore } from '@/stores/network'
import { renderApp } from '@/test/render-app'
import { cart, chooseCustomer, openPayment, pay, recordButton, scan, tillBox } from '@/test/till'
import { useCartStore } from './cart-store'
import { offlineDb } from './offline/db'
import { useOrderQueue } from './offline/queue'
import { resetTill, useTillStore } from './till-store'

// The payment step and what surrounds it, against the mock API: "น้ำดื่ม 600 มล." costs ฿10.

const t = i18n.t.bind(i18n)
const WATER = '8850000000001'

/** The bodies of the sales that were sent. */
function sentSales() {
  const post = vi.spyOn(api, 'post')
  return () => post.mock.calls.filter(([url]) => url === '/orders').map(([, body]) => body)
}
const result = async () =>
  within(await screen.findByRole('dialog', { name: t('pos.orderCreated') }))

async function openWithWater(pieces = 1) {
  renderApp('/pos', 'Cashier')
  for (let n = 0; n < pieces; n++) await scan(WATER)
  await waitFor(() => expect(useCartStore.getState().lines[0]?.quantity).toBe(pieces))
}

beforeEach(() => {
  queryClient.clear()
  useCartStore.getState().reset()
  resetTill()
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  useNetworkStore.setState({ online: true })
  useOrderQueue.setState({ orders: [] })
  mockShopSettings.current = { ...DEFAULT_SHOP_SETTINGS }
  for (const order of await offlineDb.listOrders('t1')) {
    await offlineDb.deleteOrder(order.clientOrderId)
  }
})

describe('cash received', () => {
  it('gives the change on the screen, and neither goes to the server nor on the bill', async () => {
    const sent = sentSales()
    await openWithWater(3)
    const step = await openPayment()
    fireEvent.change(step.getByLabelText(t('pos.pay.received')), { target: { value: '100' } })
    expect(step.getByText(t('pos.pay.change')).closest('p')).toHaveTextContent('฿70.00')

    fireEvent.click(recordButton(step))
    expect((await result()).getByText('฿70.00')).toBeInTheDocument()

    expect(sent()).toHaveLength(1)
    expect(JSON.stringify(sent()[0])).not.toMatch(/100|70|cash_?received|change|received/)
    expect(JSON.stringify(useTillStore.getState().lastBill)).not.toMatch(/received(?!At)|change/i)
  })

  it('may be left empty, but not be less than the total', async () => {
    await openWithWater(3)
    const step = await openPayment()
    expect(recordButton(step)).toBeEnabled()

    const received = step.getByLabelText(t('pos.pay.received'))
    fireEvent.change(received, { target: { value: '20' } })
    expect(step.getByText(t('pos.pay.short', { amount: '฿10.00' }))).toBeInTheDocument()
    expect(recordButton(step)).toBeDisabled()

    fireEvent.click(step.getByRole('button', { name: t('pos.pay.exact') }))
    expect(recordButton(step)).toBeEnabled()
  })

  it('is not asked for another method, whose note says that nothing was checked', async () => {
    const sent = sentSales()
    await openWithWater()
    const step = await openPayment()
    fireEvent.click(step.getByRole('radio', { name: t('payment.BankTransfer') }))
    expect(step.queryByLabelText(t('pos.pay.received'))).not.toBeInTheDocument()
    expect(step.getByText(t('pos.pay.note.BankTransfer'))).toBeInTheDocument()

    fireEvent.click(recordButton(step))
    await result()
    expect(sent()).toMatchObject([{ paymentMethod: 'BankTransfer' }])
  })

  it.each([true, false])(
    'gives no change when the method was changed after cash was typed (online: %s)',
    async (online) => {
      await openWithWater()
      if (!online) {
        act(() => useNetworkStore.setState({ online: false }))
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      }
      const step = await openPayment()
      fireEvent.change(step.getByLabelText(t('pos.pay.received')), { target: { value: '100' } })
      fireEvent.click(step.getByRole('radio', { name: t('payment.QRCode') }))
      fireEvent.click(recordButton(step))
      const done = within(
        await screen.findByRole('dialog', {
          name: t(online ? 'pos.orderCreated' : 'offline.savedTitle'),
        }),
      )
      expect(done.getByText(t('payment.QRCode'))).toBeInTheDocument()
      expect(done.queryByText(t('pos.pay.change'))).not.toBeInTheDocument()
      expect(done.queryByText(t('pos.pay.changeEstimate'))).not.toBeInTheDocument()
      expect(done.queryByText('฿90.00')).not.toBeInTheDocument()
    },
  )
})

describe('recording a sale', () => {
  it('makes one bill of two presses', async () => {
    const sent = sentSales()
    await openWithWater()
    const record = recordButton(await openPayment())
    act(() => {
      record.click()
      record.click()
    })
    await result()
    expect(sent()).toHaveLength(1)
  })

  it('makes the reports ask again, as well as stock and dashboard', async () => {
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries')
    await openWithWater()
    await pay()
    await result()
    const refreshed = () => invalidate.mock.calls.map(([filter]) => filter?.queryKey?.[0])
    await waitFor(() =>
      expect(refreshed()).toEqual(expect.arrayContaining(['inventory', 'dashboard', 'reports'])),
    )
  })

  it('is not done by Enter, and F9 does it only in a press of its own', async () => {
    const sent = sentSales()
    await openWithWater()
    await waitFor(() =>
      expect(cart().getByRole('button', { name: t('pos.checkout') })).toBeEnabled(),
    )
    fireEvent.keyDown(document.body, { key: 'F9' })
    const step = await screen.findByRole('dialog', { name: t('pos.pay.title') })
    // The key is still down: it repeats.
    fireEvent.keyDown(document.body, { key: 'F9', repeat: true })
    fireEvent.keyDown(document.activeElement ?? step, { key: 'Enter' })
    expect(useTillStore.getState().phase).toBe('paying')
    expect(sent()).toHaveLength(0)

    fireEvent.keyDown(document.body, { key: 'F9' })
    await result()
    expect(sent()).toHaveLength(1)
  })

  it('goes back to the cart with everything in it', async () => {
    await openWithWater(2)
    const step = await openPayment()
    fireEvent.click(step.getByRole('button', { name: t('pos.pay.back') }))
    await waitFor(() => expect(useTillStore.getState().phase).toBe('selling'))
    expect(useCartStore.getState().lines[0].quantity).toBe(2)
  })

  it('is saved on this device without a network, without a number or anything to print', async () => {
    await openWithWater()
    act(() => useNetworkStore.setState({ online: false }))
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await pay()
    const saved = within(await screen.findByRole('dialog', { name: t('offline.savedTitle') }))
    expect(saved.getByText(t('pos.pay.noReceiptYet'))).toBeInTheDocument()
    expect(saved.queryByText(t('pos.orderNumber'))).not.toBeInTheDocument()
    expect(saved.queryByRole('button', { name: t('receipt.print') })).not.toBeInTheDocument()
  })
})

describe('a total that is not what the server works out', () => {
  /** The same mock item for every test, put back as it was. */
  async function changeWater(changes: { price?: number; isActive?: boolean }) {
    const [water] = (await api.get('/inventory', { params: { search: WATER } })).data
    await api.put(`/inventory/${water.id}`, { ...water, ...changes })
  }
  afterEach(() => changeWater({ price: 10, isActive: true }))

  const confirmButton = (step: Awaited<ReturnType<typeof openPayment>>, total: string) =>
    step.findByRole('button', { name: t('pos.pay.confirmTotal', { total }) })

  it('shows the old and the new total, and records only when it is confirmed', async () => {
    const sent = sentSales()
    await openWithWater(2)
    const step = await openPayment()
    fireEvent.change(step.getByLabelText(t('pos.pay.received')), { target: { value: '100' } })
    await changeWater({ price: 12 })
    fireEvent.click(recordButton(step))

    const confirm = await confirmButton(step, '฿24.00')
    const alert = within(step.getByText(i18n.t('errors.sale_total_changed')).closest('div')!)
    expect(alert.getByText(t('pos.pay.oldTotal')).closest('div')).toHaveTextContent('฿20.00')
    expect(alert.getByText(t('pos.pay.changedTotal')).closest('div')).toHaveTextContent('฿24.00')
    expect(alert.getByText(t('pos.pay.refusedTotal'))).toBeInTheDocument()
    // The change goes by the new total, and the focus is not on the button that records.
    expect(step.getByText(t('pos.pay.change')).closest('p')).toHaveTextContent('฿76.00')
    expect(step.getByRole('button', { name: t('pos.pay.back') })).toHaveFocus()
    expect(useTillStore.getState().phase).toBe('paying')

    fireEvent.click(confirm)
    const done = await result()
    expect(done.getByText('฿76.00')).toBeInTheDocument()
    expect(done.queryByText(/ราคาสินค้าเปลี่ยนก่อนบันทึก/)).not.toBeInTheDocument()
    expect(sent()).toMatchObject([{ expectedNetAmount: 20 }, { expectedNetAmount: 24 }])
    expect(useTillStore.getState().lastBill?.netAmount).toBe(24)
  })

  it('takes the word of the server when the new prices cannot be loaded', async () => {
    const sent = sentSales()
    await openWithWater()
    const step = await openPayment()
    await changeWater({ price: 12 })
    const { get } = api
    vi.spyOn(api, 'get').mockImplementation((url, ...rest) =>
      url === '/inventory' ? Promise.reject(new AxiosError('down')) : get(url, ...rest),
    )
    fireEvent.click(recordButton(step))

    fireEvent.click(await confirmButton(step, '฿12.00'))
    await result()
    expect(sent()).toMatchObject([{ expectedNetAmount: 10 }, { expectedNetAmount: 12 }])
    vi.restoreAllMocks()
  })

  it('loads the settings of the shop as well: the VAT may be what has changed', async () => {
    await openWithWater()
    const step = await openPayment()
    mockShopSettings.current = {
      ...DEFAULT_SHOP_SETTINGS,
      vatMode: 'Exclusive',
      vatRatePercent: 7,
    }
    fireEvent.click(recordButton(step))
    fireEvent.click(await confirmButton(step, '฿10.70'))
    await result()
    expect(useTillStore.getState().lastBill).toMatchObject({ netAmount: 10.7, taxAmount: 0.7 })
  })

  it('goes back to the cart when an item was closed for sale', async () => {
    const sent = sentSales()
    await openWithWater()
    await scan('8850000000002')
    await waitFor(() => expect(useCartStore.getState().lines).toHaveLength(2))
    const step = await openPayment()
    await changeWater({ isActive: false })
    fireEvent.click(recordButton(step))

    expect(await step.findByText('น้ำดื่ม 600 มล. ปิดการขายแล้ว')).toBeInTheDocument()
    expect(step.getByText(t('pos.pay.refusedClosed'))).toBeInTheDocument()
    await waitFor(() => expect(useCartStore.getState().lines).toHaveLength(1))
    expect(recordButton(step)).toBeDisabled()
    fireEvent.keyDown(document.body, { key: 'F9' })
    expect(useTillStore.getState().phase).toBe('paying')

    fireEvent.click(step.getByRole('button', { name: t('pos.pay.back') }))
    fireEvent.click(recordButton(await openPayment()))
    await result()
    expect(sent()).toHaveLength(2)
  })
})

describe('a bill that uses points', () => {
  /** Three waters for ฿30, ten points off. */
  async function openWithPoints() {
    mockShopSettings.current = { ...DEFAULT_SHOP_SETTINGS, pointValueBaht: 1 }
    await openWithWater(3)
    await chooseCustomer('สมชาย ใจดี')
    fireEvent.click(await cart().findByRole('button', { name: t('pos.bill.usePoints') }))
    fireEvent.change(cart().getByLabelText(t('pos.usePoints')), { target: { value: '10' } })
    return openPayment()
  }

  it('says why it was refused when it is sent again after no answer', async () => {
    const step = await openWithPoints()
    const refuse = (status: number, data: object) =>
      new AxiosError('', '', undefined, null, { status, data } as AxiosResponse)
    vi.spyOn(api, 'post')
      .mockRejectedValueOnce(refuse(500, {}))
      .mockRejectedValueOnce(
        refuse(409, { status: 409, code: 'not_enough_points', params: { balance: 3 } }),
      )
    fireEvent.click(recordButton(step))
    fireEvent.click(await step.findByRole('button', { name: t('pos.tryAgain') }))

    expect(await step.findByText(/แต้มไม่พอ ลูกค้ามี 3 แต้ม/)).toBeInTheDocument()
    expect(step.getByText(t('pos.pay.refused'))).toBeInTheDocument()
    expect(useTillStore.getState().phase).toBe('paying')
    expect(useCartStore.getState().lines).toHaveLength(1)
  })

  it('is not recorded with another total when its points are lost in the payment step', async () => {
    const sent = sentSales()
    const step = await openWithPoints()
    const before = recordButton(step).textContent
    expect(before).not.toContain('฿30.00')

    act(() => useNetworkStore.setState({ online: false }))
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    expect(step.getByText(t('pos.usePointsOffline'))).toBeInTheDocument()
    expect(step.getByText(t('pos.pay.newTotal', { total: '฿30.00' }))).toBeInTheDocument()
    expect(recordButton(step)).toBeDisabled()
    fireEvent.keyDown(document.body, { key: 'F9' })
    expect(useTillStore.getState().phase).toBe('paying')
    expect(await offlineDb.listOrders('t1')).toEqual([])

    // Once the cashier has seen the new total in the cart, the sale goes on.
    fireEvent.click(step.getByRole('button', { name: t('pos.pay.back') }))
    fireEvent.click(recordButton(await openPayment()))
    await screen.findByRole('dialog', { name: t('offline.savedTitle') })
    expect(sent()).toHaveLength(0)
    expect((await offlineDb.listOrders('t1'))[0]).toMatchObject({
      request: { pointsRedeemed: 0 },
      summary: { total: 30 },
    })
  })
})

describe('the last bill', () => {
  it('can be printed again from the empty cart', async () => {
    window.print = vi.fn()
    await openWithWater()
    await pay()
    fireEvent.click((await result()).getByRole('button', { name: t('pos.newSale') }))

    const { orderNumber } = useTillStore.getState().lastBill!
    expect(cart().getByText(t('pos.bill.last', { number: orderNumber }))).toBeInTheDocument()
    fireEvent.click(cart().getByRole('button', { name: t('receipt.print') }))
    await waitFor(() => expect(window.print).toHaveBeenCalledOnce())
  })
})

describe('the customer of the bill', () => {
  it('is found by name, shown in the cart and in the payment step, and can be taken off', async () => {
    const sent = sentSales()
    await openWithWater()
    await chooseCustomer('สมชาย ใจดี')
    let step = await openPayment()
    expect(step.getByText(t('pos.pay.customer', { name: 'สมชาย ใจดี' }))).toBeInTheDocument()
    fireEvent.click(step.getByRole('button', { name: t('pos.pay.back') }))

    fireEvent.click(cart().getByRole('button', { name: t('pos.bill.changeCustomerNamed') }))
    const picker = within(await screen.findByRole('dialog', { name: t('pos.bill.chooseCustomer') }))
    fireEvent.click(picker.getByRole('button', { name: t('pos.walkIn') }))
    expect(cart().getByText(t('pos.walkIn'))).toBeInTheDocument()

    step = await openPayment()
    fireEvent.click(recordButton(step))
    await result()
    expect(sent()).toMatchObject([{ customerId: null }])
  })
})

describe('the products', () => {
  it('are on screen before anything is typed, without their cost, and narrow by category', async () => {
    renderApp('/pos', 'Cashier')
    const list = within(await screen.findByRole('region', { name: t('pos.grid.title') }))
    const water = await list.findByRole('button', { name: /น้ำดื่ม 600 มล\./ })
    expect(water).toHaveTextContent('฿10.00')
    expect(water).not.toHaveTextContent('฿6')
    const all = list.getAllByRole('button').length

    const categories = within(screen.getByRole('group', { name: t('pos.grid.categories') }))
    fireEvent.click(categories.getByRole('button', { name: 'ขนม' }))
    const shown = within(screen.getByRole('region', { name: t('pos.grid.title') }))
    expect(shown.getAllByRole('button').length).toBeLessThan(all)
    expect(shown.queryByRole('button', { name: /น้ำดื่ม/ })).not.toBeInTheDocument()
  })

  it('are not added by Enter when the text is only a part of a name', async () => {
    renderApp('/pos', 'Cashier')
    await scan('กาแฟ')
    expect(await screen.findByRole('button', { name: /กาแฟกระป๋อง/ })).toBeInTheDocument()
    expect(await tillBox()).toHaveValue('กาแฟ')
    expect(useCartStore.getState().lines).toEqual([])
  })
})

describe('the cart on a phone', () => {
  beforeEach(() =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: /\(width </.test(query),
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  )

  it('is a bar with the total, which opens the cart and takes the payment', async () => {
    renderApp('/pos', 'Cashier')
    await scan(WATER)
    const open = await screen.findByRole('button', {
      name: t('pos.bill.open', { count: 1, total: '฿10.00' }),
    })
    // The cart is not on the page a second time.
    expect(screen.queryByRole('region', { name: t('pos.cart') })).not.toBeInTheDocument()

    fireEvent.click(open)
    const sheet = within(await screen.findByRole('dialog'))
    expect(sheet.getByText('น้ำดื่ม 600 มล.')).toBeInTheDocument()
    const checkout = sheet.getByRole('button', { name: t('pos.checkout') })
    await waitFor(() => expect(checkout).toBeEnabled())
    fireEvent.click(checkout)
    expect(await screen.findByRole('dialog', { name: t('pos.pay.title') })).toBeInTheDocument()
  })
})
