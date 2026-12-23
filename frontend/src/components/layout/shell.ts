import { useLayoutEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { create } from 'zustand'
import { mayOpen, NAV_ITEMS, type NavItem } from '@/app/navigation'
import { useAuthStore, type User } from '@/stores/auth'

/** Pages that show the user menu and the status chips themselves (the till, to save height). */
const usePageActions = create<{ count: number }>(() => ({ count: 0 }))

const pageHasActions = () => usePageActions.getState().count > 0

/**
 * Whether the page on screen carries the shell's actions, so that the top bar can be left out.
 * Read again in a layout effect: when the app opens at the till, shell and page come on screen
 * together, and `usePageActions(...)` would hear of the page only after the first paint.
 */
export function usePageHasActions(): boolean {
  const [has, setHas] = useState(pageHasActions)
  useLayoutEffect(() => {
    const read = () => setHas(pageHasActions())
    read()
    return usePageActions.subscribe(read)
  }, [])
  return has
}

/** Called by the component a page renders for that. Before paint: the top bar never flashes. */
export function useActionsInPage(inPage: boolean) {
  useLayoutEffect(() => {
    if (!inPage) return
    usePageActions.setState((state) => ({ count: state.count + 1 }))
    return () => usePageActions.setState((state) => ({ count: state.count - 1 }))
  }, [inPage])
}

export const TILL_PATH = '/pos'

export function useOnTill(): boolean {
  return useLocation().pathname === TILL_PATH
}

/** The pages in the menu of this user. */
export function pagesOf(user: User | null): NavItem[] {
  return NAV_ITEMS.filter((item) => mayOpen(user, item))
}

export function usePages(): NavItem[] {
  return pagesOf(useAuthStore((state) => state.user))
}

/** Whether this user may sell, and so has sales on this device that concern them. */
export function useMaySell(): boolean {
  return usePages().some((item) => item.path === TILL_PATH)
}

const PHONE_TABS = ['/dashboard', TILL_PATH, '/orders', '/inventory']

/**
 * The bottom bar of a phone: every page when there are few; otherwise the most used ones, and
 * the menu with the rest. Nothing for someone with one page: there is no choice to offer.
 */
export function phoneTabs(pages: readonly NavItem[]): { tabs: NavItem[]; withMenu: boolean } {
  if (pages.length <= 1) return { tabs: [], withMenu: false }
  if (pages.length <= PHONE_TABS.length) return { tabs: [...pages], withMenu: false }
  return { tabs: pages.filter((item) => PHONE_TABS.includes(item.path)), withMenu: true }
}
