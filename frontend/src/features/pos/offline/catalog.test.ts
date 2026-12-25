import { emptyDevice, openTill, TENANT, testItem, TestServer, type TestTill } from '../testing'

let server: TestServer
let till: TestTill

const stock = async () => (await till.offlineDb.getCatalog(TENANT))!.items[0].quantity

/** Leaves one sale of so many pieces waiting on this device. */
async function sellOffline(pieces: number) {
  till.useNetworkStore.setState({ online: false })
  till.cart().addItem(testItem())
  till.cart().setQuantity('water', pieces)
  await till.pay()
  till.startNextSale()
  expect(await stock()).toBe(20 - pieces)
}

beforeEach(async () => {
  await emptyDevice()
  server = new TestServer()
  till = await openTill(server)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the copy of the items on this device', () => {
  it('is downloaded when there is none, and again only after ten minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    await till.refreshCatalog()
    await till.refreshCatalog()
    expect(server.downloads).toBe(1)
    vi.setSystemTime(Date.now() + till.CATALOG_MAX_AGE_MS + 1_000)
    await till.refreshCatalog()
    expect(server.downloads).toBe(2)
    expect(till.useCatalog.getState().items).toHaveLength(1)
  })

  it('goes down after every sale, sent or waiting', async () => {
    await till.syncCatalog()
    till.cart().addItem(testItem())
    await till.pay()
    expect(await stock()).toBe(19)
    till.startNextSale()
    till.useNetworkStore.setState({ online: false })
    till.cart().addItem(testItem())
    await till.pay()
    expect(await stock()).toBe(18)
    expect(till.useCatalog.getState().items[0].quantity).toBe(18)
  })

  it('loses no change when several come at once', async () => {
    await till.syncCatalog()
    const line = [{ inventoryItemId: 'water', quantity: 1 }]
    await Promise.all([
      till.deductLocalStock('a', line),
      till.keepOnDevice(testItem({ id: 'new' })),
      till.deductLocalStock('b', line),
      till.deductLocalStock('c', line),
    ])
    expect(await stock()).toBe(17)
    expect((await till.offlineDb.getCatalog(TENANT))!.items).toHaveLength(2)
  })

  it('does not forget sales the downloaded figures cannot include', async () => {
    await till.syncCatalog()
    // One is waiting: the server does not know it.
    till.useNetworkStore.setState({ online: false })
    till.cart().addItem(testItem())
    await till.pay()
    till.useNetworkStore.setState({ online: true })
    // One is made while the download is under way.
    const download = till.syncCatalog()
    void till.deductLocalStock('meanwhile', [{ inventoryItemId: 'water', quantity: 2 }])
    await download
    await vi.waitFor(async () => expect(await stock()).toBe(17))
  })

  it('counts a sale once when the items are downloaded while it is on its way', async () => {
    await till.syncCatalog()
    server.orders = ['record-late']
    server.lateMs = 300
    till.cart().addItem(testItem())
    const paying = till.pay()
    await vi.waitFor(() => expect(server.received).toHaveLength(1))
    // The sale waits on this device, so the new copy is lowered by it already.
    await till.syncCatalog()
    expect(till.tillState().phase).toBe('sending')
    expect(await stock()).toBe(19)
    await paying
    expect(till.tillState().phase).toBe('done')
    expect(await stock()).toBe(19)
  })

  it('has the figures from after the waiting sales were sent, not those from before', async () => {
    await till.syncCatalog()
    await sellOffline(3)
    till.useNetworkStore.setState({ online: true })
    // The connection is back: the items are read first, then the sale is recorded.
    server.downloadMs = 200
    const early = till.syncCatalog()
    await vi.waitFor(() => expect(server.downloads).toBe(2))
    server.downloadMs = 0
    server.items[0].quantity = 17
    await till.syncQueue()
    await vi.waitFor(() => expect(server.downloads).toBe(3))
    await early
    await vi.waitFor(async () => expect(await stock()).toBe(17))
  })

  it('does not follow a refusal with prices that were read before it', async () => {
    await till.syncCatalog()
    till.cart().addItem(testItem())
    server.downloadMs = 200
    const early = till.syncCatalog()
    await vi.waitFor(() => expect(server.downloads).toBe(2))
    server.downloadMs = 0
    server.items[0].price = 15
    server.orders = [{ status: 409, code: 'insufficient_stock' }]
    await till.pay()
    await early
    await vi.waitFor(() => expect(till.cart().lines[0].unitPrice).toBe(15))
    expect(till.useCatalog.getState().items[0].price).toBe(15)
  })

  it('takes the waiting sales off what the server says about one item', async () => {
    await till.syncCatalog()
    await sellOffline(3)
    till.useNetworkStore.setState({ online: true })
    server.items[0].price = 15
    // The server is asked about the item in a new line: it says 20.
    await till.addProduct(till.useCatalog.getState().items[0])
    await vi.waitFor(() => expect(till.cart().lines[0].unitPrice).toBe(15))
    expect(till.cart().lines[0].available).toBe(17)
    expect(await stock()).toBe(17)
  })

  it.each([
    ['while the bill is on its way', 100, 400],
    ['when the bill is recorded already', 300, 50],
  ])('counts a sale once when the server answers about its item %s', async (_, lookup, bill) => {
    await till.syncCatalog()
    server.lookupMs = lookup
    server.orders = ['record-late']
    server.lateMs = bill
    const kept = vi.spyOn(till.offlineDb, 'changeCatalog')
    await till.addProduct(testItem())
    await till.pay()
    // One change for the answer about the item, one for the sale.
    await vi.waitFor(() => expect(kept).toHaveBeenCalledTimes(2))
    await vi.waitFor(async () => expect(await stock()).toBe(19))
    expect(till.useCatalog.getState().items[0].quantity).toBe(19)
  })

  it('is downloaded again after a refused sale, and the cart follows it', async () => {
    await till.syncCatalog()
    server.items[0].price = 15
    server.orders = [{ status: 409, code: 'insufficient_stock' }]
    till.cart().addItem(testItem())
    await till.pay()
    await vi.waitFor(() => expect(till.cart().lines[0].unitPrice).toBe(15))
    expect(server.downloads).toBe(2)
  })

  it('takes an item off a refused bill that is not for sale any more', async () => {
    await till.syncCatalog()
    server.items.push(testItem({ id: 'tea', name: 'Tea', barcode: null }))
    till.cart().addItem(testItem())
    till.cart().addItem(testItem({ id: 'tea', name: 'Tea', barcode: null }))
    server.items.shift()
    server.orders = [{ status: 404 }]
    await till.pay()
    await vi.waitFor(() => expect(till.cart().lines.map((line) => line.name)).toEqual(['Tea']))
    expect(till.notices()).toEqual(['itemInactive'])
  })

  it('keeps the lines when it could not be downloaded after a refusal', async () => {
    await till.syncCatalog()
    // Or the copy would be as new as the refusal, to the millisecond.
    await new Promise((done) => setTimeout(done, 5))
    till.cart().addItem(testItem({ id: 'tea', name: 'Tea', barcode: null }))
    server.items = []
    server.orders = [{ status: 404 }]
    vi.spyOn(till.useCatalog, 'setState').mockImplementation(() => {})
    await till.pay()
    await new Promise((done) => setTimeout(done, 50))
    expect(till.cart().lines).toHaveLength(1)
  })

  it('never holds what an item costs the shop, whoever downloaded it', async () => {
    const costs = async () =>
      (await till.offlineDb.getCatalog(TENANT))!.items.filter((item) => 'cost' in item)
    expect(server.items[0].cost).toBe(6)
    await till.syncCatalog()
    expect(await costs()).toEqual([])
    await till.keepOnDevice(testItem({ id: 'tea' }))
    expect((await till.offlineDb.getCatalog(TENANT))!.items).toHaveLength(2)
    expect(await costs()).toEqual([])
    expect(till.useCatalog.getState().items.some((item) => 'cost' in item)).toBe(false)

    // A copy that an older version of the app left on this device is cleaned when it is read.
    await till.offlineDb.changeCatalog(TENANT, (copy) => ({ ...copy!, items: [testItem()] }))
    expect(await costs()).toHaveLength(1)
    await till.loadCatalog({ again: true })
    expect(till.useCatalog.getState().items).toMatchObject([{ id: 'water', price: 10 }])
    expect(till.useCatalog.getState().items.some((item) => 'cost' in item)).toBe(false)
    expect(await costs()).toEqual([])
  })

  it('does not become a shop of one item when there is no copy yet', async () => {
    till.signIn('u1', 'new-shop')
    await till.keepOnDevice(testItem())
    expect(await till.offlineDb.getCatalog('new-shop')).toBeUndefined()
    expect(till.useCatalog.getState().items).toEqual([])
  })
})
