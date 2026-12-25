import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Outlet, useLocation } from 'react-router'
import { HOME_PATH } from '@/app/navigation'
import { useRealtime } from '@/app/realtime'
import { PwaUpdateBanner } from '@/components/PwaPrompt'
import { PHONE_QUERY, useMediaQuery } from '@/components/ui'
import { AnnouncementBanner } from '@/features/announcements/AnnouncementBanner'
import { SupportBanner } from '@/features/auth/components/SupportBanner'
import { useOfflineSync } from '@/features/pos/offline/useOfflineSync'
import { usePrintJob } from '@/features/receipt/print-job'
import { cn } from '@/lib/cn'
import { BottomNav } from './BottomNav'
import { NetworkStatus } from './NetworkStatus'
import { MenuDrawer, Rail } from './Sidebar'
import { phoneTabs, useOnTill, usePageHasActions, usePages } from './shell'
import { Topbar } from './Topbar'

// Comes with the first page that has a print button, so it is here before anyone can print.
const ReceiptPrintHost = lazy(() =>
  import('@/features/receipt/print').then((m) => ({ default: m.ReceiptPrintHost })),
)

/**
 * The frame around every page of a signed-in user. From 768 px: the dark rail beside the page.
 * On a phone: a bar at the bottom. For someone with one page (a cashier) neither.
 */
export function AppLayout() {
  const { t } = useTranslation()
  const main = usePageFocus<HTMLElement>()
  const phone = useMediaQuery(PHONE_QUERY)
  const pages = usePages()
  const { tabs, withMenu } = phoneTabs(pages)
  const [menu, setMenu] = useState<'closed' | 'open' | 'justClosed'>('closed')
  const menuOpen = phone && withMenu && menu === 'open'
  const withRail = !phone && pages.length > 1
  const pageHasActions = usePageHasActions()
  const printing = usePrintJob((state) => state.order !== null)

  // Sends sales that were queued while offline, for as long as someone is signed in.
  useOfflineSync()
  // Live updates: new sales refresh the figures, stock alerts appear as toasts.
  useRealtime()

  return (
    <div className="flex h-dvh overflow-hidden">
      <a
        href="#main"
        onClick={(event) => {
          event.preventDefault() // the address is the router's
          main.current?.focus()
        }}
        className="fixed top-2 left-2 z-50 -translate-y-24 rounded-lg bg-primary px-4 py-2.5 font-medium text-primary-fg focus:translate-y-0"
      >
        {t('nav.skip')}
      </a>
      <NetworkStatus />
      {printing && (
        <Suspense>
          <ReceiptPrintHost />
        </Suspense>
      )}

      {withRail && <Rail pages={pages} />}
      {menuOpen && <MenuDrawer pages={pages} onClose={() => setMenu('justClosed')} />}

      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)]',
          !withRail && 'pl-[env(safe-area-inset-left)]',
        )}
      >
        {!pageHasActions && <Topbar />}
        <Banners />
        <main
          ref={main}
          id="main"
          tabIndex={-1}
          className={cn(
            // relative: hidden texts are placed inside it, and do not make the window scroll.
            'relative flex flex-1 flex-col overflow-y-auto outline-none',
            !pageHasActions && 'p-4 sm:p-6',
          )}
        >
          <Outlet />
        </main>
        {phone && tabs.length > 0 && !menuOpen ? (
          <BottomNav
            tabs={tabs}
            onOpenMenu={withMenu ? () => setMenu('open') : undefined}
            focusMenu={menu === 'justClosed'}
          />
        ) : (
          <div className="shrink-0 pb-[env(safe-area-inset-bottom)]" />
        )}
      </div>
    </div>
  )
}

/**
 * What concerns every page, above it. Its height has a limit and it scrolls beyond that, tighter
 * on the till: the total and the pay button must stay in view under it.
 */
function Banners() {
  const { t } = useTranslation()
  const onTill = useOnTill()
  return (
    <div className={cn('shrink-0 overflow-y-auto', onTill ? 'max-h-24' : 'max-h-[40dvh]')}>
      <PwaUpdateBanner />
      {!window.isSecureContext && (
        <p role="status" className="bg-warning-soft px-4 py-2 text-sm sm:px-6">
          {t('layout.notSecure')}
        </p>
      )}
      <SupportBanner />
      <AnnouncementBanner />
    </div>
  )
}

/**
 * After going to another page: back to its top, and the focus on its heading, so that a screen
 * reader says where one is and the keyboard goes on from there. Not on the first page, where
 * the browser starts by itself, nor when the page has put the focus somewhere (the till: its
 * scan field). Returns the ref of the element that holds the page.
 */
function usePageFocus<T extends HTMLElement>() {
  const { pathname } = useLocation()
  const main = useRef<T>(null)
  const last = useRef(pathname)

  useEffect(() => {
    const before = last.current
    last.current = pathname
    // The root only sends people on to their first page.
    if (before === pathname || before === HOME_PATH) return
    const page = main.current
    if (!page) return
    page.scrollTop = 0
    if (page.contains(document.activeElement)) return
    const heading = page.querySelector('h1')
    if (heading) {
      heading.tabIndex = -1
      // No ring: it is not something to press, only where reading goes on.
      heading.style.outline = 'none'
    }
    ;(heading ?? page).focus({ preventScroll: true })
  }, [pathname])

  return main
}
