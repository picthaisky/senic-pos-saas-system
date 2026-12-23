import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import type { InventoryItem } from '@/features/inventory/types'
import type { Bill } from './till-store'
import type { CreateOrder, DiscardSale, Order, OrderRequest } from './types'

// For tests only: a small server that can misbehave the way real ones do, and a way to open the
// till as a freshly loaded page. What a browser keeps (IndexedDB, session and local storage) and
// what the server has recorded survive a "reload"; everything in memory is gone.

export const TENANT = 't1'

export function testItem(changes: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id: 'water',
    sku: 'W-600',
    name: 'Water',
    description: null,
    barcode: '8850000000001',
    price: 10,
    cost: 6,
    quantity: 20,
    minimumStock: 1,
    category: null,
    imageUrl: null,
    isActive: true,
    createdAt: '',
    ...changes,
  }
}

type Config = InternalAxiosRequestConfig

const reply = (config: Config, status: number, data?: unknown) => {
  const response = { data, status, statusText: '', headers: {}, config }
  if (status < 400) return response
  throw new AxiosError(`status ${status}`, AxiosError.ERR_BAD_REQUEST, config, null, response)
}

/** What happens to the next requests to record a sale; the last one repeats. */
export type OrderBehaviour =
  | 'record'
  /** Recorded, but the answer never arrives. */
  | 'record-silently'
  /** Recorded, and the answer arrives after `lateMs`. */
  | 'record-late'
  /** The request never arrives and nobody says so. */
  | 'lose'
  /** Refused, or a fault; with `late` the answer arrives after `lateMs`. */
  | { status: number; code?: string; params?: Record<string, string | number>; late?: true }

export class TestServer {
  items: InventoryItem[] = [testItem()]
  /** By clientOrderId: like the real server, one bill for one id. */
  bills = new Map<string, Order>()
  /** Every request to record a sale, in order. */
  received: OrderRequest[] = []
  orders: OrderBehaviour[] = ['record']
  /** What the server's sum has on top of its own prices, such as VAT this device did not know of. */
  adds = 0
  /** What was asked to be written down as thrown away. */
  discards: DiscardSale[] = []
  /** The answer to that: 200, no answer at all, or a refusal. */
  discardAnswer: 200 | 'none' | Exclude<OrderBehaviour, string> = 200
  lateMs = 12_000
  /** Before a lookup by barcode answers. */
  lookupMs = 0
  lookupStatus = 200
  downloads = 0
  /** Between reading the items for a download and its answer. */
  downloadMs = 0

  adapter = async (config: Config) => {
    await Promise.resolve()
    const { method, url = '' } = config
    if (method === 'post' && url === '/orders') return this.#order(config)
    if (method === 'post' && url === '/orders/discarded') {
      if (this.discardAnswer === 'none') {
        throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config)
      }
      this.discards.push(JSON.parse(config.data as string) as DiscardSale)
      if (this.discardAnswer === 200) return reply(config, 200, {})
      const { status, code, params } = this.discardAnswer
      return reply(config, status, { status, code, params })
    }
    if (url.startsWith('/inventory/barcode/')) {
      if (this.lookupMs) await new Promise((done) => setTimeout(done, this.lookupMs))
      if (this.lookupStatus !== 200) return reply(config, this.lookupStatus)
      const code = decodeURIComponent(url.slice('/inventory/barcode/'.length))
      const item = this.items.find((candidate) => candidate.barcode === code)
      return item ? reply(config, 200, { ...item }) : reply(config, 404)
    }
    if (url === '/inventory') {
      this.downloads++
      const items = this.items.filter((item) => item.isActive).map((item) => ({ ...item }))
      if (this.downloadMs) await new Promise((done) => setTimeout(done, this.downloadMs))
      return reply(config, 200, { items, total: items.length, page: 1, pageSize: 200 })
    }
    if (url === '/auth/refresh') return reply(config, 401)
    if (url === '/auth/logout') return reply(config, 204)
    return reply(config, 404)
  }

  async #order(config: Config) {
    const request = JSON.parse(config.data as string) as OrderRequest
    this.received.push(request)
    const behaviour = this.orders.length > 1 ? this.orders.shift()! : this.orders[0]
    if (typeof behaviour === 'object') {
      const { status, code, params, late } = behaviour
      if (late) await new Promise((done) => setTimeout(done, this.lateMs))
      return reply(config, status, { status, code, params })
    }
    if (behaviour === 'lose') return new Promise<never>(() => {})
    const known = this.bills.get(request.clientOrderId)
    const refusal = known ? undefined : this.#checkAtTheCounter(request)
    if (refusal) {
      if (behaviour === 'record-silently') return new Promise<never>(() => {})
      if (behaviour === 'record-late') await new Promise((done) => setTimeout(done, this.lateMs))
      return reply(config, 409, { status: 409, ...refusal })
    }
    const bill = known ?? this.#bill(request)
    this.bills.set(request.clientOrderId, bill)
    if (behaviour === 'record-silently') return new Promise<never>(() => {})
    if (behaviour === 'record-late') await new Promise((done) => setTimeout(done, this.lateMs))
    return reply(config, 201, bill)
  }

  /** Like the real server: only for a sale that says what the cashier saw. */
  #checkAtTheCounter(request: OrderRequest) {
    const expected = request.expectedNetAmount
    if (expected === undefined) return undefined
    for (const line of request.items) {
      const item = this.items.find((candidate) => candidate.id === line.inventoryItemId)!
      if (!item.isActive) return { code: 'item_not_for_sale', params: { name: item.name } }
    }
    const { netAmount } = this.#bill(request)
    return netAmount === expected
      ? undefined
      : { code: 'sale_total_changed', params: { expected, netAmount } }
  }

  #bill(request: OrderRequest): Order {
    // Like the real server: what the till says counts only when the customer is gone.
    const offline = request.expectedNetAmount === undefined ? request.offline : undefined
    const total = request.items.reduce((sum, line) => {
      const item = this.items.find((candidate) => candidate.id === line.inventoryItemId)!
      return sum + ((offline && line.unitPrice) ?? item.price) * line.quantity - line.discount
    }, this.adds)
    return {
      id: `order-${this.bills.size + 1}`,
      orderNumber: `ORD-${this.bills.size + 1}`,
      customerId: request.customerId,
      customerName: '',
      totalAmount: total,
      discountAmount: request.discountAmount,
      taxAmount: 0,
      netAmount: total - request.discountAmount,
      vatMode: 'None',
      vatRatePercent: 0,
      pointsEarned: 0,
      pointsRedeemed: request.pointsRedeemed ?? 0,
      pointsDiscount: 0,
      soldByName: null,
      status: 'Completed',
      paymentMethod: request.paymentMethod,
      createdAt: offline?.soldAt ?? new Date().toISOString(),
      completedAt: null,
      cancelReason: null,
      items: [],
    }
  }
}

