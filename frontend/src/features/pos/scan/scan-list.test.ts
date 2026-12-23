import { emptyDevice, fakeClock, openTill, testItem, TestServer, type TestTill } from '../testing'

// Scans against a server that is slow, down, or knows better than this device.

const water = testItem()
const tea = testItem({ id: 'tea', sku: 'T-1', name: 'Tea', barcode: '8850000000002', price: 25 })

let server: TestServer
let till: TestTill

const setOnline = (online: boolean) => till.useNetworkStore.setState({ online })
const quantities = () =>
  till.cart().lines.map((line) => [line.inventoryItemId, line.quantity] as const)
const listIsDone = () =>
  vi.waitFor(() => expect(till.useScanList.getState().waiting).toEqual([]), { timeout: 5_000 })

beforeEach(async () => {
  await emptyDevice()
  server = new TestServer()
  server.items = [{ ...water }, { ...tea }]
  till = await openTill(server)
  await till.syncCatalog()
})

afterEach(() => {
  vi.useRealTimers()
})

/** Water is in the cart; tea is sold out on this device, but the server has it again. */
function tapSoldOutTea() {
  till.cart().addItem(water)
  server.lookupMs = 100
  return till.addProduct({ ...tea, quantity: 0 })
}

describe('scanning', () => {
  it('works through quick scans in order, without waiting for the server', async () => {
    server.lookupMs = 60_000
    till.enqueueScan('8850000000001')
    till.enqueueScan('8850000000002')
    till.enqueueScan(' 8850000000001 ')
    await listIsDone()

    expect(quantities()).toEqual([
      ['water', 2],
      ['tea', 1],
    ])
  })

  it('keeps the order when an item has to be asked for first', async () => {
    server.items.push(testItem({ id: 'new', name: 'New', barcode: '8850000000009' }))
    server.lookupMs = 30
    till.enqueueScan('8850000000009')
    till.enqueueScan('8850000000001')
    expect(till.useScanList.getState().waiting).toHaveLength(2)
    await listIsDone()

    expect(quantities().map(([id]) => id)).toEqual(['new', 'water'])
    // Known from now on, also without a connection.
    setOnline(false)
    till.enqueueScan('8850000000009')
    await listIsDone()
    expect(quantities()[0]).toEqual(['new', 2])
  })

  it('finds an SKU in any case, and digits scanned with the Thai keyboard on', async () => {
    till.enqueueScan('t-1')
    till.enqueueScan('คคถจจจจจจจจจๅ') // 8850000000001
    await listIsDone()
    expect(quantities()).toEqual([
      ['tea', 1],
      ['water', 1],
    ])
  })

  it('says so when a code is unknown, and the next scan is not affected', async () => {
    till.enqueueScan('999')
    till.enqueueScan('999')
    till.enqueueScan('8850000000001')
    await listIsDone()

    expect(quantities()).toEqual([['water', 1]])
    // It stays until someone closes it.
    const [notice] = till.useTillNotices.getState().notices
    expect(notice).toMatchObject({ kind: 'unknownBarcode', code: '999', count: 2 })
    till.dismissNotice(notice.id)
    expect(till.notices()).toEqual([])
  })

  it('does not call a code unknown when the server failed', async () => {
    server.lookupStatus = 500
    till.enqueueScan('8850000000009')
    await listIsDone()
    expect(till.notices()).toEqual(['lookupFailed'])
  })

  it('refuses an item closed for sale, also when this device learns it late', async () => {
    server.items.push(
      testItem({ id: 'old', name: 'Old', barcode: '8850000000008', isActive: false }),
    )
    till.enqueueScan('8850000000008')
    await listIsDone()
    expect(quantities()).toEqual([])
    expect(till.notices()).toEqual(['itemInactive'])

    server.items[0].isActive = false // after the copy was downloaded
    till.enqueueScan('8850000000001')
    await vi.waitFor(() => expect(till.notices()).toHaveLength(2))
    expect(quantities()).toEqual([])
  })

  it('checks price and stock of a new line with the server', async () => {
    server.items[0].price = 12
    server.items[0].quantity = 1
    till.enqueueScan('8850000000001')
    till.enqueueScan('8850000000001')
    await vi.waitFor(() => expect(till.cart().lines[0].unitPrice).toBe(12))

    expect(till.notices()).toContain('priceUpdated')
    expect(till.notices()).toContain('stockLimit')
    // The goods are on the counter: the quantity is for a person to change.
    expect(quantities()).toEqual([['water', 2]])
  })

  it('adds restocked goods although the last line was taken off meanwhile', async () => {
    const soldOut = tapSoldOutTea()
    till.cart().removeItem('water')
    expect(await soldOut).toBe(true)
    expect(quantities()).toEqual([['tea', 1]])
    expect(till.notices()).toEqual([])
  })

  it('does not put them on the bill of the next customer, or of another person', async () => {
    let soldOut = tapSoldOutTea()
    await till.pay()
    till.startNextSale()
    expect(await soldOut).toBe(false)
    expect(quantities()).toEqual([])

    soldOut = tapSoldOutTea()
    till.signIn('u2')
    await till.whenCartReady()
    expect(await soldOut).toBe(false)
    expect(quantities()).toEqual([])
  })

  it('asks the server before it says that nothing is left', async () => {
    server.items[0].quantity = 0
    await till.syncCatalog()
    till.enqueueScan('8850000000001')
    await listIsDone()
    expect(till.notices()).toEqual(['outOfStock'])

    server.items[0].quantity = 5 // restocked
    till.enqueueScan('8850000000001')
    await listIsDone()
    expect(quantities()).toEqual([['water', 1]])

    // Without a connection the copy on the device has the last word.
    setOnline(false)
    for (let n = 0; n < 5; n++) till.enqueueScan('8850000000001')
    await listIsDone()
    expect(quantities()).toEqual([['water', 5]])
    expect(till.notices()[0]).toBe('stockLimit')
  })
})

