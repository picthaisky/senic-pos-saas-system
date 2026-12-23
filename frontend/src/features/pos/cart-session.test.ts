import { emptyDevice, openTill, TENANT, testItem, TestServer, type TestTill } from './testing'

let server: TestServer
let till: TestTill

const reload = async (userId: string | null = 'u1') => {
  till = await openTill(server, userId)
  await till.whenCartReady()
}
const keptCarts = () => Object.keys(sessionStorage).filter((key) => key.includes('.pos.cart.'))

function fillCart() {
  const cart = till.cart()
  cart.addItem(testItem())
  cart.setQuantity('water', 3)
  cart.setLineDiscount('water', 2)
  cart.setBillDiscount({ kind: 'percent', value: 10 })
  cart.setCustomer('c1', 'Somchai')
  cart.setPaymentMethod('QRCode')
  cart.setPointsToRedeem(7)
}

beforeEach(async () => {
  await emptyDevice()
  server = new TestServer()
  till = await openTill(server)
})

describe('the open cart', () => {
  it('is there again after a reload, with its id and without points', async () => {
    fillCart()
    const { clientOrderId } = till.cart()
    await reload()

    expect(till.cart()).toMatchObject({
      clientOrderId,
      customerId: 'c1',
      customerName: 'Somchai',
      paymentMethod: 'QRCode',
      billDiscount: { kind: 'percent', value: 10 },
      pointsToRedeem: 0,
      locked: false,
    })
    expect(till.cart().lines).toMatchObject([{ quantity: 3, discount: 2 }])
    expect(till.notices()).toEqual(['cartRestored'])
  })

  it('is priced again from the copy of the items', async () => {
    fillCart()
    server.items[0].price = 11
    await till.syncCatalog()
    expect(till.cart().lines[0].unitPrice).toBe(10)
    await reload()
    await vi.waitFor(() => expect(till.cart().lines[0].unitPrice).toBe(11))
    expect(till.notices()).toContain('priceUpdated')
  })

  it('is kept when the session expires, for the same person only', async () => {
    fillCart()
    till.useAuthStore.getState().clearSession()
    expect(till.cart().lines).toEqual([])

    till.signIn('u1')
    await till.whenCartReady()
    expect(till.cart().lines).toHaveLength(1)

    till.useAuthStore.getState().clearSession()
    till.signIn('u2')
    await till.whenCartReady()
    expect(till.cart().lines).toEqual([])
    expect(keptCarts()).toEqual([])
  })

  it('does not follow a person to another shop', async () => {
    fillCart()
    till.signIn('u1', 't2')
    await till.whenCartReady()
    expect(till.cart().lines).toEqual([])
  })

  it('is gone after signing out, together with the last bill', async () => {
    till.cart().addItem(testItem())
    await till.pay()
    till.startNextSale()
    fillCart()
    await till.signOut()

    expect(till.cart().lines).toEqual([])
    expect(till.tillState().lastBill).toBeNull()
    expect(keptCarts()).toEqual([])
    till.signIn('u1')
    await till.whenCartReady()
    expect(till.cart().lines).toEqual([])
  })

  it('signs out only after a sale on its way has its answer', async () => {
    till.cart().addItem(testItem())
    void till.pay()
    await till.signOut()
    expect(server.bills.size).toBe(1)
    expect(await till.offlineDb.listOrders(TENANT)).toEqual([])
  })

  it('leaves nothing behind when it is emptied, and survives unreadable data', async () => {
    fillCart()
    expect(keptCarts()).toEqual([`senic.pos.cart.${TENANT}.u1`])
    till.cart().clear()
    expect(keptCarts()).toEqual([])

    sessionStorage.setItem(`senic.pos.cart.${TENANT}.u1`, '{"lines":')
    await reload()
    expect(till.cart()).toMatchObject({ lines: [], locked: false })
  })
})

describe('a duplicated tab', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'locks')
  })

  it('starts with an empty cart and its own id while the first tab has the cart', async () => {
    const held = new Map<string, Promise<unknown>>()
    const request = (name: string, ...rest: unknown[]) =>
      new Promise((resolve, reject) => {
        const { signal } = (rest.length > 1 ? rest[0] : {}) as { signal?: AbortSignal }
        const work = rest.at(-1) as () => Promise<unknown>
        signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')))
        const run = (held.get(name) ?? Promise.resolve()).then(() =>
          signal?.aborted ? undefined : work(),
        )
        held.set(name, run)
        run.then(resolve, reject)
      })
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } })
    till = await openTill(server)
    fillCart()
    const first = till

    // Both tabs live in this test's one session storage, so what the first one keeps is copied.
    const copy = { ...sessionStorage } as Record<string, string>
    await reload()
    expect(till.cart().lines).toEqual([])
    expect(till.cart().clientOrderId).not.toBe(first.cart().clientOrderId)
    expect(till.notices()).toEqual([])

    // The first tab goes away and lets go of its cart; now a reload may have it.
    first.useAuthStore.getState().clearSession()
    for (const [key, value] of Object.entries(copy)) sessionStorage.setItem(key, value)
    await reload()
    expect(till.cart().lines).toHaveLength(1)
  })
})
