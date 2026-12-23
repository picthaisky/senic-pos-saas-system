import type { InventoryItem } from '@/features/inventory/types'
import { getStatus } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { tillItemsApi } from './api'
import { useCartStore, whenCartReady } from './cart-store'
import { findOnDevice, keepOnDevice } from './offline/catalog'
import { notify } from './scan/notices'
import { startNextSale, useTillStore } from './till-store'

// How an item gets into the cart. The copy on this device answers first, so a scan costs no
// waiting. The server is asked behind the cashier's back whether the price and the stock are
// still right, and before the till refuses something it believes to be sold out.

const online = () => useNetworkStore.getState().online

/** Goes up when a bill is sent and when another person takes over the till. */
let turns = 0
useTillStore.subscribe((state, previous) => {
  if (state.phase === 'sending' && previous.phase !== 'sending') turns++
})
useAuthStore.subscribe((state, previous) => {
  if (state.user?.id !== previous.user?.id) turns++
})

/**
 * Whether an item asked for now still belongs in the cart when the answer is there. Not told by
 * the id of the cart: that also changes when its last line is taken off, and the customer is
 * still the same.
 */
function currentCustomer() {
  const turn = turns
  return () =>
    turns === turn && !useCartStore.getState().locked && useTillStore.getState().phase === 'selling'
}

/** The bill something is being looked up for. An answer that comes after it changes nothing. */
function currentBill() {
  const { clientOrderId } = useCartStore.getState()
  return () => {
    const cart = useCartStore.getState()
    return cart.clientOrderId === clientOrderId && !cart.locked
  }
}

/** Brings the line of an item up to date, and says what changed. */
export function updateLine(item: InventoryItem) {
  const cart = useCartStore.getState()
  const line = cart.lines.find((candidate) => candidate.inventoryItemId === item.id)
  if (!line || cart.locked) return
  if (!item.isActive) {
    cart.removeItem(item.id)
    notify({ kind: 'itemInactive', name: item.name })
    return
  }
  cart.refreshLine(item)
  if (line.unitPrice !== item.price) {
    notify({
      kind: 'priceUpdated',
      name: item.name,
      oldPrice: line.unitPrice,
      newPrice: item.price,
    })
  }
  if (line.quantity > item.quantity) {
    notify({ kind: 'stockLimit', name: item.name, available: item.quantity })
  }
}

/** The item as the server has it now; undefined when it could not be asked. Never throws. */
async function askServer(item: InventoryItem): Promise<InventoryItem | undefined> {
  if (!online()) return undefined
  try {
    const askedAt = Date.now()
    const current = await tillItemsApi.current(item)
    return current && (await keepOnDevice(current, askedAt))
  } catch {
    return undefined
  }
}

async function checkLine(item: InventoryItem) {
  const stillThisBill = currentBill()
  const current = await askServer(item)
  if (current && stillThisBill()) updateLine(current)
}

/** Adds one piece if the figures at hand allow it, without waiting for anything. */
function addNow(item: InventoryItem, source: 'device' | 'server'): boolean {
  const cart = useCartStore.getState()
  if (!item.isActive) return false
  const isNewLine = !cart.lines.some((line) => line.inventoryItemId === item.id)
  if (!cart.addItem(item)) return false
  if (source === 'device' && isNewLine) void checkLine(item)
  return true
}

/**
 * Adds one piece. A card tap calls this without waiting for it: the item is in the cart before
 * the first `await`. Resolves to false when it was not added; a notice then says why.
 *
 * `source` is where the item's figures come from. Those of the server are not checked again.
 */
export async function addProduct(
  item: InventoryItem,
  source: 'device' | 'server' = 'device',
): Promise<boolean> {
  startNextSale()
  if (useCartStore.getState().restoring) await whenCartReady()
  if (useCartStore.getState().locked) return false
  if (addNow(item, source)) return true
  if (!item.isActive) {
    notify({ kind: 'itemInactive', name: item.name })
    return false
  }

  // Goods that were just restocked must not be refused because this copy is a few minutes old.
  const stillThisCustomer = currentCustomer()
  const current = source === 'device' ? await askServer(item) : undefined
  // Paid for in the meantime: the item is not on that bill, and the cashier has to know.
  if (!stillThisCustomer()) {
    notify({ kind: 'outOfStock', name: item.name })
    return false
  }
  if (current && !current.isActive) {
    notify({ kind: 'itemInactive', name: current.name })
    return false
  }
  if (current && useCartStore.getState().addItem(current)) return true
  const { name, quantity: available } = current ?? item
  notify(available > 0 ? { kind: 'stockLimit', name, available } : { kind: 'outOfStock', name })
  return false
}

export type CodeLookup =
  | { kind: 'found'; item: InventoryItem; source: 'device' | 'server' }
  /** Nothing has this code. */
  | { kind: 'unknown' }
  /** This device does not know it and the server could not say. */
  | { kind: 'failed' }

/** The keys 1 to 9 and 0 of a Thai keyboard, which is what a scanner types on one. */
const THAI_DIGIT_KEYS = 'ๅ/-ภถุึคตจ'

/** The digits behind a code scanned with the Thai keyboard layout on; null if it is not one. */
export function digitsFromThaiLayout(code: string): string | null {
  if (code.length < 8) return null
  const digits = [...code].map((character) => THAI_DIGIT_KEYS.indexOf(character))
  return digits.includes(-1) ? null : digits.map((index) => (index + 1) % 10).join('')
}

/** Finds the item of a barcode, or of an SKU this device knows: here first, then on the server. */
export async function lookupCode(code: string): Promise<CodeLookup> {
  const known = await findOnDevice(code)
  if (known) return { kind: 'found', item: known, source: 'device' }
  // No barcode has a space in it: this is someone typing a name.
  if (!online() || /\s/.test(code)) return { kind: 'unknown' }
  try {
    const askedAt = Date.now()
    const item = await keepOnDevice(await tillItemsApi.byBarcode(code), askedAt)
    return { kind: 'found', item, source: 'server' }
  } catch (error) {
    return getStatus(error) === 404 ? { kind: 'unknown' } : { kind: 'failed' }
  }
}

/**
 * Looks a code up and adds its item, or says why there is nothing to add. Never throws. `done`
 * is called in the same moment, so the screen never shows the item while the payment still
 * waits for it.
 */
export async function sellCode(typed: string, done: () => void): Promise<void> {
  const code = digitsFromThaiLayout(typed) ?? typed
  const found = await lookupCode(code)
  if (useTillStore.getState().phase !== 'selling') {
    notify({ kind: 'scanNotAdded', code })
  } else if (found.kind !== 'found') {
    notify({ kind: found.kind === 'unknown' ? 'unknownBarcode' : 'lookupFailed', code })
  } else if (!addNow(found.item, found.source)) {
    await addProduct(found.item, found.source)
  }
  done()
}
