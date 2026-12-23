// Duplicating a tab copies its session storage, and with it the open cart and the id its sale
// will have. Two sales under one id are one sale to the server: the second customer's goods would
// not be recorded. So the tab that has a cart holds a browser lock on its id, and a tab that
// cannot get the lock starts an empty cart.
//
// Without Web Locks (a page without HTTPS) there is no way to tell, and the cart is brought back.

/** A page that is being reloaded may need a moment to let go of its lock. */
const WAIT_MS = 500

/** Resolves to a function that lets the id go, or to null when another tab has it. */
export function claimBill(clientOrderId: string): Promise<(() => void) | null> {
  const locks = navigator.locks as LockManager | undefined
  if (!locks) return Promise.resolve(() => {})
  return new Promise((resolve) => {
    const waiting = new AbortController()
    const timer = setTimeout(() => waiting.abort(), WAIT_MS)
    locks
      .request(`senic.pos.cart.${clientOrderId}`, { signal: waiting.signal }, () => {
        clearTimeout(timer)
        return new Promise<void>((release) => resolve(release))
      })
      // Any other failure means that locks do not work here at all.
      .catch(() => resolve(waiting.signal.aborted ? null : () => {}))
  })
}
