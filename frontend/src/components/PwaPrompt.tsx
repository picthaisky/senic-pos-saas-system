import { RefreshCw, X } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { create } from 'zustand'
import { Button } from '@/components/ui'
import { useSaleInProgress } from '@/features/pos/useSaleInProgress'
import { cn } from '@/lib/cn'
import { useAuthStore } from '@/stores/auth'

/** A till is left open for days; without this it would hear of a new version only by chance. */
const LOOK_FOR_UPDATE_MS = 60 * 60_000

interface PwaUpdate {
  apply: () => void
  dismiss: () => void
}

/** The new version that waits to be used, if any. */
const usePwaUpdate = create<{ update: PwaUpdate | null }>(() => ({ update: null }))

/**
 * Registers the service worker, once for the app, and offers a new version once it has been
 * downloaded. Signed in, that is a line above the page (`PwaUpdateBanner`, in the layout), where
 * it covers neither the pay button nor the menu; before that, a box in the corner.
 */
export function PwaUpdatePrompt() {
  const signedIn = useAuthStore((state) => state.status === 'authenticated')
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW: (_url, registration) => {
      if (!registration) return
      setInterval(() => {
        if (navigator.onLine) void registration.update().catch(() => {})
      }, LOOK_FOR_UPDATE_MS)
    },
  })
  const update = useMemo<PwaUpdate>(
    () => ({
      apply: () => void updateServiceWorker(true),
      dismiss: () => setNeedRefresh(false),
    }),
    [updateServiceWorker, setNeedRefresh],
  )

  useEffect(() => {
    usePwaUpdate.setState({ update: needRefresh ? update : null })
  }, [needRefresh, update])

  if (!needRefresh || signedIn) return null
  return (
    <UpdateNotice
      {...update}
      className="fixed bottom-4 left-4 z-50 max-w-[calc(100vw-2rem)] rounded-tile border border-border bg-surface shadow-dropdown"
    />
  )
}

/** The offer of a new version as a line above the page. */
export function PwaUpdateBanner() {
  const update = usePwaUpdate((state) => state.update)
  if (!update) return null
  return <UpdateNotice {...update} className="bg-primary-soft sm:px-6" />
}

/**
 * The update is applied only when someone chooses to reload, and the choice is offered only
 * between two sales. (Another tab can still reload this one: the cart is kept for that.)
 */
function UpdateNotice({ apply, dismiss, className }: PwaUpdate & { className: string }) {
  const { t } = useTranslation()
  const saleInProgress = useSaleInProgress()
  return (
    <div role="alert" className={cn('flex items-center gap-3 px-4 py-0.5', className)}>
      <p className="min-w-0 flex-1 py-1 text-sm">
        {saleInProgress ? t('pwa.updateAfterSale') : t('pwa.updateAvailable')}
      </p>
      {!saleInProgress && (
        <Button size="sm" onClick={apply}>
          <RefreshCw className="size-4" aria-hidden="true" />
          {t('pwa.reload')}
        </Button>
      )}
      <Button variant="ghost" size="icon" aria-label={t('common.close')} onClick={dismiss}>
        <X className="size-4" aria-hidden="true" />
      </Button>
    </div>
  )
}
