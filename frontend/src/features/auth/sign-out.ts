import { discardCart } from '@/features/pos/cart-session'
import { useCartStore } from '@/features/pos/cart-store'
import { useOrderQueue } from '@/features/pos/offline/queue'
import { useTillStore, whenNotSending } from '@/features/pos/till-store'
import { disablePush } from '@/lib/push'
import { useAuthStore } from '@/stores/auth'
import { authApi } from './api'
import { signedOutByHand } from './session-end'

export interface SignOutQuestion {
  /** Pieces in the cart; signing out empties it. */
  cartItems: number
  /** Sales waiting on this device; they stay and are sent after the next sign-in. */
  waitingSales: number
  /** A bill with points that may or may not have been recorded; signing out gives it up. */
  unansweredBill: boolean
}

/**
 * What to ask about before signing out, all of it in one dialog; null = sign out at once. The
 * cart is emptied by `signOut` itself, so the dialog only has to ask.
 */
export function useSignOutQuestion(): SignOutQuestion | null {
  const support = useAuthStore((state) => state.user?.isSupport === true)
  const cartItems = useCartStore((state) => state.lines.reduce((sum, l) => sum + l.quantity, 0))
  const waitingSales = useOrderQueue((state) => state.orders.length)
  const unansweredBill = useTillStore((state) => state.phase === 'unanswered')
  if (support || (cartItems === 0 && waitingSales === 0)) return null
  return { cartItems, waitingSales, unansweredBill }
}

/** Ends the session on this device, as far as the server can be reached. Never fails. */
export async function signOut() {
  // A support session has no cookie and no push subscription of its own: the ones in this
  // browser, if any, are a user's of the shop and stay as they are.
  if (useAuthStore.getState().user?.isSupport) {
    useAuthStore.getState().clearSession()
    signedOutByHand()
    return
  }
  // A sale on its way still needs this session. It has its answer, or is safe on this device,
  // within seconds.
  await whenNotSending()
  // While the access token still works: stop this browser receiving this user's alerts,
  // so the next person to use the device does not get them.
  await disablePush().catch(() => {})
  try {
    await authApi.logout()
  } catch {
    // Sign out locally even if the server call fails; the access token is dropped either way.
  }
  // Only here: a session that ends by itself keeps the cart for the same person.
  discardCart()
  useAuthStore.getState().clearSession()
  signedOutByHand()
}
