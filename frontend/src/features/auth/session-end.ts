import { create } from 'zustand'
import { api, getProblem } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'

/**
 * Why the last session on this device ended, for the sign-in page to say: people who find
 * themselves there in the middle of their work should not have to wonder what they did.
 * - `ended`: it ran out, or the server ended it (a new password, sign-out on all devices).
 * - `plan`: the shop's plan does not allow it to be used now.
 * - `support`: a support session was over.
 */
export type SessionEnd = 'ended' | 'plan' | 'support'

interface SessionEndState {
  /** Null after signing out by hand, and on a device where nobody was signed in. */
  reason: SessionEnd | null
}

export const useSessionEnd = create<SessionEndState>(() => ({ reason: null }))

/** `signOut` calls this last: whoever pressed the button knows why. */
export const signedOutByHand = () => useSessionEnd.setState({ reason: null })

// Read when the app starts, before the first refresh can take it away: the profile of whoever
// was signed in here (USER_KEY in stores/auth.ts). A till opened in the morning after its
// session ran out in the night has only this to tell the two cases apart.
let someoneWasSignedIn = false
try {
  someoneWasSignedIn = localStorage.getItem('senic.user') !== null
} catch {
  // Storage is blocked: the page then simply gives no reason.
}

// The server's answer to the last refresh. `refreshSession` ends the session on every refusal
// and keeps the reason to itself.
let refusedFor: string | undefined
api.interceptors.response.use(undefined, (error: unknown) => {
  const { config } = error as { config?: { url?: string } }
  if (config?.url === '/auth/refresh') refusedFor = getProblem(error)?.code
  throw error
})

useAuthStore.subscribe((now, before) => {
  if (now.status === before.status) return
  if (now.status === 'authenticated') {
    refusedFor = undefined
    useSessionEnd.setState({ reason: null })
  } else if (now.status === 'anonymous') {
    const reason = now.afterSupport
      ? 'support'
      : refusedFor === 'subscription_inactive'
        ? 'plan'
        : before.status === 'authenticated' || someoneWasSignedIn
          ? 'ended'
          : null
    useSessionEnd.setState({ reason })
  }
  someoneWasSignedIn = false
})
