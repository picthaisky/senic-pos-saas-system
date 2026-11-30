import { CalendarClock, Check, Minus, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge, Button, Card, ErrorState, PageHeader, PageSpinner } from '@/components/ui'
import { formatDate, formatDateTime, formatNumber } from '@/lib/format'
import {
  FEATURE_KEYS,
  LIMIT_KEYS,
  type Subscription,
  type SubscriptionStatus,
  useSubscription,
} from '../api'

const statusTone = {
  Trial: 'neutral',
  Active: 'success',
  PastDue: 'warning',
  Suspended: 'warning',
  Cancelled: 'danger',
  Expired: 'danger',
} as const satisfies Record<SubscriptionStatus, string>

/** From this many days before the end of the paid period, the page says the end is near. */
const EXPIRING_SOON_DAYS = 14

/** Read-only: the shop's plan as the provider set it, its limits, features and usage. */
export function SubscriptionPage() {
  const { t } = useTranslation()
  const subscription = useSubscription({ watch: true })

  return (
    <>
      <PageHeader title={t('nav.subscription')} />

      {subscription.isPending ? (
        <PageSpinner />
      ) : subscription.isError ? (
        <Card>
          <ErrorState
            message={t('common.loadFailed')}
            action={
              <Button variant="secondary" onClick={() => void subscription.refetch()}>
                {t('common.retry')}
              </Button>
            }
          />
        </Card>
      ) : subscription.data === null ? (
        <Card>
          <div className="flex flex-col items-center gap-3 py-8 text-center text-muted">
            <CalendarClock className="size-12" aria-hidden="true" />
            <p>{t('subscription.none')}</p>
          </div>
        </Card>
      ) : (
        <SubscriptionCard subscription={subscription.data} />
      )}
    </>
  )
}

/** What needs the owner's attention, or null. Never anything while plans are not enforced. */
function useWarning({
  enforced,
  mayWork,
  status,
  blockAfter,
  daysUntilExpiry: days,
}: Subscription): string | null {
  const { t } = useTranslation()
  if (!enforced) return null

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
  if (days === null || days > EXPIRING_SOON_DAYS) return null
  return days < 0 ? t('subscription.ended') : t('subscription.endingSoon', { count: days })
}

function SubscriptionCard({ subscription }: { subscription: Subscription }) {
  const { t } = useTranslation()
  const days = subscription.daysUntilExpiry
  const warning = useWarning(subscription)

  return (
    <Card title={subscription.planName}>
      {warning && (
        <p
          role="alert"
          className="mb-4 flex items-center gap-2 rounded-lg bg-warning/15 px-3 py-2 text-sm"
        >
          <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden="true" />
          {warning}
        </p>
      )}
      {!subscription.enforced && (
        <p role="note" className="mb-4 rounded-lg bg-fg/5 px-3 py-2 text-sm">
          {t('subscription.notEnforced')}
        </p>
      )}

      <dl className="grid max-w-xl grid-cols-[auto_1fr] gap-x-6 gap-y-3">
        <dt className="text-muted">{t('subscription.plan')}</dt>
        <dd className="font-semibold">{subscription.planName}</dd>

        <dt className="text-muted">{t('subscription.status')}</dt>
        <dd>
          <Badge tone={statusTone[subscription.status]}>
            {t(`subscription.statuses.${subscription.status}`)}
          </Badge>
        </dd>

        <dt className="text-muted">{t('subscription.validUntil')}</dt>
        <dd>
          {subscription.validUntil ? formatDate(subscription.validUntil) : t('subscription.noEnd')}
        </dd>

        {subscription.enforced && subscription.blockAfter && (
          <>
            <dt className="text-muted">{t('subscription.blockAfter')}</dt>
            <dd>{formatDateTime(subscription.blockAfter)}</dd>
          </>
        )}

        {days !== null && (
          <>
            <dt className="text-muted">{t('subscription.daysLeft')}</dt>
            <dd className="tabular-nums">
              {days < 0 ? '–' : t('subscription.days', { count: days })}
            </dd>
          </>
        )}
      </dl>

      <h3 className="mt-6 mb-2 font-semibold">{t('subscription.limits')}</h3>
      <dl className="grid max-w-xl grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        {LIMIT_KEYS.map((key) => {
          const limit = subscription.limits[key] ?? -1
          const used = formatNumber(subscription.usage[key] ?? 0)
          return (
            <div key={key} className="contents">
              <dt className="text-muted">{t(`subscription.limitNames.${key}`)}</dt>
              <dd className="tabular-nums">
                {limit < 0
                  ? t('subscription.unlimited', { used })
                  : t('subscription.used', { used, limit: formatNumber(limit) })}
              </dd>
            </div>
          )
        })}
      </dl>

      <h3 className="mt-6 mb-2 font-semibold">{t('subscription.features')}</h3>
      <ul aria-label={t('subscription.features')} className="flex max-w-xl flex-col gap-2">
        {FEATURE_KEYS.map((key) => {
          const included = subscription.features.includes(key)
          const Icon = included ? Check : Minus
          return (
            <li key={key} className="flex items-center gap-2">
              <Icon
                className={included ? 'size-4 text-success' : 'size-4 text-muted'}
                aria-hidden="true"
              />
              <span>{t(`subscription.featureNames.${key}`)}</span>
              <span className="sr-only">
                {included ? t('subscription.included') : t('subscription.notIncluded')}
              </span>
            </li>
          )
        })}
      </ul>

      <p className="mt-4 text-sm text-muted">{t('subscription.contact')}</p>
    </Card>
  )
}
