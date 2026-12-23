import { useEffect, useState } from 'react'
import { DEFAULT_SHOP_SETTINGS, type ShopSettings, useShopSettings } from '@/features/shop/api'
import { useNetworkStore } from '@/stores/network'

/** How long the till waits for the shop's settings before it lets the cashier sell without. */
const SETTINGS_LIMIT_MS = 8_000

export interface TillSettings {
  shop: ShopSettings
  /**
   * 'loading' = this device has never seen the settings and the server is being asked: wait.
   * 'missing' = it could not be asked: selling goes on, with a warning. The total may lack the
   * VAT, and the server works out the real bill when it gets it.
   */
  state: 'ready' | 'loading' | 'missing'
}

/** The shop's settings for the till. The copy kept on the device answers while offline. */
export function useTillSettings(): TillSettings {
  const { data, isError } = useShopSettings()
  const online = useNetworkStore((state) => state.online)
  const [waitedLongEnough, setWaitedLongEnough] = useState(false)
  const waiting = !data && !isError && online && !waitedLongEnough

  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setWaitedLongEnough(true), SETTINGS_LIMIT_MS)
    return () => clearTimeout(timer)
  }, [waiting])

  if (data) return { shop: data, state: 'ready' }
  return { shop: DEFAULT_SHOP_SETTINGS, state: waiting ? 'loading' : 'missing' }
}
