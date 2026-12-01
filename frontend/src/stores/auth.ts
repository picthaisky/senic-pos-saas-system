import { create } from 'zustand'

export const ROLES = ['Admin', 'Owner', 'Cashier', 'Viewer'] as const
export type Role = (typeof ROLES)[number]

export interface User {
  id: string
  email: string
  name: string
  tenantId: string
  role: Role
  /**
   * True for a support session: the service provider's staff looking at the shop. It reads what
   * an owner reads and the API refuses everything else. `id` is then the empty GUID and `email`
   * is who they are at the provider. It has no refresh token: it ends when its access token does.
   */
  isSupport?: boolean
}

/** Response of POST /auth/login and POST /auth/refresh (docs/API_REFERENCE.md §2). */
export interface AuthSession {
  accessToken: string
  expiresAt: string
  user: User
}

type AuthStatus = 'loading' | 'authenticated' | 'anonymous'

interface AuthState {
  /** 'loading' until the first refresh attempt on startup settles. */
  status: AuthStatus
  user: User | null
  /**
   * Kept in memory only; the refresh token lives in an HttpOnly cookie.
   * Null while authenticated means an offline session (see `resumeOffline`).
   */
  accessToken: string | null
  /** When the access token expires, in ms since the epoch; null when unknown or absent. */
  accessTokenExpiresAt: number | null
  /**
   * True from the moment a support session starts in this tab until someone signs in by hand.
   * While it is true nobody is signed in from the refresh cookie: that cookie is a user's of
   * the shop, and their full session must not appear by itself where a read-only one was (when
   * it ends, or when the page is reloaded).
   */
  afterSupport: boolean
  setSession: (session: AuthSession) => void
  clearSession: () => void
  /**
   * Called when the server cannot be reached at startup. Restores the last signed-in user
   * (profile only, no token) so the till keeps working through an outage: the local catalog
   * and the offline order queue need to know whose data to use. Nothing can be read from or
   * written to the server until a real refresh succeeds. Returns false if nobody was signed in.
   */
  resumeOffline: () => boolean
}

// The profile is not a secret (no token), so localStorage is fine. It is removed on sign-out
// and whenever the server rejects the refresh token.
const USER_KEY = 'senic.user'

// Only that a support session was here, for the reload case. Gone with the tab.
const AFTER_SUPPORT_KEY = 'senic.after-support'

function readAfterSupport(): boolean {
  try {
    return sessionStorage.getItem(AFTER_SUPPORT_KEY) !== null
  } catch {
    return false
  }
}

function storeAfterSupport(value: boolean) {
  try {
    if (value) sessionStorage.setItem(AFTER_SUPPORT_KEY, '1')
    else sessionStorage.removeItem(AFTER_SUPPORT_KEY)
  } catch {
    // No session storage (private mode): the flag still holds until the page is reloaded.
  }
}

function readStoredUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? (JSON.parse(raw) as User) : null
  } catch {
    return null
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  status: 'loading',
  user: null,
  accessToken: null,
  accessTokenExpiresAt: null,
  afterSupport: readAfterSupport(),
  setSession: ({ accessToken, expiresAt, user }) => {
    const support = user.isSupport === true
    // A support session is never resumed offline, so the profile of the shop's own user stays.
    if (!support) localStorage.setItem(USER_KEY, JSON.stringify(user))
    storeAfterSupport(support)
    set({
      status: 'authenticated',
      accessToken,
      accessTokenExpiresAt: Date.parse(expiresAt) || null,
      user,
      afterSupport: support,
    })
  },
  clearSession: () => {
    // The profile kept for working offline is a user's of the shop; a support session ending
    // (now, or before a reload) leaves it as it was.
    if (!get().afterSupport) localStorage.removeItem(USER_KEY)
    set({ status: 'anonymous', accessToken: null, accessTokenExpiresAt: null, user: null })
  },
  resumeOffline: () => {
    const user = readStoredUser()
    if (!user) return false
    set({ status: 'authenticated', accessToken: null, accessTokenExpiresAt: null, user })
    return true
  },
}))

/** No `roles` means the resource is open to every signed-in user. */
export function hasAnyRole(user: User | null, roles?: readonly Role[]): boolean {
  if (!user) return false
  return !roles || roles.length === 0 || roles.includes(user.role)
}