/** Loads the page: new modules, signed in, talking to `server`. */
export async function openTill(server: TestServer, userId: string | null = 'u1') {
  vi.resetModules()
  const { api } = await import('@/lib/api')
  api.defaults.adapter = server.adapter as typeof api.defaults.adapter
  const { useAuthStore } = await import('@/stores/auth')
  const signIn = (id: string, tenantId = TENANT) =>
    useAuthStore.getState().setSession({
      accessToken: 'token',
      expiresAt: '',
      user: { id, email: '', name: id, tenantId, role: 'Cashier' },
    })
  const sale = await import('./sale')
  const till = await import('./till-store')
  const cartStore = await import('./cart-store')
  const queue = await import('./offline/queue')
  const page = {
    ...sale,
    ...(await import('./scan/scan-list')),
    ...(await import('./scan/notices')),
    ...(await import('./products')),
    ...(await import('./offline/catalog')),
    ...(await import('./offline/differences')),
    ...queue,
    ...(await import('./offline/db')),
    ...cartStore,
    ...till,
    useAuthStore,
    useNetworkStore: (await import('@/stores/network')).useNetworkStore,
    signIn,
    signOut: (await import('@/features/auth/sign-out')).signOut,
    cart: () => cartStore.useCartStore.getState(),
    tillState: () => till.useTillStore.getState(),
    notices: () => page.useTillNotices.getState().notices.map((notice) => notice.kind),
    /** Presses "pay" with what is in the cart. */
    pay: (changes: Partial<CreateOrder> = {}, vat?: Bill['vat']) => {
      const { lines, clientOrderId } = cartStore.useCartStore.getState()
      return sale.sendSale({
        request: {
          customerId: null,
          paymentMethod: 'Cash',
          discountAmount: 0,
          pointsRedeemed: 0,
          notes: null,
          clientOrderId,
          items: lines.map((line) => ({
            inventoryItemId: line.inventoryItemId,
            quantity: line.quantity,
            discount: line.discount,
          })),
          ...changes,
        },
        summary: {
          lines: lines.map(({ name, quantity, unitPrice }) => ({ name, quantity, unitPrice })),
          total: lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0),
        },
        vat,
      })
    },
  }
  if (userId) signIn(userId)
  return page
}

export type TestTill = Awaited<ReturnType<typeof openTill>>

/** What a device that was never used holds: nothing. */
export async function emptyDevice() {
  sessionStorage.clear()
  localStorage.clear()
  const { offlineDb } = await import('./offline/db')
  for (const tenant of [TENANT, 't2']) {
    for (const order of await offlineDb.listOrders(tenant)) {
      await offlineDb.deleteOrder(order.clientOrderId)
    }
    await offlineDb.changeCatalog(tenant, (snapshot) =>
      snapshot ? { ...snapshot, items: [], syncedAt: '' } : undefined,
    )
  }
}

/** Fakes the clock but not what the fake IndexedDB runs on. */
export const fakeClock = () =>
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  })
