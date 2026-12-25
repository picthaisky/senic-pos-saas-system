import { openDB } from 'idb'
import { z } from '@/lib/zod'
import type { QueuedOrder } from './offline/db'
import {
  emptyDevice,
  fakeClock,
  openTill,
  type OrderBehaviour,
  TENANT,
  testItem,
  TestServer,
  type TestTill,
} from './testing'

// One sale is one bill, whatever the connection, the server or the browser does. Each test sells
// one item and then counts what the server has recorded.

let server: TestServer
let till: TestTill

const queue = () => till.offlineDb.listOrders(TENANT)
const sell = () => till.cart().addItem(testItem())
/** The storage runs on the real clock, the limit on the fake one. */
const billHasLeft = () => vi.waitFor(() => expect(server.received).toHaveLength(1))
const reload = async () => {
  till = await openTill(server)
  await till.whenCartReady()
  return till
}

beforeEach(async () => {
  await emptyDevice()
  server = new TestServer()
  till = await openTill(server)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('one sale, one bill', () => {
  it('records a normal sale and keeps the bill for printing it again', async () => {
    sell()
    await till.pay()

    expect(till.tillState()).toMatchObject({
      phase: 'done',
      outcome: { kind: 'sent', difference: 0, late: false },
      lastBill: { orderNumber: 'ORD-1' },
    })
    expect(server.bills.size).toBe(1)
    expect(await queue()).toEqual([])
    expect(till.cart().lines).toEqual([])
    till.startNextSale()
    expect(till.tillState().lastBill?.orderNumber).toBe('ORD-1')
  })

  it('does not offer the bill of the customer before after a sale without a number', async () => {
    sell()
    await till.pay()
    till.startNextSale()
    till.useNetworkStore.setState({ online: false })
    sell()
    await till.pay()
    expect(till.tillState()).toMatchObject({ outcome: { kind: 'queued' }, lastBill: null })
    till.startNextSale()
    expect(till.tillState().lastBill).toBeNull()

    till.useNetworkStore.setState({ online: true })
    await till.syncQueue()
    expect(till.tillState().lastBill?.orderNumber).toBe('ORD-2')
  })

  it('ignores a second press', async () => {
    sell()
    await Promise.all([till.pay(), till.pay()])
    await till.pay()
    expect(server.received).toHaveLength(1)
  })

  for (const behaviour of ['lose', 'record-silently'] as OrderBehaviour[]) {
    it(`lets the customer go after 8 s without an answer (${String(behaviour)})`, async () => {
      server.orders = [behaviour, 'record']
      fakeClock()
      sell()
      const paying = till.pay()
      await vi.waitFor(() => expect(server.received).toHaveLength(1))
      // On the device before it left, and the cart cannot be changed meanwhile.
      expect(await queue()).toHaveLength(1)
      expect(till.useOrderQueue.getState().orders).toEqual([])
      expect(till.cart().addItem(testItem({ id: 'other' }))).toBe(false)
      till.cart().clear()
      expect(till.cart().lines).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(7_900)
      expect(till.tillState().phase).toBe('sending')
      await vi.advanceTimersByTimeAsync(200)
      await paying

      expect(till.tillState()).toMatchObject({ phase: 'done', outcome: { kind: 'queued' } })
      expect(till.cart().lines).toEqual([])
      expect(till.useOrderQueue.getState().orders).toHaveLength(1)

      expect(await till.syncQueue()).toEqual({ sent: 1, failed: 0 })
      expect(server.bills.size).toBe(1)
      expect(await queue()).toEqual([])
      // Still on screen: now with a number.
      expect(till.tillState()).toMatchObject({
        outcome: { kind: 'sent', late: true, order: { orderNumber: 'ORD-1' } },
        lastBill: { orderNumber: 'ORD-1' },
      })
    })
  }

  it('takes an answer that comes after 8 s: the number appears, nothing is sent twice', async () => {
    server.orders = ['record-late']
    fakeClock()
    sell()
    const paying = till.pay()
    await billHasLeft()
    await vi.advanceTimersByTimeAsync(8_100)
    await paying
    expect(till.tillState().outcome?.kind).toBe('queued')

    await vi.advanceTimersByTimeAsync(5_000)
    await vi.waitFor(() => expect(till.tillState().outcome?.kind).toBe('sent'))

    expect(till.tillState().outcome).toMatchObject({ late: true, order: { orderNumber: 'ORD-1' } })
    await vi.waitFor(async () => expect(await queue()).toEqual([]))
    expect(await till.syncQueue()).toEqual({ sent: 0, failed: 0 })
    expect(server.received).toHaveLength(1)
    expect(server.bills.size).toBe(1)
  })

  it('makes one bill when it is sent again before the late answer is there', async () => {
    server.orders = ['record-late', 'record']
    fakeClock()
    sell()
    const paying = till.pay()
    await billHasLeft()
    await vi.advanceTimersByTimeAsync(8_100)
    await paying
    expect(await till.syncQueue()).toEqual({ sent: 1, failed: 0 })
    await vi.advanceTimersByTimeAsync(10_000)

    expect(server.received).toHaveLength(2)
    expect(server.bills.size).toBe(1)
    expect(await queue()).toEqual([])
  })

  it('does not put a sale back that was recorded before a late refusal', async () => {
    fakeClock()
    // The first attempt is refused after 12 s, when the second has long been recorded.
    const adapter = server.adapter
    let first = true
    let left = false
    const { api } = await import('@/lib/api')
    api.defaults.adapter = (async (config: Parameters<typeof adapter>[0]) => {
      if (config.url !== '/orders' || !first) return adapter(config)
      first = false
      left = true
      await new Promise((done) => setTimeout(done, 12_000))
      server.orders = [{ status: 409, code: 'insufficient_stock' }]
      return adapter(config)
    }) as typeof api.defaults.adapter
    sell()
    const paying = till.pay()
    await vi.waitFor(() => expect(left).toBe(true))
    await vi.advanceTimersByTimeAsync(8_100)
    await paying
    expect(await till.syncQueue()).toEqual({ sent: 1, failed: 0 })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await queue()).toEqual([])
    expect(server.bills.size).toBe(1)
  })

  it('keeps the sale on a fault of the server, and sends it later', async () => {
    server.orders = [{ status: 500 }, { status: 500 }, 'record']
    sell()
    await till.pay()
    expect(till.tillState()).toMatchObject({ phase: 'done', outcome: { kind: 'queued' } })

    expect(await till.syncQueue()).toEqual({ sent: 0, failed: 0 })
    expect((await queue()).map((order) => order.status)).toEqual(['pending'])
    expect(await till.syncQueue()).toEqual({ sent: 1, failed: 0 })
    expect(server.bills.size).toBe(1)
  })

  for (const behaviour of ['lose', 'record-silently'] as OrderBehaviour[]) {
    it(`survives a crash while the bill is on its way (${String(behaviour)})`, async () => {
      server.orders = [behaviour, 'record']
      sell()
      void till.pay()
      await vi.waitFor(() => expect(server.received).toHaveLength(1))

      await reload()

      // The cart does not come back: paid again with more goods, they would be free.
      expect(till.cart().lines).toEqual([])
      expect(till.cart().locked).toBe(false)
      expect(till.notices()).toEqual(['saleKept'])
      expect(till.cart().clientOrderId).not.toBe(server.received[0].clientOrderId)

      expect(await till.syncQueue()).toEqual({ sent: 1, failed: 0 })
      expect(server.bills.size).toBe(1)
      expect(await queue()).toEqual([])
    })
  }

  it('does not bring a cart back whose sale another tab has sent since the crash', async () => {
    server.orders = ['lose', 'record']
    sell()
    void till.pay()
    await vi.waitFor(() => expect(server.received).toHaveLength(1))
    // The other tab: same device, but not this tab's session storage.
    const kept = { ...sessionStorage }
    sessionStorage.clear()
    const other = await openTill(server)
    expect(await other.syncQueue()).toEqual({ sent: 1, failed: 0 })
    for (const [key, value] of Object.entries(kept)) sessionStorage.setItem(key, value as string)

    await reload()
    expect(till.cart().lines).toEqual([])
    expect(till.notices()).toEqual(['saleKept'])
    expect(server.bills.size).toBe(1)
  })
})

describe('what the server says', () => {
  const open: OrderBehaviour[] = [
    { status: 401 },
    { status: 403 },
    { status: 408 },
    { status: 429 },
    { status: 500 },
    { status: 503 },
    { status: 409, code: 'sale_busy' },
  ]
  for (const answer of open) {
    it(`leaves the sale waiting on ${JSON.stringify(answer)}, at the till and later`, async () => {
      server.orders = [answer]
      sell()
      await till.pay()
      expect((await queue()).map((order) => order.status)).toEqual(['pending'])

      till.signIn('u1') // a 401 has ended the session
      expect(await till.syncQueue()).toEqual({ sent: 0, failed: 0 })
      expect((await queue()).map((order) => order.status)).toEqual(['pending'])
    })
  }

  for (const status of [400, 404, 409, 422]) {
    it(`gives the cart back on ${status}, and marks a waiting sale as refused`, async () => {
      server.orders = [{ status, code: 'insufficient_stock', params: { name: 'Water' } }]
      sell()
      const { clientOrderId } = till.cart()
      await till.pay()
      expect(till.tillState()).toMatchObject({
        phase: 'selling',
        outcome: null,
        refusal: { code: 'insufficient_stock' },
      })
      expect(till.refusalText(till.tillState().refusal!)).toContain('Water')
      expect(till.cart()).toMatchObject({ clientOrderId, locked: false })
      expect(till.cart().lines).toHaveLength(1)
      expect(await queue()).toEqual([])

      // The corrected cart can be paid, and comes back after a reload.
      await reload()
      expect(till.cart().clientOrderId).toBe(clientOrderId)
      till.useNetworkStore.setState({ online: false })
      await till.pay()
      till.useNetworkStore.setState({ online: true })
      expect(await till.syncQueue()).toEqual({ sent: 0, failed: 1 })
      expect((await queue())[0]).toMatchObject({
        status: 'failed',
        errorCode: 'insufficient_stock',
      })
    })
  }

  it('does not let one faulty bill hold up the others', async () => {
    till.useNetworkStore.setState({ online: false })
    for (let n = 0; n < 3; n++) {
      sell()
      await till.pay()
      till.startNextSale()
    }
    till.useNetworkStore.setState({ online: true })
    server.orders = [{ status: 500 }, 'record']
    expect(await till.syncQueue()).toEqual({ sent: 2, failed: 0 })
    expect(await queue()).toHaveLength(1)
  })

  it('does not take the page of a hotspot for a bill', async () => {
    const { api } = await import('@/lib/api')
    api.defaults.adapter = (async (config: object) => ({
      data: '<html>Please sign in to the Wi-Fi</html>',
      status: 200,
      statusText: '',
      headers: {},
      config,
    })) as unknown as typeof api.defaults.adapter
    sell()
    await till.pay()
    expect(till.tillState().outcome?.kind).toBe('queued')
    expect(await queue()).toHaveLength(1)
  })

  it('says how far the recorded amount of a sale sent later is from the one shown', async () => {
    server.adds = 2 // VAT, which this device did not know of
    till.useNetworkStore.setState({ online: false })
    sell()
    await till.pay()
    till.startNextSale()
    till.useNetworkStore.setState({ online: true })
    await till.syncQueue()
    await reload()
    await till.loadQueue()
    const [listed, ...rest] = till.useAmountDifferences.getState().differences
    expect(rest).toEqual([])
    // Listed until someone has looked at it.
    expect(listed).toMatchObject({ orderNumber: 'ORD-1', shown: 10, recorded: 12 })
    till.dismissDifference(listed.clientOrderId)
    await till.loadQueue()
    expect(till.useAmountDifferences.getState().differences).toEqual([])
  })
})

describe('the amount the cashier saw', () => {
  const reloaded = () => vi.waitFor(() => expect(till.tillState().reloading).toBe(false))

  it('goes along with a sale at the counter, and with nothing that is kept on the device', async () => {
    server.orders = ['lose']
    sell()
    void till.pay()
    await billHasLeft()
    expect(server.received[0].expectedNetAmount).toBe(10)
    expect(JSON.stringify(await queue())).not.toContain('expectedNetAmount')
    expect(JSON.stringify(sessionStorage)).not.toContain('expectedNetAmount')

    // Sent later, it is the bill as it is kept.
    await reload()
    server.orders = ['record']
    expect(await till.syncQueue()).toEqual({ sent: 1, failed: 0 })
    expect(server.received[1]).not.toHaveProperty('expectedNetAmount')
  })

  it('stops a sale at another price: nothing is recorded until it is confirmed', async () => {
    await till.syncCatalog()
    server.items[0].price = 12
    sell()
    till.openPayment()
    const { clientOrderId } = till.cart()
    await till.pay()

    expect(server.bills.size).toBe(0)
    expect(await queue()).toEqual([])
    expect(till.tillState()).toMatchObject({
      phase: 'paying',
      refusal: { code: 'sale_total_changed', params: { expected: 10, netAmount: 12 } },
    })
    // The new price is loaded, and named.
    await reloaded()
    expect(till.cart()).toMatchObject({ clientOrderId, locked: false })
    expect(till.cart().lines).toMatchObject([{ unitPrice: 12 }])
    expect(till.notices()).toContain('priceUpdated')

    await till.pay()
    expect(till.tillState()).toMatchObject({
      phase: 'done',
      outcome: { kind: 'sent', shown: 12, difference: 0 },
    })
    expect(server.received.map((sent) => sent.clientOrderId)).toEqual([
      clientOrderId,
      clientOrderId,
    ])
    expect(server.bills.size).toBe(1)
  })

  it('stops a sale of an item that was closed for sale, and takes the item off', async () => {
    await till.syncCatalog()
    server.items = [
      testItem({ isActive: false }),
      testItem({ id: 'rice', name: 'Rice', barcode: '2' }),
    ]
    sell()
    till.cart().addItem(server.items[1])
    await till.pay()

    expect(till.tillState().refusal).toMatchObject({
      code: 'item_not_for_sale',
      params: { name: 'Water' },
    })
    expect(till.refusalText(till.tillState().refusal!)).toContain('Water')
    await reloaded()
    expect(till.cart().lines.map((line) => line.inventoryItemId)).toEqual(['rice'])
    expect(server.bills.size).toBe(0)
  })

  it('does not matter to a sale made offline: price and state may have changed since', async () => {
    till.useNetworkStore.setState({ online: false })
    sell()
    await till.pay()
    Object.assign(server.items[0], { price: 12, isActive: false })
    till.useNetworkStore.setState({ online: true })

    expect(await till.syncQueue()).toEqual({ sent: 1, failed: 0 })
    expect(server.bills.size).toBe(1)
  })

  for (const code of [
    'sale_total_changed',
    'item_not_for_sale',
    'insufficient_stock',
    'discount_over_limit',
  ]) {
    it(`does not turn down a paid bill when "${code}" comes after the customer has left`, async () => {
      const refused = { status: 409, code, params: { expected: 10, netAmount: 12, name: 'Water' } }
      server.orders = [{ ...refused, late: true }, 'record']
      fakeClock()
      sell()
      const paying = till.pay()
      await billHasLeft()
      await vi.advanceTimersByTimeAsync(8_100)
      await paying
      expect(till.tillState().outcome?.kind).toBe('queued')
      await vi.advanceTimersByTimeAsync(5_000)

      // Still waiting, not "refused": it is sent again as it is kept, and recorded.
      expect((await queue()).map((order) => order.status)).toEqual(['pending'])
      expect(await till.syncQueue()).toEqual({ sent: 1, failed: 0 })
      expect(server.received[1]).not.toHaveProperty('expectedNetAmount')
      expect(await queue()).toEqual([])
    })
  }

  it('is still checked for a bill with points that got no answer, unless it was recorded', async () => {
    const points = { customerId: 'c1', pointsRedeemed: 5 }
    // Not recorded, and dearer by now: the customer is still there to be told.
    server.orders = [{ status: 500 }, 'record']
    sell()
    till.openPayment()
    await till.pay(points)
    expect(till.tillState().phase).toBe('unanswered')
    server.items[0].price = 12
    await till.retrySale()
    expect(till.tillState()).toMatchObject({
      phase: 'paying',
      refusal: { code: 'sale_total_changed' },
    })
    expect(server.bills.size).toBe(0)
    await reloaded()

    // Recorded, and dearer since: the answer is the bill as it was made.
    server.orders = ['record-silently', 'record']
    fakeClock()
    const paying = till.pay(points)
    await vi.advanceTimersByTimeAsync(8_100)
    await paying
    server.items[0].price = 15
    await till.retrySale()
    expect(till.tillState()).toMatchObject({ phase: 'done', outcome: { order: { netAmount: 12 } } })
    expect(server.bills.size).toBe(1)
  })
})

describe('a bill that uses points', () => {
  const points = { customerId: 'c1', pointsRedeemed: 5 }

  it('is never queued: without an answer it stays locked and only it can be sent again', async () => {
    server.orders = ['record-silently', { status: 500 }, 'record']
    fakeClock()
    sell()
    const paying = till.pay(points)
    await vi.advanceTimersByTimeAsync(8_100)
    await paying
    expect(till.tillState().phase).toBe('unanswered')
    expect(await queue()).toEqual([])
    expect(till.cart().addItem(testItem())).toBe(false)
    till.enqueueScan('8850000000001')
    expect(till.notices()).toEqual(['scanDuringPayment'])

    await till.retrySale() // a fault: still unknown
    expect(till.tillState().phase).toBe('unanswered')
    await till.retrySale()
    expect(till.tillState()).toMatchObject({ phase: 'done', outcome: { kind: 'sent' } })
    expect(server.received[2]).toEqual(server.received[0])
    expect(server.bills.size).toBe(1)
  })

  it('comes back locked after a crash, with the request it was sent with', async () => {
    server.orders = ['record-silently', 'record']
    sell()
    void till.pay(points)
    await vi.waitFor(() => expect(server.received).toHaveLength(1))

    await reload()
    expect(till.tillState().phase).toBe('unanswered')
    expect(till.cart().locked).toBe(true)
    expect(till.cart().lines).toHaveLength(1)
    await till.retrySale()
    expect(server.received[1]).toEqual(server.received[0])
    expect(server.bills.size).toBe(1)
    await reload()
    expect(till.cart().lines).toEqual([])
  })

  it('is settled by a late answer', async () => {
    server.orders = ['record-late']
    fakeClock()
    sell()
    const paying = till.pay(points)
    await vi.advanceTimersByTimeAsync(8_100)
    await paying
    await vi.advanceTimersByTimeAsync(5_000)
    expect(till.tillState()).toMatchObject({ phase: 'done', outcome: { late: true } })
    expect(till.cart().lines).toEqual([])
  })

  it.each([false, true])(
    'lowers the stock once when the answer is late (sent again meanwhile: %s)',
    async (again) => {
      const stock = async () => (await till.offlineDb.getCatalog(TENANT))!.items[0].quantity
      const { queryClient } = await import('@/lib/query-client')
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
      const refreshed = () => invalidate.mock.calls.map(([filter]) => filter?.queryKey?.[0])
      await till.syncCatalog()
      server.orders = ['record-late', 'record']
      fakeClock()
      sell()
      const paying = till.pay(points)
      await vi.advanceTimersByTimeAsync(8_100)
      await paying
      expect(till.tillState().phase).toBe('unanswered')
      if (again) {
        await till.retrySale()
        expect(await stock()).toBe(19)
      }
      await vi.advanceTimersByTimeAsync(5_000)

      expect(till.tillState().phase).toBe('done')
      await vi.waitFor(() =>
        expect(refreshed()).toEqual(
          expect.arrayContaining(['inventory', 'dashboard', 'reports', 'customers']),
        ),
      )
      await vi.waitFor(async () => expect(await stock()).toBe(19))
    },
  )

  it('stays in the payment step when it is refused after all, also after a reload', async () => {
    server.orders = [{ status: 500 }, { status: 409, code: 'not_enough_points' }]
    sell()
    till.openPayment()
    await till.pay(points)
    expect(till.tillState().phase).toBe('unanswered')
    await reload()
    await till.retrySale()
    expect(till.tillState()).toMatchObject({
      phase: 'paying',
      refusal: { code: 'not_enough_points' },
    })
    // Not in silence a bill without its points, which is dearer.
    expect(till.cart()).toMatchObject({ locked: false, pointsToRedeem: 5 })
  })

  it('gives the cart back when the server certainly did not take it', async () => {
    server.orders = [{ status: 409, code: 'sale_busy' }]
    sell()
    await till.pay(points)
    expect(till.tillState()).toMatchObject({ phase: 'selling', refusal: { code: 'sale_busy' } })
    expect(till.cart().locked).toBe(false)
  })
})

describe('a device that cannot store the sale', () => {
  it('sends it all the same, and locks it when there is no answer', async () => {
    vi.spyOn(till.offlineDb, 'putOrder').mockRejectedValue(new Error('QuotaExceededError'))
    server.orders = [{ status: 500 }, 'record']
    sell()
    await till.pay()
    expect(till.tillState().phase).toBe('unanswered')
    await till.retrySale()
    expect(till.tillState().phase).toBe('done')
    expect(server.bills.size).toBe(1)
  })
})

describe('sending', () => {
  /** Web Locks as far as the app uses them. */
  function fakeLocks() {
    const held = new Map<string, Promise<unknown>>()
    const names: string[] = []
    const request = async (name: string, ...rest: unknown[]) => {
      names.push(name)
      const work = rest.at(-1) as () => Promise<unknown>
      const before = held.get(name) ?? Promise.resolve()
      const run = before.then(work)
      held.set(
        name,
        run.catch(() => {}),
      )
      return run
    }
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } })
    return names
  }
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'locks')
  })

  for (const locks of [true, false]) {
    it(`sends one bill at a time, ${locks ? 'with' : 'without'} Web Locks`, async () => {
      const names = locks ? fakeLocks() : []
      till.useNetworkStore.setState({ online: false })
      sell()
      await till.pay()
      till.startNextSale()
      till.useNetworkStore.setState({ online: true })

      let underWay = 0
      let most = 0
      const { api } = await import('@/lib/api')
      api.defaults.adapter = (async (config: Parameters<TestServer['adapter']>[0]) => {
        if (config.url !== '/orders') return server.adapter(config)
        most = Math.max(most, ++underWay)
        await new Promise((done) => setTimeout(done, 20))
        underWay--
        return server.adapter(config)
      }) as typeof api.defaults.adapter

      sell()
      await Promise.all([till.syncQueue(), till.pay()])
      await vi.waitFor(async () => expect(await queue()).toEqual([]))
      expect(most).toBe(1)
      expect(server.bills.size).toBe(2)
      if (locks) expect(new Set(names)).toContain('senic.pos.send')
    })
  }

  it('two tabs send a waiting sale once', async () => {
    fakeLocks()
    till.useNetworkStore.setState({ online: false })
    sell()
    await till.pay()
    till.useNetworkStore.setState({ online: true })
    const other = await openTill(server)
    const reports = await Promise.all([till.syncQueue(), other.syncQueue()])
    expect(reports.reduce((sum, { sent }) => sum + sent, 0)).toBe(1)
    expect(server.received).toHaveLength(1)
  })

  it('does not write a sale back that was discarded in another tab', async () => {
    till.useNetworkStore.setState({ online: false })
    sell()
    await till.pay()
    till.useNetworkStore.setState({ online: true })
    server.orders = [{ status: 409, code: 'insufficient_stock' }]
    const [waiting] = await queue()
    const syncing = till.syncQueue()
    await vi.waitFor(() => expect(server.received).toHaveLength(1))
    await till.offlineDb.deleteOrder(waiting.clientOrderId)
    await syncing
    expect(await queue()).toEqual([])
    await till.retryOrder(waiting)
    expect(await queue()).toEqual([])
  })
})

