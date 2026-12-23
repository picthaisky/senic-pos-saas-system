import type { BillDiscount } from '@/features/shop/pricing'
import { useAuthStore, type User } from '@/stores/auth'
import { claimBill } from './cart-claim'
import { type CartLine, useCartStore } from './cart-store'
import { loadCatalog } from './offline/catalog'
import { offlineDb } from './offline/db'
import { updateLine } from './products'
import { notify } from './scan/notices'
import { type Bill, resetTill, useTillStore } from './till-store'
import type { PaymentMethod } from './types'

// The open cart is kept in the tab's session storage, per shop and user, so a reload, an update
// of the app or an expired session does not lose it. Another tab, and another person signing in
// to this one, do not get it. Points are not kept: their balance may have changed.
//
// The danger of a kept cart is a sale that is already made. After a crash the same bill can be
// both here and in the queue; if it came back to be edited and paid, the server would answer
// with the first bill and the added goods would be free. So the cart is marked at the moment its
// sale is in the queue, and a marked cart never comes back.

interface KeptCart {
  clientOrderId: string
  lines: CartLine[]
  customerId: string | null
  customerName: string | null
  billDiscount: BillDiscount
  paymentMethod: PaymentMethod
  /** The sale is in the queue, or was. */
  queued?: true
  /** A bill that could not be queued and may have been recorded: only it can be sent again. */
  unanswered?: Bill
}

const PREFIX = 'senic.pos.cart.'

interface Owner {
  tenantId: string
  userId: string
}
/** Whose cart is in memory. Null: nobody who can sell is signed in, and nothing is kept. */
let owner: Owner | null = null
/** What is known about the sale of the cart in memory. */
let mark: Pick<KeptCart, 'queued' | 'unanswered'> = {}

const keyOf = ({ tenantId, userId }: Owner) => `${PREFIX}${tenantId}.${userId}`

function read(of: Owner): KeptCart | null {
  try {
    const raw = sessionStorage.getItem(keyOf(of))
    const kept = raw ? (JSON.parse(raw) as KeptCart) : null
    return kept && Array.isArray(kept.lines) && kept.clientOrderId ? kept : null
  } catch {
    return null
  }
}

function forget(of: Owner) {
  try {
    sessionStorage.removeItem(keyOf(of))
  } catch {
    // Blocked storage: then nothing was kept either.
  }
}

function keep() {
  const cart = useCartStore.getState()
  if (!owner || cart.restoring) return
  if (cart.lines.length === 0) {
    forget(owner)
    return
  }
  const { clientOrderId, lines, customerId, customerName, billDiscount, paymentMethod } = cart
  const kept: KeptCart = {
    clientOrderId,
    lines,
    customerId,
    customerName,
    billDiscount,
    paymentMethod,
    ...mark,
  }
  try {
    sessionStorage.setItem(keyOf(owner), JSON.stringify(kept))
  } catch {
    // Full or blocked storage: the cart lives in memory only, as long as the page does.
  }
}

/** The sale of this cart is in the queue now. Written before the sale is sent. */
export function markCartQueued(clientOrderId: string) {
  if (useCartStore.getState().clientOrderId !== clientOrderId) return
  mark = { queued: true }
  keep()
}

/** This bill is about to be sent without a copy in the queue. */
export function markCartUnanswered(bill: Bill) {
  if (useCartStore.getState().clientOrderId !== bill.request.clientOrderId) return
  mark = { unanswered: bill }
  keep()
}

/** The server refused the sale: the cart is an open cart again. */
export function unmarkCart(clientOrderId: string) {
  if (useCartStore.getState().clientOrderId !== clientOrderId) return
  mark = {}
  keep()
}

/** Empties the cart for good, whatever state its sale is in. For signing out. */
export function discardCart() {
  if (owner) forget(owner)
  mark = {}
  resetTill()
  useCartStore.getState().reset()
}

// ---------- The lock on the id of the cart (see cart-claim.ts) ----------

let release = () => {}
let claimed: string | null = null

function letGoOfBill() {
  release()
  release = () => {}
  claimed = null
}

