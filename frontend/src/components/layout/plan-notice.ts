import type { TFunction } from 'i18next'
import type { Subscription } from '@/features/subscription/api'
import { formatDateTime } from '@/lib/format'

/** From this many days before the end of the paid period, the app says the end is near. */
const ENDING_SOON_DAYS = 14

/**
 * What the owner should know about the shop's plan: that it is ending, overdue or stopped. Null
 * when there is nothing to say, and always while plans are not enforced. Only for those who may
 * open the plan page (Admin and Owner): nobody else can do anything about it.
 */
export function planNotice(plan: Subscription | null | undefined, t: TFunction): string | null {
  if (!plan?.enforced) return null
  const { mayWork, status, blockAfter, daysUntilExpiry: days } = plan

  // The server decides whether the shop may work; the status only says why not.
  if (!mayWork) {
    if (status === 'Suspended' || status === 'Cancelled' || status === 'Expired')
      return t(`subscription.blockedBy.${status}`)
    return blockAfter
      ? t('subscription.blockedSince', { time: formatDateTime(blockAfter) })
      : t('subscription.blocked')
  }
  if (status === 'PastDue') {
    return blockAfter
      ? t('subscription.pastDueUntil', { time: formatDateTime(blockAfter) })
      : t('subscription.pastDue')
  }
  if (days === null || days > ENDING_SOON_DAYS) return null
  return days < 0 ? t('subscription.ended') : t('subscription.endingSoon', { count: days })
}
