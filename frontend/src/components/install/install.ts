import { create } from 'zustand'
import { useMediaQuery } from '@/components/ui'
import i18n, { loadInstallTexts } from '@/i18n'
import { onAppleHomeScreen } from '@/lib/save-file'
import { useAuthStore } from '@/stores/auth'
import { toast } from '@/stores/toast'

/** The browser's install event, which is not in the standard DOM typings yet. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

// The same names in the four Senic apps. "1" stays from an earlier version of Billing.
const ANSWERED_KEY = 'senic-pwa-install-dismissed'
const FIRST_DAY_KEY = 'senic-pwa-first-day'

interface InstallState {
  /**
   * Set while the browser offers to install the app (Chromium; not once it is installed).
   * Listened for from the start: the event comes once, long before anyone opens the menu.
   */
  event: BeforeInstallPromptEvent | null
  /** Installed from this tab, which itself goes on as a page in the browser. */
  done: boolean
  /** Whether the steps for this device are on screen. */
  guideOpen: boolean
  /** Whether the suggestion was closed or taken on this device. It does not come back. */
  answered: boolean
}

export const useInstall = create<InstallState>(() => ({
  event: null,
  done: false,
  guideOpen: false,
  answered: localStorage.getItem(ANSWERED_KEY) !== null,
}))

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault() // keep the event so that the menu can use it later
  useInstall.setState({ event: event as BeforeInstallPromptEvent })
})
window.addEventListener('appinstalled', () => {
  useInstall.setState({ event: null, done: true, guideOpen: false })
  void loadInstallTexts().then(() => toast.success(i18n.t('install.done')))
})

/** Whether this window can offer the app: a browser's page over HTTPS, of the shop's own people. */
export function useCanInstall(): boolean {
  const standalone = useMediaQuery('(display-mode: standalone)')
  const done = useInstall((state) => state.done)
  const isSupport = useAuthStore((state) => state.user?.isSupport === true)
  return window.isSecureContext && !standalone && !onAppleHomeScreen() && !done && !isSupport
}

/** The steps with their texts. Fetched before the dialog opens, so that a failure can be told. */
export const loadGuide = () => Promise.all([import('./InstallDialog'), loadInstallTexts()])

/** Opens the browser's own question; without one, or after a "no", the steps for this device. */
export async function installApp() {
  const { event } = useInstall.getState()
  if (event && navigator.onLine) {
    useInstall.setState({ event: null }) // it can only be used once
    try {
      await event.prompt()
      await event.userChoice
      answerSuggestion()
      return
    } catch {
      // The browser did not ask after all.
    }
  }
  loadGuide().then(
    () => useInstall.setState({ guideOpen: true }),
    () => toast.error(i18n.t('common.loadFailed')),
  )
}

export function answerSuggestion() {
  localStorage.setItem(ANSWERED_KEY, '1')
  useInstall.setState({ answered: true })
}

/** Whether the app was already in use on an earlier day: whoever only looks in is not asked. */
export function isLaterDay(): boolean {
  const today = new Date().toDateString()
  const first = localStorage.getItem(FIRST_DAY_KEY)
  if (first === null) localStorage.setItem(FIRST_DAY_KEY, today)
  return first !== null && first !== today
}
