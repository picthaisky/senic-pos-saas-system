import { WifiOff } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAmountDifferences } from '@/features/pos/offline/differences'
import { useOrderQueue } from '@/features/pos/offline/queue'
import { cn } from '@/lib/cn'
import { useNetworkStore } from '@/stores/network'
import { useActionsInPage, useMaySell } from './shell'
import { UserMenu } from './UserMenu'

const loadQueueButton = () => import('@/features/pos/components/OfflineQueue')
const OfflineQueueButton = lazy(() =>
  loadQueueButton().then((m) => ({ default: m.OfflineQueueButton })),
)

/**
 * What is at the right of the top bar on every page: the offline badge and the waiting sales,
 * each only when there is something to say, and the user menu. "Online" is never claimed: it
 * would only mean that there is a network.
 *
 * A page that needs the height of the top bar (the till) renders this in its own first row. The
 * shell then leaves out the bar, and the padding around the page. Leave out `inTopbar` there.
 */
export function ShellActions({ inTopbar = false }: { inTopbar?: boolean }) {
  const maySell = useMaySell()
  useActionsInPage(!inTopbar)

  return (
    <div className="flex shrink-0 items-center gap-2">
      <OfflineBadge compact={!inTopbar} />
      {maySell && <WaitingSales />}
      <UserMenu />
    </div>
  )
}

/** `compact`: next to a search field, where only a wide screen has room for the word. */
function OfflineBadge({ compact }: { compact: boolean }) {
  const { t } = useTranslation()
  const online = useNetworkStore((state) => state.online)
  if (online) return null
  return (
    <span
      title={t('offline.badge')}
      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-neutral-soft px-3 text-sm font-medium text-neutral"
    >
      <WifiOff className="size-4 shrink-0" aria-hidden="true" />
      <span className={cn(compact && 'max-xl:sr-only')}>{t('offline.badge')}</span>
    </span>
  )
}

/** The button that lists the sales waiting on this device. Only for those who sell. */
function WaitingSales() {
  const some = useOrderQueue((state) => state.orders.length > 0)
  const differs = useAmountDifferences((state) => state.differences.length > 0)
  // Stays once it was needed: its dialog may be open when the last sale is sent.
  const [needed, setNeeded] = useState(false)
  if ((some || differs) && !needed) setNeeded(true)

  // Fetched while there is a network, so that it is here when the network is not.
  useEffect(() => {
    void loadQueueButton().catch(() => {})
  }, [])

  if (!needed) return null
  return (
    // The button is the till's own; here it only gets the shape of the chip beside it.
    <div className="contents [&>button]:h-11 [&>button]:rounded-full [&>button]:bg-warning-soft [&>button]:text-warning">
      <Suspense>
        <OfflineQueueButton inShell />
      </Suspense>
    </div>
  )
}
