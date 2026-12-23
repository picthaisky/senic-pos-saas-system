// One bill of this device is on its way at a time, whichever tab sends it: a sale at the till
// and the sending of waiting sales share one lock. The browser provides it across tabs (Web
// Locks); where it does not, on a page without HTTPS for example, the lock holds within this tab
// and the server's own check of clientOrderId covers the rest.

const LOCK = 'senic.pos.send'

let last: Promise<unknown> = Promise.resolve()

function lockThisTab<T>(work: () => Promise<T>): Promise<T> {
  const run = last.then(work)
  last = run.catch(() => {})
  return run
}

/** Runs `work` when it is its turn. `work` must not throw, and must end by itself. */
export async function withSendLock<T>(work: () => Promise<T>): Promise<T> {
  const locks = navigator.locks as LockManager | undefined
  if (!locks) return lockThisTab(work)
  let started = false
  try {
    return await locks.request(LOCK, () => {
      started = true
      return work()
    })
  } catch (error) {
    if (started) throw error
    // Locks exist but may not be used here (a page without an origin of its own).
    return lockThisTab(work)
  }
}
