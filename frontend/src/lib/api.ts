import axios, { type AxiosError } from 'axios'
import i18n from '@/i18n'
import { env } from '@/lib/env'
import { formatDateTime } from '@/lib/format'
import { type AuthSession, useAuthStore } from '@/stores/auth'
import { toast } from '@/stores/toast'

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Set on calls whose 401 must not trigger a token refresh (login, refresh itself). */
    skipAuthRefresh?: boolean
    /** Internal: marks a request that was already replayed after a refresh. */
    _retried?: boolean
    /** Internal: the request was sent with the token of a support session. Never refreshed or replayed. */
    _support?: boolean
  }
}

export const api = axios.create({
  baseURL: env.apiUrl,
  // Sends the HttpOnly refresh-token cookie to /auth/*.
  withCredentials: true,
})

api.interceptors.request.use((config) => {
  const { accessToken: token, user } = useAuthStore.getState()
  if (token) config.headers.set('Authorization', `Bearer ${token}`)
  // Remembered on the request itself: by the time its answer arrives the session may be over.
  if (token && user?.isSupport) config._support = true
  return config
})

/**
 * True when the request never got an answer from the API: no connection, a timeout, or a
 * gateway in front of it (the dev proxy, a load balancer) reporting that the API is down.
 * These are the failures worth retrying later; an answer such as 400 or 409 is not.
 */
export function isNetworkError(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false
  if (!error.response) return true
  return [502, 503, 504].includes(error.response.status)
}

/**
 * True when the server looked at a sale and turned it down (not enough stock, an unknown item, a
 * wrong discount): sending the same sale again changes nothing, a person has to decide.
 *
 * Every other failure leaves the sale undecided, and it must be sent again: no answer, a session
 * that ended (401, 403), too many requests (429), a fault in the server (5xx), and `sale_busy`,
 * where the server gave up because other tills were selling the same items at that moment.
 */
export function isSaleRefusal(error: unknown): boolean {
  const status = getStatus(error)
  if (status === undefined || ![400, 404, 409, 422].includes(status)) return false
  return getProblem(error)?.code !== 'sale_busy'
}

/**
 * True when the answer itself says that nothing was saved, although the sale was not judged. The
 * other undecided failures (no answer, 408, 5xx) can hide a sale the server did record.
 */
export function isSaleNotTaken(error: unknown): boolean {
  const status = getStatus(error)
  if (status === 401 || status === 403 || status === 429) return true
  return status === 409 && getProblem(error)?.code === 'sale_busy'
}

let refreshInFlight: Promise<void> | null = null

const inSupportSession = () => useAuthStore.getState().user?.isSupport === true

/**
 * A support session is or was in this tab, and nobody has signed in by hand since. The refresh
 * cookie of this browser, if any, is a user's of the shop: it is not used until they sign in.
 */
const afterSupport = () => useAuthStore.getState().afterSupport

/**
 * Exchanges the refresh cookie for a new access token. Concurrent callers share one request,
 * so a burst of 401s (or the startup check under StrictMode) refreshes only once.
 *
 * If the server rejects the cookie, the session is cleared, which sends the user to the login
 * page. If the server cannot be reached, a signed-in user stays signed in (the outage is not
 * their fault), and at startup the last user is restored as an offline session.
 */
export function refreshSession(): Promise<void> {
  // A support session has nothing to refresh with. The cookie in this browser, if any, is a
  // user's of the shop, and must not quietly take the support session's place: not while it
  // runs, not when it ends, and not when the page is reloaded.
  if (afterSupport()) {
    const auth = useAuthStore.getState()
    if (auth.status === 'loading') auth.clearSession()
    return Promise.reject(new Error('Sign in again: a support session cannot be refreshed'))
  }

  refreshInFlight ??= api
    .post<AuthSession>('/auth/refresh', null, { skipAuthRefresh: true })
    .then(({ data }) => {
      // A support session that started while this was under way stays, and so does its end.
      if (!afterSupport()) useAuthStore.getState().setSession(data)
    })
    .catch((error: unknown) => {
      const auth = useAuthStore.getState()
      if (afterSupport()) throw error
      if (!isNetworkError(error)) {
        auth.clearSession()
      } else if (auth.status === 'loading' && !auth.resumeOffline()) {
        auth.clearSession()
      }
      throw error
    })
    .finally(() => {
      refreshInFlight = null
    })
  return refreshInFlight
}

api.interceptors.response.use(undefined, async (error: AxiosError) => {
  const config = error.config
  if (config?._support) {
    // Its token ran out: the session is over, and the sign-in page says so by being there.
    // Nothing is asked again, whoever is signed in by now: a request made in a read-only
    // session must never be repeated with anyone else's token.
    if (error.response?.status === 401 && inSupportSession()) useAuthStore.getState().clearSession()
    // Said here once for every screen, because any button on any page may be pressed.
    if ((error.response?.data as ProblemDetails | undefined)?.code === 'support_read_only')
      toast.error(String(i18n.t('errors.support_read_only')))
    throw error
  }
  const shouldRefresh =
    error.response?.status === 401 && config && !config.skipAuthRefresh && !config._retried
  if (!shouldRefresh) throw error

  config._retried = true
  try {
    await refreshSession()
  } catch (refreshError) {
    // Could not reach the server to refresh: report that, so callers treat it as an outage.
    if (isNetworkError(refreshError)) throw refreshError
    // The caller asked about its own request, so report that 401 rather than the refresh failure.
    throw error
  }
  return api(config)
})

/** Shape of RFC 7807 error bodies returned by the backend. */
export interface ProblemDetails {
  title?: string
  status?: number
  /** English, for logs and for clients that do not know `code`. */
  detail?: string
  errors?: Record<string, string[]>
  /** The stable name of the error (backend ErrorCodes); translated in the "errors" section of the locale files. */
  code?: string
  /** The values the sentence for `code` needs, e.g. the name of the item that ran out. */
  params?: Record<string, string | number | null>
}

export function getProblem(error: unknown): ProblemDetails | undefined {
  if (!axios.isAxiosError(error)) return undefined
  const data: unknown = error.response?.data
  return data && typeof data === 'object' ? (data as ProblemDetails) : undefined
}

/** The values for a sentence. A moment comes as ISO text and is said in the user's way. */
function sayable(params: ProblemDetails['params'] = {}) {
  const { time } = params
  const isMoment = typeof time === 'string' && !Number.isNaN(Date.parse(time))
  return (isMoment ? { ...params, time: formatDateTime(time) } : params) as never
}

/**
 * What to tell the user about a failed request, in their language: the sentence for the
 * server's error code when it sent one we know, otherwise `fallback`. The server's own
 * explanation is English, so it is shown only to someone reading English.
 */
export function errorMessage(error: unknown, fallback: string): string {
  const problem = getProblem(error)
  if (problem?.code) {
    const key = `errors.${problem.code}`
    // The key comes from the server, so it is outside the keys the compiler knows.
    if (i18n.exists(key)) return String(i18n.t(key as never, sayable(problem.params)))
  }
  return (i18n.language === 'en' && (problem?.detail || problem?.title)) || fallback
}

/**
 * The sentence for a server error code in the current language, or null when the code is
 * unknown. For errors that are kept and shown later (a bill refused while syncing).
 */
export function messageForCode(
  code: string | undefined,
  params?: ProblemDetails['params'],
): string | null {
  if (!code) return null
  const key = `errors.${code}`
  return i18n.exists(key) ? String(i18n.t(key as never, sayable(params))) : null
}

export function getStatus(error: unknown): number | undefined {
  return axios.isAxiosError(error) ? error.response?.status : undefined
}
