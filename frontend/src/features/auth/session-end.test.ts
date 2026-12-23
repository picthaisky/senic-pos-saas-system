import { signIn } from '@/test/render-app'

// In a file of its own: it loads the app's modules a second time, and pages that are loaded on
// demand would then get the new copies, not the ones the other tests hold.

describe('why someone is on the sign-in page', () => {
  // A till that is opened in the morning: the page starts anew, and only the profile kept for
  // working offline tells that someone was signed in.
  it('knows at the start of the app that someone was signed in here', async () => {
    signIn('Owner') // the store writes the profile
    vi.resetModules()
    const fresh = await import('./session-end')
    const { useAuthStore: auth } = await import('@/stores/auth')
    expect(auth.getState().status).toBe('loading')

    auth.getState().clearSession()

    expect(fresh.useSessionEnd.getState().reason).toBe('ended')
  })
})
