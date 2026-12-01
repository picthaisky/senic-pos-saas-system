import { api } from '@/lib/api'
import type { AuthSession } from '@/stores/auth'

export interface LoginRequest {
  /** The shop code or the tenant id. Capitals, spaces and dashes make no difference. */
  tenantId: string
  email: string
  password: string
}

/** Whose password a recovery link sets. */
export interface RecoveryAccount {
  shopName: string
  name: string
  email: string
  expiresAt: string
}

/** What to sign in with after a recovery, next to the new password. */
export interface RecoveryCompleted {
  shopCode: string
  email: string
}

export const authApi = {
  login: (request: LoginRequest) =>
    api
      .post<AuthSession>('/auth/login', request, { skipAuthRefresh: true })
      .then((response) => response.data),

  logout: () => api.post<void>('/auth/logout', null, { skipAuthRefresh: true }),

  /** 400 with an error on `CurrentPassword` when it is wrong. Signs out the user's other devices. */
  changePassword: (request: { currentPassword: string; newPassword: string }) =>
    api.post<void>('/auth/change-password', request),

  /** 400 `recovery_link_invalid` for every link that cannot be used, whatever the reason. */
  checkRecovery: (token: string) =>
    api
      .post<RecoveryAccount>(
        '/auth/owner-recovery/check',
        { token },
        {
          skipAuthRefresh: true,
        },
      )
      .then((response) => response.data),

  /**
   * Spends a support link and starts its read-only session. 400 `support_link_invalid` for every
   * link that cannot be used, whatever the reason. Sent without the token of whoever is signed in.
   */
  startSupportSession: (token: string) =>
    api
      .post<AuthSession>('/auth/support-session', { token }, { skipAuthRefresh: true })
      .then((response) => response.data),

  /** Sets the password and signs the owner out everywhere. Signs nobody in. */
  completeRecovery: (request: { token: string; newPassword: string }) =>
    api
      .post<RecoveryCompleted>('/auth/owner-recovery/complete', request, { skipAuthRefresh: true })
      .then((response) => response.data),
}
