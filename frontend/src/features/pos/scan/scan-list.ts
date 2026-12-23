import { create } from 'zustand'
import { useAuthStore } from '@/stores/auth'
import { whenCartReady } from '../cart-store'
import { startNextSale, useTillStore } from '../till-store'
import { sellCode } from '../products'
import { clearNotices, notify } from './notices'

// Scans are worked through one after another, in the order they were made. The scan field is free
// at once, however long the server takes for the scan before.

interface ScanListState {
  /** Codes not finished yet, oldest first; the first one is being looked up. */
  waiting: string[]
}

export const useScanList = create<ScanListState>(() => ({ waiting: [] }))

/**
 * Takes a scanned or typed code. What happens to it depends on where the sale is:
 * - selling: it is looked up and added;
 * - the result of a sale is on screen: that closes, and the item starts the next bill;
 * - a bill is being sent: it waits for the next cart;
 * - the payment step is open, or a bill has no answer yet: it is refused, with a tone.
 */
export function enqueueScan(raw: string) {
  const code = raw.trim()
  if (!code) return
  const { phase } = useTillStore.getState()
  if (phase === 'paying' || phase === 'unanswered') {
    notify({ kind: 'scanDuringPayment', code })
    return
  }
  useScanList.setState(({ waiting }) => ({ waiting: [...waiting, code] }))
  if (phase === 'done') startNextSale()
  void workThrough()
}

let working = false

async function workThrough() {
  if (working) return
  working = true
  try {
    await whenCartReady()
    for (;;) {
      const [code] = useScanList.getState().waiting
      if (code === undefined || useTillStore.getState().phase !== 'selling') return
      // It stays on the list until its item is in the cart: the payment waits for the list.
      await sellCode(code, () =>
        useScanList.setState(({ waiting }) => ({ waiting: waiting.slice(1) })),
      )
    }
  } finally {
    working = false
  }
}

useTillStore.subscribe((state, previous) => {
  if (state.phase === previous.phase) return
  if (previous.phase === 'done') {
    void workThrough()
    return
  }
  // The bill was turned down and its cart is open again. What was scanned meanwhile belongs to
  // the next customer: adding it here would charge the wrong one. The refusal may come late, when
  // the bill counted as one without an answer.
  const wasSent = previous.phase === 'sending' || previous.phase === 'unanswered'
  if (wasSent && (state.phase === 'selling' || state.phase === 'paying')) {
    const { waiting } = useScanList.getState()
    useScanList.setState({ waiting: [] })
    for (const code of waiting) notify({ kind: 'scanNotAdded', code })
  }
})

useAuthStore.subscribe((state, previous) => {
  if (state.user?.id === previous.user?.id) return
  useScanList.setState({ waiting: [] })
  clearNotices()
})
