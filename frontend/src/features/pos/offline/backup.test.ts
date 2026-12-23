import { inventoryApi } from '@/features/inventory/api'
import { ordersApi } from '@/features/orders/api'
import * as files from '@/lib/export-csv'
import { toIsoDate } from '@/lib/format'
import { useAuthStore } from '@/stores/auth'
import { signIn } from '@/test/render-app'
import { backupQueue, RestoreError, restoreQueue } from './backup'
import { offlineDb, type QueuedOrder } from './db'
import { loadQueue, syncQueue, useOrderQueue } from './queue'

// A till breaks with sales still waiting; the backup file it exported is restored on another
// device. Against the in-memory mock API and a fake IndexedDB. Seed: "กาแฟกระป๋อง" costs ฿18.

const TENANT = 't1' // the tenant signIn() uses

async function queued(quantity = 1): Promise<QueuedOrder> {
  const coffee = (await inventoryApi.list({ search: 'กาแฟกระป๋อง' }))[0]
  const clientOrderId = crypto.randomUUID()
  const order: QueuedOrder = {
    clientOrderId,
    tenantId: TENANT,
    request: {
      customerId: null,
      paymentMethod: 'Cash',
      discountAmount: 0,
      notes: null,
      clientOrderId,
      items: [{ inventoryItemId: coffee.id, quantity, discount: 0 }],
    },
    summary: { lines: [{ name: coffee.name, quantity, unitPrice: 18 }], total: 18 * quantity },
    createdAt: new Date().toISOString(),
    status: 'pending',
  }
  await offlineDb.putOrder(order)
  return order
}

/** What the export button would save, as the file the other device opens. */
function exported(orders: QueuedOrder[]): Blob {
  let saved: Blob | undefined
  const save = vi.spyOn(files, 'saveFile').mockImplementation((_name, blob) => {
    saved = blob
  })
  backupQueue(orders)
  expect(save.mock.calls[0][0]).toMatch(/^offline-sales-backup-\d{4}-\d{2}-\d{2}\.json$/)
  save.mockRestore()
  return saved!
}

/** The broken device is gone: this device starts with nothing waiting. */
async function emptyQueue() {
  for (const order of await offlineDb.listOrders(TENANT)) {
    await offlineDb.deleteOrder(order.clientOrderId)
  }
  await loadQueue()
}

const billsToday = async () =>
  (await ordersApi.list({ from: toIsoDate(new Date()), to: toIsoDate(new Date()) })).length

beforeEach(async () => {
  signIn()
  await emptyQueue()
})

describe('backup of the sales waiting to be sent', () => {
  it('is restored on another device, which then sends the sales', async () => {
    const first = await queued(1)
    const second = await queued(2)
    const file = exported([first, second])
    await emptyQueue()
    const before = await billsToday()

    expect(await restoreQueue(file)).toEqual({ added: 2, alreadyHere: 0 })
    expect(useOrderQueue.getState().orders.map((order) => order.clientOrderId)).toEqual([
      first.clientOrderId,
      second.clientOrderId,
    ])

    expect(await syncQueue()).toEqual({ sent: 2, failed: 0 })
    expect(await billsToday()).toBe(before + 2)
  })

  it('does not sell twice what the first device had already sent', async () => {
    const sale = await queued(1)
    const file = exported([sale])
    // The first device did get this one through before it broke.
    expect(await syncQueue()).toEqual({ sent: 1, failed: 0 })
    const before = await billsToday()

    expect(await restoreQueue(file)).toEqual({ added: 1, alreadyHere: 0 })
    expect(await syncQueue()).toEqual({ sent: 1, failed: 0 })

    // The server knew the sale by its id and answered with the bill it already had.
    expect(await billsToday()).toBe(before)
    expect(useOrderQueue.getState().orders).toEqual([])
  })

  it('leaves alone the sales this device already has', async () => {
    const sale = await queued(1)
    const file = exported([sale])

    expect(await restoreQueue(file)).toEqual({ added: 0, alreadyHere: 1 })
    expect(await offlineDb.listOrders(TENANT)).toHaveLength(1)
  })

  it('keeps why a sale was refused', async () => {
    const refused: QueuedOrder = {
      ...(await queued(1)),
      status: 'failed',
      error: 'กาแฟกระป๋อง มีไม่พอ (เหลือ 0)',
      errorCode: 'insufficient_stock',
      errorParams: { name: 'กาแฟกระป๋อง', available: 0 },
    }
    const file = exported([refused])
    await emptyQueue()

    await restoreQueue(file)

    expect(useOrderQueue.getState().orders[0]).toMatchObject({
      status: 'failed',
      errorCode: 'insufficient_stock',
      errorParams: { name: 'กาแฟกระป๋อง', available: 0 },
    })
  })

  it('carries what the server needs to record a sale as it was, and does without in an old file', async () => {
    const sale = await queued(1)
    const offline = {
      soldAt: sale.createdAt,
      soldByUserId: crypto.randomUUID(),
      vatMode: 'Inclusive' as const,
      vatRatePercent: 7,
      netAmount: 18,
    }
    const request = {
      ...sale.request,
      offline,
      items: sale.request.items.map((item) => ({ ...item, unitPrice: 18 })),
    }
    const file = exported([{ ...sale, request }, await queued(1)])
    // Still the first version of the format, or a device with an older app could not read it.
    expect(JSON.parse(await file.text())).toMatchObject({ version: 1 })
    await emptyQueue()

    expect(await restoreQueue(file)).toEqual({ added: 2, alreadyHere: 0 })
    const [first, second] = useOrderQueue.getState().orders
    expect(first.request).toEqual(request)
    expect(second.request.offline).toBeUndefined()

    // A file somebody has worked on.
    await emptyQueue()
    const forged = (await file.text()).replace('"netAmount": 18', '"netAmount": -18')
    await expect(restoreQueue(new Blob([forged]))).rejects.toBeInstanceOf(RestoreError)
  })

  it('refuses a file of another shop, and anything that is not a backup', async () => {
    const file = exported([await queued(1)])
    await emptyQueue()
    const text = await file.text()
    const reasonOf = (content: string) =>
      restoreQueue(new Blob([content])).then(
        () => 'restored',
        (error: unknown) => (error instanceof RestoreError ? error.reason : 'another error'),
      )

    expect(await reasonOf(text.replace(`"tenantId": "${TENANT}"`, '"tenantId": "t2"'))).toBe(
      'otherShop',
    )
    expect(await reasonOf('SKU,ชื่อสินค้า\nA,ข')).toBe('unreadable')
    expect(await reasonOf('{"format":"something-else","orders":[]}')).toBe('unreadable')
    // A sale whose quantity was edited into nonsense.
    expect(await reasonOf(text.replace('"quantity": 1', '"quantity": -5'))).toBe('unreadable')
    // A sale that would be sent under another id than it is kept under.
    const order = JSON.parse(text) as { orders: { clientOrderId: string }[] }
    order.orders[0].clientOrderId = crypto.randomUUID()
    expect(await reasonOf(JSON.stringify(order))).toBe('unreadable')

    expect(await offlineDb.listOrders(TENANT)).toEqual([])

    // Signed out: there is no shop to restore into.
    useAuthStore.getState().clearSession()
    expect(await reasonOf(text)).toBe('unreadable')
  })
})
