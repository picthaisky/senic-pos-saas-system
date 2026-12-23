import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { toast } from '@/stores/toast'
import { isStale } from './export'
import { loadQueue, useOrderQueue } from './queue'
import { sendWaitingSales } from './report'
import { protectStorage } from './storage'

/** The first pause before waiting sales are sent again. */
export const FIRST_PAUSE_MS = 60_000
const LONGEST_PAUSE_MS = 15 * 60_000

/** The pause after so many attempts in a row that got nothing through: 1, 2, 4, 8, 15 minutes. */
export const pauseAfter = (failures: number) =>
  Math.min(FIRST_PAUSE_MS * 2 ** failures, LONGEST_PAUSE_MS)

/**
 * Mounted once for the whole app. Loads the signed-in tenant's queued sales and sends them
 * whenever that becomes possible: at sign-in, at startup, and each time the network returns.
 *
 * While sales are waiting it also tries again by itself, with growing pauses, and whenever the
 * page is looked at again. The browser's "online" is not enough: on a Wi-Fi without internet,
 * or with a server that has a fault, it never changes.
 */
export function useOfflineSync() {
  const { t } = useTranslation()
  // Not for a support session: it cannot send a sale, and the ones waiting on this device are
  // for the shop's own people to send.
  const tenantId = useAuthStore((state) =>
    state.user?.isSupport ? undefined : state.user?.tenantId,
  )
  const online = useNetworkStore((state) => state.online)
  const hasPending = useOrderQueue((state) => state.orders.some((o) => o.status === 'pending'))

  useEffect(() => {
    let cancelled = false
    void (async () => {
      await loadQueue()
      if (!tenantId) return
      if (useOrderQueue.getState().orders.length > 0) void protectStorage()
      if (online) await sendWaitingSales()
      if (cancelled) return
      // Still here after a day: nobody may have noticed. Said once per sign-in or reconnect.
      const stale = useOrderQueue.getState().orders.filter((order) => isStale(order)).length
      if (stale > 0) toast.error(t('offline.staleToast', { count: stale }))
    })()
    return () => {
      cancelled = true
    }
  }, [tenantId, online, t])

  useEffect(() => {
    if (!tenantId || !online || !hasPending) return
    let failures = 0
    let stopped = false
    let timer: ReturnType<typeof setTimeout>

    const wait = () => {
      timer = setTimeout(() => void attempt(), pauseAfter(failures))
    }
    async function attempt() {
      const { sent } = await sendWaitingSales()
      failures = sent > 0 ? 0 : failures + 1
      if (!stopped) wait()
    }
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      clearTimeout(timer)
      failures = 0
      void attempt()
    }

    wait()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [tenantId, online, hasPending])
}
