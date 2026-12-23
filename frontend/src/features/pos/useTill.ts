import { useEffect, useRef } from 'react'
import { useNetworkStore } from '@/stores/network'
import { loadCatalog, refreshCatalog, syncCatalog } from './offline/catalog'
import { protectStorage } from './offline/storage'
import { closePayment } from './sale'
import { captureScans } from './scan/scan-capture'
import { enqueueScan } from './scan/scan-list'
import { startNextSale } from './till-store'
import { closeTillUi } from './till-ui'

const CHECK_EVERY_MS = 60_000

/**
 * What the selling screen needs while it is open; used once, by the page. Scans are caught
 * wherever the focus is, and the copy of the items is kept fresh.
 */
export function useTill() {
  const online = useNetworkStore((state) => state.online)
  const wasOnline = useRef(online)

  useEffect(() => captureScans(enqueueScan), [])

  useEffect(() => {
    const isBack = online && !wasOnline.current
    wasOnline.current = online
    void (isBack ? syncCatalog() : refreshCatalog())
    if (!online) return

    const check = () => {
      if (document.visibilityState === 'visible') void refreshCatalog()
    }
    const onVisible = () => {
      // Another tab may have sold something or downloaded the copy meanwhile.
      if (document.visibilityState === 'visible') void loadCatalog({ again: true }).then(check)
    }
    const timer = setInterval(check, CHECK_EVERY_MS)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [online])

  // Before the first offline sale, not after: ask the browser to keep what the till stores.
  useEffect(() => void protectStorage(), [])

  // Leaving the page closes what was open on it. A bill on its way carries on.
  useEffect(
    () => () => {
      startNextSale()
      closePayment()
      closeTillUi()
    },
    [],
  )
}
