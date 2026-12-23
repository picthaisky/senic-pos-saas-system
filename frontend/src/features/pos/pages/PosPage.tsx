import { CloudOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShellActions } from '@/components/layout/ShellActions'
import { PHONE_QUERY, useMediaQuery } from '@/components/ui'
import { formatDateTime } from '@/lib/format'
import { useNetworkStore } from '@/stores/network'
import { CartBar } from '../components/CartBar'
import { CartPanel } from '../components/CartPanel'
import { CartSheet } from '../components/CartSheet'
import { CustomerPicker } from '../components/CustomerPicker'
import { PaymentDialog } from '../components/PaymentDialog'
import { ProductGrid } from '../components/ProductGrid'
import { SearchBox } from '../components/SearchBox'
import { TillAnnouncer } from '../components/TillAnnouncer'
import { TillNotices } from '../components/TillNotices'
import { useCatalog } from '../offline/catalog'
import { useTillStore } from '../till-store'
import { focusSearch, hasMouse, usePaymentOpen, useTillUi } from '../till-ui'
import { useTill } from '../useTill'
import { useTillSettings } from '../useTillSettings'

/**
 * The selling screen: the products beside the cart, and on a phone above a bar with the total,
 * which opens the cart. It fills the window and only the products and the lines of the cart
 * scroll, so the total and the button to pay are always in view.
 */
export function PosPage() {
  const { t } = useTranslation()
  const phone = useMediaQuery(PHONE_QUERY)
  const [text, setText] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const paymentOpen = usePaymentOpen()
  const sheetOpen = useTillUi((state) => state.cartOpen) && phone && !paymentOpen
  const phase = useTillStore((state) => state.phase)
  const lastPhase = useRef(phase)

  useTill()

  // The next bill starts with a scan or a search.
  useEffect(() => {
    if (lastPhase.current === 'done' && phase === 'selling' && hasMouse()) focusSearch()
    lastPhase.current = phase
  }, [phase])

  function search(value: string) {
    setText(value)
    // Typing looks in the whole shop; a category pressed afterwards narrows what was found.
    if (value) setCategory(null)
  }
  function searchByName() {
    useTillUi.setState({ cartOpen: false })
    search('')
    // After the cart sheet is gone: behind it nothing can have the focus.
    setTimeout(focusSearch)
  }

  // In one place only: behind a dialog a notice is not seen, and nothing there is read out.
  const news = (
    <>
      <TillNotices className="px-3 pt-2 pb-1 md:px-4" onSearchByName={searchByName} />
      <TillAnnouncer />
    </>
  )

  return (
    <div data-toasts="top" className="flex min-h-0 flex-1 flex-col md:flex-row">
      <h1 className="sr-only">{t('nav.pos')}</h1>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 px-3 py-2 md:px-4">
          <SearchBox text={text} onText={search} />
          <ShellActions />
        </div>
        {!sheetOpen && !paymentOpen && news}
        <Strips />
        <ProductGrid
          text={text}
          onClearText={() => search('')}
          category={category}
          onCategory={setCategory}
        />
      </div>

      {phone ? (
        <CartBar />
      ) : (
        <aside className="flex min-h-0 w-80 shrink-0 flex-col border-l border-border bg-surface lg:w-[22.5rem] xl:w-[25rem]">
          <CartPanel />
        </aside>
      )}
      {phone && (
        <CartSheet open={sheetOpen} onClose={() => useTillUi.setState({ cartOpen: false })}>
          {news}
        </CartSheet>
      )}
      <PaymentDialog />
      <CustomerPicker />
    </div>
  )
}

/** What is different about the prices and the stock on the cards. */
function Strips() {
  const { t } = useTranslation()
  const online = useNetworkStore((state) => state.online)
  const syncedAt = useCatalog((state) => state.syncedAt)
  const { shop } = useTillSettings()
  return (
    <>
      {!online && (
        <p
          role="status"
          className="mx-3 mb-2 flex shrink-0 gap-2.5 rounded-tile bg-neutral-soft px-3 py-2 text-sm md:mx-4"
        >
          <CloudOff className="size-5 shrink-0 text-neutral" aria-hidden="true" />
          <span>
            {t('pos.grid.offline')}
            {syncedAt && (
              <span className="text-muted">
                {' · '}
                {t('offline.catalogSyncedAt', { time: formatDateTime(syncedAt) })}
              </span>
            )}
          </span>
        </p>
      )}
      {shop.vatMode === 'Exclusive' && (
        <p className="shrink-0 px-3 pb-2 text-xs text-muted md:px-4">
          {t('pos.grid.pricesExcludeVat')}
        </p>
      )}
    </>
  )
}
