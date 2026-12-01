import { disablePush } from '@/lib/push'
import { useAuthStore } from '@/stores/auth'
import { authApi } from './api'

/** Ends the session on this device, as far as the server can be reached. Never fails. */
export async function signOut() {
  // A support session has no cookie and no push subscription of its own: the ones in this
  // browser, if any, are a user's of the shop and stay as they are.
  if (useAuthStore.getState().user?.isSupport) {
    useAuthStore.getState().clearSession()
    return
  }
  // While the access token still works: stop this browser receiving this user's alerts,
  // so the next person to use the device does not get them.
  await disablePush().catch(() => {})
  try {
    await authApi.logout()
  } catch {
    // Sign out locally even if the server call fails; the access token is dropped either way.
  }
  useAuthStore.getState().clearSession()
}