describe('the release before this one', () => {
  // What b9f9c01 knows: database version 1 and exactly these fields and states. A till may be
  // rolled back while sales are waiting. Do not adjust this to new code. The only exceptions,
  // agreed once: `request.offline` and `unitPrice` of an item, both optional. The old release
  // posts `request` without looking into it, so it sends them along.
  const oldOrder = z.strictObject({
    clientOrderId: z.uuid(),
    tenantId: z.string(),
    request: z.strictObject({
      customerId: z.string().nullable(),
      paymentMethod: z.enum(['Cash', 'CreditCard', 'DebitCard', 'QRCode', 'BankTransfer']),
      discountAmount: z.number(),
      pointsRedeemed: z.number().optional(),
      notes: z.string().nullable(),
      clientOrderId: z.uuid(),
      offline: z
        .strictObject({
          soldAt: z.iso.datetime(),
          soldByUserId: z.string().nullable(),
          vatMode: z.string().nullable(),
          vatRatePercent: z.number().nullable(),
          netAmount: z.number(),
        })
        .optional(),
      items: z.array(
        z.strictObject({
          inventoryItemId: z.string(),
          quantity: z.number().int().min(1),
          discount: z.number(),
          unitPrice: z.number().optional(),
        }),
      ),
    }),
    summary: z.strictObject({
      lines: z.array(
        z.strictObject({ name: z.string(), quantity: z.number(), unitPrice: z.number() }),
      ),
      total: z.number(),
    }),
    createdAt: z.iso.datetime(),
    status: z.enum(['pending', 'failed']),
    error: z.string().optional(),
    errorCode: z.string().optional(),
    errorParams: z.record(z.string(), z.unknown()).optional(),
  })

  it('reads and sends what this one has queued', async () => {
    server.orders = ['lose']
    sell()
    void till.pay()
    await vi.waitFor(() => expect(server.received).toHaveLength(1)) // still on its way
    server.orders = [{ status: 500 }]
    const second = await openTill(server)
    sessionStorage.clear()
    second.cart().reset()
    second.cart().addItem(testItem())
    second.useNetworkStore.setState({ online: false })
    await second.pay()
    second.useNetworkStore.setState({ online: true })

    const db = await openDB('senic-pos', 1)
    expect(db.version).toBe(1)
    const orders = (await db.getAllFromIndex(
      'orderQueue',
      'byTenant',
      TENANT,
    )) as unknown as QueuedOrder[]
    db.close()

    expect(orders).toHaveLength(2)
    for (const order of orders) {
      expect(oldOrder.parse(order)).toEqual(order)
      expect(order.status).toBe('pending')
      expect(order.request.clientOrderId).toBe(order.clientOrderId)
    }
    // The old release posts `request` as it is.
    const { api } = await import('@/lib/api')
    server.orders = ['record']
    for (const order of orders) await api.post('/orders', order.request)
    expect(server.bills.size).toBe(2)
  })
})
