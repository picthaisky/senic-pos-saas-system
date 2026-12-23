import { create } from 'zustand'

/** The browser's install event, which is not in the standard DOM typings yet. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/**
 * Set while the browser says the app can be installed (Chromium browsers; not once installed,
 * and never on browsers without the event). Listened for from the start: the event comes once,
 * long before anyone opens the menu that offers it.
 */
export const useInstallPrompt = create<{ event: BeforeInstallPromptEvent | null }>(() => ({
  event: null,
}))

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault() // keep the event so the menu can trigger it later
  useInstallPrompt.setState({ event: event as BeforeInstallPromptEvent })
})
window.addEventListener('appinstalled', () => useInstallPrompt.setState({ event: null }))

/** Opens the browser's own question whether to install the app. */
export async function installApp() {
  const { event } = useInstallPrompt.getState()
  if (!event) return
  await event.prompt()
  await event.userChoice
  useInstallPrompt.setState({ event: null }) // the event can only be used once
}
