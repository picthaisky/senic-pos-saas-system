import { type ComponentType, lazy, Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { startPathFor } from '@/app/navigation'
import { planNotice } from '@/components/layout/plan-notice'
import { TILL_PATH, useMaySell } from '@/components/layout/shell'
import { usePwaUpdate } from '@/components/pwa-update'
import { useSubscription } from '@/features/subscription/api'
import { loadInstallTexts } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { isLaterDay, useCanInstall, useInstall } from './install'
import { installPlaceOf, isPhoneOrTablet, leavesStorageBehind } from './place'

// A suggestion can be missing (no network, a new version was deployed); the page can not.
const InstallCard = lazy<ComponentType<{ beforeSelling: boolean }>>(() =>
  Promise.all([import('./InstallCard'), loadInstallTexts()]).then(
    ([card]) => ({ default: card.InstallCard }),
    () => ({ default: () => null }),
  ),
)

/**
 * The suggestion to install the app, on phones and tablets, until it is answered once. For
 * someone who sells on an iPhone, or inside LINE, it stands first among the products of the till:
 * what they sell without internet stays in this browser. For the others it is on the page they
 * start with, from the second day on, when nothing more important is said there.
 */
export function InstallNotice({ onTill = false }: { onTill?: boolean }) {
  const { t } = useTranslation()
  const canInstall = useCanInstall()
  const answered = useInstall((state) => state.answered)
  const maySell = useMaySell()
  const startsHere = useAuthStore(
    (state) => startPathFor(state.user) === (onTill ? TILL_PATH : '/dashboard'),
  )
  const online = useNetworkStore((state) => state.online)
  const updating = usePwaUpdate((state) => state.update !== null)
  const plan = useSubscription().data
  const [laterDay] = useState(isLaterDay)

  const place = installPlaceOf(navigator)
  if (!canInstall || answered || !isPhoneOrTablet(place)) return null
  const beforeSelling = maySell && leavesStorageBehind(place)
  const shown = beforeSelling
    ? onTill
    : startsHere && laterDay && online && !updating && planNotice(plan, t) === null
  if (!shown) return null
  return (
    // Its place is kept, so that no product moves from under a finger when it comes.
    <Suspense fallback={<div className="mb-3 min-h-40" />}>
      <InstallCard beforeSelling={beforeSelling} />
    </Suspense>
  )
}