describe('a scan at another moment of the sale', () => {
  const start = async () => {
    till.enqueueScan('8850000000001')
    await listIsDone()
  }

  it('is refused while the payment step is open', async () => {
    await start()
    till.openPayment()
    till.enqueueScan('8850000000002')
    expect(quantities()).toEqual([['water', 1]])
    expect(till.notices()).toEqual(['scanDuringPayment'])

    till.closePayment()
    till.enqueueScan('8850000000002')
    await listIsDone()
    expect(quantities()).toHaveLength(2)
  })

  it('waits for the next cart while a bill is being sent', async () => {
    await start()
    const paying = till.pay()
    till.enqueueScan('8850000000002')
    await paying

    // The result stays on screen; the item starts the next bill when that begins.
    expect(till.tillState().phase).toBe('done')
    expect(quantities()).toEqual([])
    till.startNextSale()
    await listIsDone()
    expect(quantities()).toEqual([['tea', 1]])
    expect(server.received[0].items).toHaveLength(1)
  })

  it('closes the result of a sale and starts the next bill', async () => {
    await start()
    await till.pay()
    till.enqueueScan('8850000000002')
    await listIsDone()
    expect(till.tillState()).toMatchObject({ phase: 'selling', outcome: null })
    expect(quantities()).toEqual([['tea', 1]])
  })

  it('is given back as well when the bill was refused after the limit', async () => {
    server.orders = [{ status: 409, code: 'not_enough_points', late: true }]
    await start()
    fakeClock()
    const paying = till.pay({ customerId: 'c1', pointsRedeemed: 5 })
    till.enqueueScan('8850000000002')
    await vi.advanceTimersByTimeAsync(8_100)
    await paying
    expect(till.tillState().phase).toBe('unanswered')
    expect(till.useScanList.getState().waiting).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(5_000)
    expect(till.tillState().phase).toBe('paying')
    // Or the bill could not be paid, and nothing would say why.
    expect(till.useScanList.getState().waiting).toEqual([])
    expect(till.notices()).toContain('scanNotAdded')

    vi.useRealTimers()
    till.closePayment()
    till.enqueueScan('8850000000001')
    await listIsDone()
    expect(quantities()).toEqual([['water', 2]])
  })

  it('is given back when the bill was refused: it is the next customer’s', async () => {
    server.orders = [{ status: 409, code: 'insufficient_stock' }]
    await start()
    const paying = till.pay()
    till.enqueueScan('8850000000002')
    await paying
    expect(quantities()).toEqual([['water', 1]])
    expect(till.notices()).toContain('scanNotAdded')
  })
})
