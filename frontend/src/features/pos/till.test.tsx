import { QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  createEvent,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react'
import { PwaUpdatePrompt } from '@/components/PwaPrompt'
import { useSignOutQuestion } from '@/features/auth/sign-out'
import { shopApi } from '@/features/shop/api'
import i18n from '@/i18n'
import { queryClient } from '@/lib/query-client'
import { useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { renderApp, signIn } from '@/test/render-app'
import { openPayment, recordButton, tillBox } from '@/test/till'
import { useCartStore } from './cart-store'
import { offlineDb } from './offline/db'
import { loadQueue, useOrderQueue } from './offline/queue'
import { useTillNotices } from './scan/notices'
import { testItem } from './testing'
import { resetTill, useTillStore } from './till-store'
import { useTillSettings } from './useTillSettings'

const updateServiceWorker = vi.hoisted(() => vi.fn())
vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({ needRefresh: [true, () => {}], updateServiceWorker }),
}))

const t = i18n.t.bind(i18n)
const cart = () => useCartStore.getState()

beforeEach(() => {
  queryClient.clear()
  cart().reset()
  resetTill()
})
afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  useOrderQueue.setState({ orders: [] })
  useNetworkStore.setState({ online: true })
  localStorage.clear()
  for (const order of await offlineDb.listOrders('t1')) {
    await offlineDb.deleteOrder(order.clientOrderId)
  }
})

describe('the update of the app', () => {
  it('is offered only between two sales', () => {
    const update = () => screen.queryByRole('button', { name: t('pwa.reload') })
    render(<PwaUpdatePrompt />)
    expect(update()).toBeInTheDocument()

    act(() => void cart().addItem(testItem()))
    expect(update()).not.toBeInTheDocument()
    expect(screen.getByText(t('pwa.updateAfterSale'))).toBeInTheDocument()

    // The result of the sale is still on screen.
    act(() => {
      cart().reset()
      useTillStore.setState({ phase: 'done' })
    })
    expect(update()).not.toBeInTheDocument()

    act(() => resetTill())
    fireEvent.click(update()!)
    expect(updateServiceWorker).toHaveBeenCalled()
  })
})

describe('the question before signing out', () => {
  it('counts the pieces in the cart and the waiting sales, and knows an open bill', () => {
    signIn('Cashier')
    const { result } = renderHook(() => useSignOutQuestion())
    expect(result.current).toBeNull()

    act(() => {
      cart().addItem(testItem())
      cart().addItem(testItem())
    })
    expect(result.current).toEqual({ cartItems: 2, waitingSales: 0, unansweredBill: false })

    act(() => {
      useOrderQueue.setState({ orders: [{ clientOrderId: 'a' } as never] })
      useTillStore.setState({ phase: 'unanswered' })
    })
    expect(result.current).toEqual({ cartItems: 2, waitingSales: 1, unansweredBill: true })
  })
})

describe('the shop settings', () => {
  const settings = () =>
    renderHook(() => useTillSettings(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    }).result

  it('are waited for while the server is asked, but not for ever', async () => {
    signIn('Cashier')
    vi.useFakeTimers()
    vi.spyOn(shopApi, 'get').mockReturnValue(new Promise(() => {}))
    const result = settings()
    expect(result.current.state).toBe('loading')
    await act(() => vi.advanceTimersByTimeAsync(8_000))
    expect(result.current.state).toBe('missing')
  })

  it('are missing at once on a device that never had them and is offline', () => {
    signIn('Cashier')
    useNetworkStore.setState({ online: false })
    expect(settings().current.state).toBe('missing')
  })
})

describe('the selling screen', () => {
  const pay = () => screen.getByRole('button', { name: t('pos.checkout') })
  const barcode = '8850000000001'

  /** As a scanner types it: fast, wherever the focus is, however busy this machine is. */
  function scan(code: string) {
    const target = document.activeElement ?? document.body
    for (const [index, key] of [...code, 'Enter'].entries()) {
      const event = createEvent.keyDown(target, { key })
      Object.defineProperty(event, 'timeStamp', { value: 1_000 + index * 5 })
      fireEvent(target, event)
    }
  }
  async function openWithOneItem() {
    renderApp('/pos', 'Cashier')
    await tillBox()
    scan(barcode)
    await vi.waitFor(() => expect(cart().lines).toHaveLength(1))
    await vi.waitFor(() => expect(pay()).toBeEnabled())
  }

  it('says that a discount is too large and does not take the payment', async () => {
    await openWithOneItem()
    fireEvent.click(screen.getByRole('button', { name: t('pos.bill.addBillDiscount') }))
    const discount = screen.getByLabelText(t('pos.billDiscount'))
    fireEvent.change(discount, { target: { value: '99999' } })
    expect(discount).toHaveValue(99999)
    expect(discount).toBeInvalid()
    expect(pay()).toBeDisabled()
    // And why, beside the button.
    expect(screen.getByText(t('pos.bill.fixDiscount'))).toBeInTheDocument()
    fireEvent.change(discount, { target: { value: '1' } })
    expect(pay()).toBeEnabled()
  })

  it('asks before a bill of ฿0.00', async () => {
    await openWithOneItem()
    act(() => cart().setBillDiscount({ kind: 'percent', value: 100 }))
    fireEvent.click(recordButton(await openPayment()))
    const question = await screen.findByRole('dialog', { name: t('pos.freeBillTitle') })
    expect(useTillStore.getState().phase).toBe('paying')
    fireEvent.click(within(question).getByRole('button', { name: t('pos.freeBillRecord') }))
    expect(await screen.findByText(t('pos.orderCreated'))).toBeInTheDocument()
  })

  it('shows an unknown code until someone closes it', async () => {
    renderApp('/pos', 'Cashier')
    await tillBox()
    scan('0000000000')
    const text = t('pos.barcodeNotFound', { barcode: '0000000000' })
    expect(await screen.findByText(new RegExp(text))).toBeInTheDocument()
    expect(useTillNotices.getState().notices).toHaveLength(1)
    expect(cart().lines).toEqual([])
  })

  for (const [role, may] of [
    ['Cashier', false],
    ['Owner', true],
  ] as const) {
    it(`${may ? 'offers' : 'does not offer'} the ${role} to discard a refused sale`, async () => {
      const clientOrderId = crypto.randomUUID()
      await offlineDb.putOrder({
        clientOrderId,
        tenantId: 't1',
        request: {
          customerId: null,
          paymentMethod: 'Cash',
          discountAmount: 0,
          notes: null,
          clientOrderId,
          items: [{ inventoryItemId: 'x', quantity: 1, discount: 0 }],
        },
        summary: { lines: [{ name: 'Water', quantity: 1, unitPrice: 10 }], total: 10 },
        createdAt: new Date().toISOString(),
        status: 'failed',
        errorCode: 'insufficient_stock',
      })
      renderApp('/pos', role)
      await loadQueue()
      fireEvent.click(
        await screen.findByRole('button', { name: t('offline.queueButton', { count: 1 }) }),
      )
      const queue = within(await screen.findByRole('dialog', { name: t('offline.queueTitle') }))
      expect(await queue.findByText(/Water/)).toBeInTheDocument()
      expect(queue.queryAllByRole('button', { name: /ลบ|ทิ้ง|Discard/ })).toHaveLength(may ? 1 : 0)
      expect(queue.queryAllByText(t('offline.askManager'))).toHaveLength(may ? 0 : 1)
      expect(useAuthStore.getState().user?.role).toBe(role)
    })
  }
})