function hold(clientOrderId: string) {
  if (claimed === clientOrderId) return
  letGoOfBill()
  claimed = clientOrderId
  void claimBill(clientOrderId).then((letGo) => {
    if (claimed === clientOrderId) release = letGo ?? release
    else letGo?.()
  })
}

// ---------- Bringing a cart back ----------

async function restore(of: Owner, kept: KeptCart) {
  const letGo = await claimBill(kept.clientOrderId)
  // An unreadable queue cannot hold the sale either.
  const inQueue = await offlineDb.getOrder(kept.clientOrderId).catch(() => undefined)
  await loadCatalog()
  if (owner !== of) {
    letGo?.()
    return
  }

  const alreadySold = kept.queued || !!inQueue
  if (!letGo || alreadySold) {
    letGo?.()
    forget(of)
    useCartStore.getState().reset()
    // The other tab still has its cart; here there is nothing to tell.
    if (letGo) notify({ kind: 'saleKept' })
    return
  }

  release()
  release = letGo
  claimed = kept.clientOrderId
  const { clientOrderId, lines, customerId, customerName, billDiscount, paymentMethod } = kept
  useCartStore.setState({
    clientOrderId,
    lines,
    customerId,
    customerName,
    billDiscount,
    paymentMethod,
    // Those of a bill without an answer are part of it, also when the server turns it down.
    pointsToRedeem: kept.unanswered?.request.pointsRedeemed ?? 0,
    locked: !!kept.unanswered,
    restoring: false,
  })
  if (kept.unanswered) {
    markCartUnanswered(kept.unanswered)
    useTillStore.setState({ phase: 'unanswered', bill: kept.unanswered })
    return
  }
  notify({ kind: 'cartRestored' })
  // The prices may be from before the reload, or from before the weekend.
  void updateLinesFromDevice()
}

/**
 * Brings all lines of the cart in line with the copy of the items on this device. If that copy
 * was downloaded after `freshSince`, an item it does not have is not for sale any more, and its
 * line goes: otherwise the server would refuse the bill again and again without naming the item.
 */
export function updateLinesFromDevice(freshSince = Infinity): Promise<void> {
  return loadCatalog().then(({ items, syncedAt }) => {
    const isFresh = !!syncedAt && Date.parse(syncedAt) >= freshSince
    for (const line of useCartStore.getState().lines) {
      const item = items.find((candidate) => candidate.id === line.inventoryItemId)
      if (item) {
        updateLine(item)
      } else if (isFresh && !useCartStore.getState().locked) {
        useCartStore.getState().removeItem(line.inventoryItemId)
        notify({ kind: 'itemInactive', name: line.name })
      }
    }
  })
}

/** Removes the kept carts of other people, except a bill whose result nobody knows yet. */
function forgetOthers(of: Owner) {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith(PREFIX) || key === keyOf(of)) continue
      const kept = JSON.parse(sessionStorage.getItem(key) ?? 'null') as KeptCart | null
      if (!kept?.unanswered) sessionStorage.removeItem(key)
    }
  } catch {
    // Blocked storage: nothing is kept.
  }
}

function changeOwner(user: User | null) {
  const next =
    user && !user.isSupport && user.role !== 'Viewer'
      ? { tenantId: user.tenantId, userId: user.id }
      : null
  if (next?.tenantId === owner?.tenantId && next?.userId === owner?.userId) return

  // First, so that emptying the cart in memory does not empty the kept one: after an expired
  // session the same person gets it back.
  owner = null
  mark = {}
  resetTill()
  useCartStore.getState().reset()
  // Or this tab would keep the cart from itself when the same person signs in again.
  letGoOfBill()
  if (!next) return

  forgetOthers(next)
  const kept = read(next)
  if (kept) useCartStore.setState({ locked: true, restoring: true })
  owner = next
  if (kept) void restore(next, kept)
  else hold(useCartStore.getState().clientOrderId)
}

useCartStore.subscribe((state, previous) => {
  if (state.clientOrderId !== previous.clientOrderId) {
    mark = {}
    if (owner) hold(state.clientOrderId)
  }
  keep()
})

changeOwner(useAuthStore.getState().user)
useAuthStore.subscribe((state, previous) => {
  if (state.user !== previous.user) changeOwner(state.user)
})
