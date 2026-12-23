import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNetworkStore } from '@/stores/network'
import { useMaySell } from './shell'

/**
 * Tells a screen reader that the connection went away or came back. Always in the page and only
 * its text changes: many readers miss a status that appears together with its text.
 */
export function NetworkStatus() {
  const { t } = useTranslation()
  const online = useNetworkStore((state) => state.online)
  const maySell = useMaySell()
  const [wasOffline, setWasOffline] = useState(false)
  if (!online && !wasOffline) setWasOffline(true)

  return (
    <p role="status" className="sr-only">
      {!online
        ? t(maySell ? 'layout.offlineSelling' : 'layout.offline')
        : wasOffline && t('layout.backOnline')}
    </p>
  )
}
