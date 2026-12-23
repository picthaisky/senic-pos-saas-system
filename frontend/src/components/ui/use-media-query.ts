import { useSyncExternalStore } from 'react'

/** Below 768 px: the width where Tailwind's `md:` begins and tables become cards. */
export const PHONE_QUERY = '(width < 48rem)'

/**
 * Whether a media query matches, updated when it changes. For the cases CSS cannot solve: a part
 * that must exist only once, or only on phones, has to be left out, not just hidden. False where
 * the browser has no matchMedia (the unit tests), which therefore see the desktop version.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia?.(query)
      list?.addEventListener('change', onChange)
      return () => list?.removeEventListener('change', onChange)
    },
    () => window.matchMedia?.(query).matches ?? false,
  )
}
