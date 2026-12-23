import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '@/app/App'
import { useCartStore } from '@/features/pos/cart-store'
import { testItem } from '@/features/pos/testing'
import { resetTill } from '@/features/pos/till-store'
import i18n from '@/i18n'
import { mockSubscription } from '@/mocks/mock-data'
import { queryClient } from '@/lib/query-client'
import { useAuthStore } from '@/stores/auth'
import { signIn } from '@/test/render-app'
import { useInstallPrompt } from './pwa-install'

const worker = vi.hoisted(() => ({ update: vi.fn(), dismiss: vi.fn() }))
vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({
    needRefresh: [true, worker.dismiss],
    updateServiceWorker: worker.update,
  }),
}))

const t = i18n.t.bind(i18n)
const notice = () => screen.findByText(t('pwa.updateAvailable'))

function openApp(path: string) {
  window.history.replaceState(null, '', path)
  render(<App />)
}

afterEach(() => {
  // First: the app, still up, would ask for a new session when this one is taken away, and the
  // refusal would sign out the user of the next test.
  cleanup()
  queryClient.clear()
  useCartStore.getState().reset()
  resetTill()
  useInstallPrompt.setState({ event: null })
  useAuthStore.getState().clearSession()
  vi.clearAllMocks()
})

describe('a new version of the app', () => {
  it('is a line above the page for whoever is signed in, once', async () => {
    signIn('Owner')
    openApp('/orders')
    const page = await screen.findByRole('main')
    const line = (await notice()).closest('[role="alert"]')!
    expect(screen.getAllByText(t('pwa.updateAvailable'))).toHaveLength(1)
    // In the flow of the shell, before the page: it lies over nothing.
    expect(line.compareDocumentPosition(page)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

    fireEvent.click(within(line as HTMLElement).getByRole('button', { name: t('pwa.reload') }))
    expect(worker.update).toHaveBeenCalledWith(true)

    act(() => void useCartStore.getState().addItem(testItem()))
    expect(screen.getByText(t('pwa.updateAfterSale'))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t('pwa.reload') })).not.toBeInTheDocument()
  })

  it('is offered on the sign-in page too', async () => {
    signIn(null)
    openApp('/auth/login')
    await screen.findByRole('form', { name: t('auth.title') })
    fireEvent.click(await screen.findByRole('button', { name: t('pwa.reload') }))
    expect(worker.update).toHaveBeenCalled()
  })
})

describe('the menu of the user', () => {
  const openMenu = async () =>
    fireEvent.click(await screen.findByRole('button', { name: t('topbar.userMenu') }))

  it('offers to install the app when the browser said so before the menu was opened', async () => {
    const prompt = vi.fn(async () => {})
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)

    signIn('Cashier')
    openApp('/pos')
    await openMenu()
    fireEvent.click(screen.getByRole('button', { name: t('pwa.install') }))
    expect(prompt).toHaveBeenCalledOnce()
    await waitFor(() => expect(useInstallPrompt.getState().event).toBeNull())
  })

  describe('notifications that the plan leaves out', () => {
    const plan = mockSubscription.current!
    beforeEach(() => {
      vi.stubGlobal('PushManager', class {})
      mockSubscription.current = { ...plan, enforced: true, features: [], daysUntilExpiry: 90 }
    })
    afterEach(() => {
      vi.unstubAllGlobals()
      mockSubscription.current = plan
    })
    const locked = `${t('push.turnOn')} (${t('plan.locked')})`

    it('are there with a lock for an owner, and say why', async () => {
      signIn('Owner')
      openApp('/orders')
      await openMenu()
      fireEvent.click(await screen.findByRole('button', { name: locked }))
      expect(await screen.findByText(t('plan.notIncluded'))).toBeInTheDocument()
    })

    it('are not mentioned to a viewer', async () => {
      signIn('Viewer')
      openApp('/orders')
      await openMenu()
      // Once the plan is known.
      await waitFor(() =>
        expect(queryClient.getQueryData(['subscription', 'current'])).toBeDefined(),
      )
      expect(screen.queryByRole('button', { name: locked })).not.toBeInTheDocument()
    })
  })
})
