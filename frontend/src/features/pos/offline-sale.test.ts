import type { QueuedOrder } from './offline/db'
import { emptyDevice, openTill, TENANT, testItem, TestServer, type TestTill } from './testing'

// A sale that reaches the server later is recorded as it was made: its time, its seller, its
// prices and what was paid. And one that is refused is not thrown away without a trace.

let server: TestServer
let till: TestTill

const queue = () => till.offlineDb.listOrders(TENANT)
const online = (value: boolean) => till.useNetworkStore.setState({ online: value })

beforeEach(async () => {
  await emptyDevice()
  server = new TestServer()
  till = await openTill(server)
})

async function sellOffline(vat?: { vatMode: 'Inclusive'; vatRatePercent: number } | null) {
  online(false)
  till.cart().addItem(testItem())
  await till.pay({}, vat)
  till.startNextSale()
  online(true)
  return (await queue()).at(-1)!
}

/** As b9f9c01 kept it. */
function asOlderVersion(order: QueuedOrder): QueuedOrder {
  const { offline: _, ...request } = order.request
  return {
    ...order,
    request: { ...request, items: request.items.map(({ unitPrice: __, ...item }) => item) },
  }
}

describe('what a waiting sale tells the server', () => {
  it('is when, by whom, for which price, with which VAT, and what was paid', async () => {
    const queued = await sellOffline({ vatMode: 'Inclusive', vatRatePercent: 7 })
    server.items[0].price = 12
    // Someone else has the till when the network is back.
    till.signIn('u2')
    expect(await till.syncQueue()).toEqual({ sent: 1, failed: 0 })

    expect(server.received[0]).toMatchObject({
      offline: {
        soldAt: queued.createdAt,
        soldByUserId: 'u1',
        vatMode: 'Inclusive',
        vatRatePercent: 7,
        netAmount: 10,
      },
      items: [{ inventoryItemId: 'water', unitPrice: 10 }],
    })
    expect(server.received[0]).not.toHaveProperty('expectedNetAmount')
    // Recorded at the price it was sold for: nothing for a person to look into.
    expect(server.bills.get(queued.clientOrderId)?.netAmount).toBe(10)
    expect(till.useAmountDifferences.getState().differences).toEqual([])
  })

  it('says that it does not know the VAT of the shop, instead of "none"', async () => {
    const { request } = await sellOffline(null)
    expect(request.offline).toMatchObject({ vatMode: null, vatRatePercent: null })
  })

  it('is filled in for a sale an older version has kept, without a guess at the seller', async () => {
    const queued = asOlderVersion(await sellOffline())
    await till.offlineDb.putOrder(queued)
    await till.syncQueue()
    expect(server.received[0]).toMatchObject({
      offline: { soldAt: queued.createdAt, soldByUserId: null, vatMode: null, netAmount: 10 },
      items: [{ unitPrice: 10 }],
    })
  })

  it('is not sent while the customer is still at the counter', async () => {
    till.cart().addItem(testItem())
    await till.pay()
    expect(server.received[0].expectedNetAmount).toBe(10)
    expect(server.received[0]).not.toHaveProperty('offline')
    expect(server.received[0].items[0]).not.toHaveProperty('unitPrice')
  })
})

describe('a refusal at the counter', () => {
  it('brings the settings of the shop up to date when they are the reason', async () => {
    const { queryClient } = await import('@/lib/query-client')
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    server.orders = [{ status: 409, code: 'discount_over_limit', params: { max: 1 } }]
    till.cart().addItem(testItem())
    await till.pay()
    expect(till.tillState().refusal?.code).toBe('discount_over_limit')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['shop-settings'] })
    // The customer is still there: nothing is kept behind their back.
    expect(await queue()).toEqual([])
    // Or this page would still write its cart down when the next test has begun.
    await vi.waitFor(() => expect(till.tillState().reloading).toBe(false))
  })
})

describe('throwing away a refused sale', () => {
  async function refusedSale() {
    await sellOffline()
    server.orders = [{ status: 404, code: 'item_not_found' }]
    expect(await till.syncQueue()).toEqual({ sent: 0, failed: 1 })
    return (await queue())[0]
  }

  it('is written down on the server before it leaves the device', async () => {
    const refused = await refusedSale()
    expect(await till.discardOrder(refused, 'entered by hand')).toBeNull()
    expect(server.discards).toEqual([
      {
        clientOrderId: refused.clientOrderId,
        soldAt: refused.createdAt,
        soldByUserId: 'u1',
        paymentMethod: 'Cash',
        discountAmount: 0,
        total: 10,
        items: [{ name: 'Water', quantity: 1, unitPrice: 10, discount: 0 }],
        refusalCode: 'item_not_found',
        reason: 'entered by hand',
      },
    ])
    expect(await queue()).toEqual([])
  })

  // No network, an API from before this existed, no right to do it, a fault.
  for (const answer of ['none', { status: 404 }, { status: 403 }, { status: 500 }] as const) {
    it(`keeps the sale on the device when the answer is ${JSON.stringify(answer)}`, async () => {
      const refused = await refusedSale()
      server.discardAnswer = answer
      await expect(till.discardOrder(refused, 'why')).rejects.toBeDefined()
      expect(await queue()).toHaveLength(1)

      // Asked once more, it works.
      server.discardAnswer = 200
      await till.discardOrder(refused, 'why')
      expect(await queue()).toEqual([])
    })
  }

  it('says the number when the sale turns out to be recorded, and removes the copy', async () => {
    const refused = await refusedSale()
    server.discardAnswer = {
      status: 409,
      code: 'sale_already_recorded',
      params: { number: 'ORD-7' },
    }
    expect(await till.discardOrder(refused, 'why')).toBe('ORD-7')
    expect(await queue()).toEqual([])
  })

  it('stays refused, with who threw it away and when, if an old copy is sent later', async () => {
    await sellOffline()
    server.orders = [
      {
        status: 409,
        code: 'sale_discarded',
        params: { name: 'Nok', time: '2026-12-23T03:00:00Z' },
      },
    ]
    await till.syncQueue()
    const [refused] = await queue()
    expect(refused.status).toBe('failed')
    expect(till.refusalOf(refused)).toContain('Nok')
    // In the words of a clock, not as the server writes it.
    expect(till.refusalOf(refused)).not.toContain('T03:00')
    expect(till.refusalOf(refused)).toMatch(/2569|2026/)
  })
})
