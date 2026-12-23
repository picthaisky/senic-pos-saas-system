import { Gift, Plus, Star } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Card, Input, Modal } from '@/components/ui'
import { leaveOnWheel } from '@/features/pos/components/number-field'
import { FormError } from '@/features/reports/shared/FormError'
import { cannotLoad } from '@/features/reports/shared/load'
import { LoadProblem } from '@/features/reports/shared/LoadProblem'
import { Skeleton } from '@/features/reports/shared/Skeleton'
import { errorMessage, getStatus } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatDateTime, formatNumber } from '@/lib/format'
import { toast } from '@/stores/toast'
import { LOYALTY_MAX, LOYALTY_PAGE, useChangePoints, useLoyaltyHistory } from '../api'
import type { Customer, LoyaltyTransaction } from '../types'

type PointsAction = 'earn' | 'redeem'

const ADDS_POINTS: Record<LoyaltyTransaction['type'], boolean> = {
  Earned: true,
  Returned: true,
  Redeemed: false,
  Reversed: false,
}

/** How a line written by a bill reads; `number` is the bill's number. */
const FROM_BILL = {
  Earned: 'customers.fromSale',
  Redeemed: 'customers.usedOnSale',
  Reversed: 'customers.fromCancel',
  Returned: 'customers.returnedOnCancel',
} as const satisfies Record<LoyaltyTransaction['type'], string>

/** The panel beside the list, on a screen wide enough for both. */
export function CustomerDetail({ customer }: { customer: Customer }) {
  return (
    <Card title={customer.fullName} className="min-w-0">
      <CustomerProfile customer={customer} />
    </Card>
  )
}

/** Contact details, points and their history: in the panel, or in a dialog on a small screen. */
export function CustomerProfile({ customer }: { customer: Customer }) {
  const { t } = useTranslation()
  const [shown, setShown] = useState(LOYALTY_PAGE)
  const history = useLoyaltyHistory(customer.id, shown)
  const entries = history.data?.items ?? []
  const total = history.data?.total ?? 0
  const [action, setAction] = useState<PointsAction | null>(null)

  return (
    <>
      <div className="flex flex-col gap-4">
        {(customer.email || customer.phone || customer.address) && (
          <div className="text-sm text-muted [overflow-wrap:anywhere]">
            {customer.email && <p>{customer.email}</p>}
            {customer.phone && <p>{customer.phone}</p>}
            {customer.address && <p>{customer.address}</p>}
          </div>
        )}

        <div className="rounded-lg bg-primary-soft p-4 text-center">
          <Star className="mx-auto size-8 text-primary" aria-hidden="true" />
          <p className="mt-1 text-sm text-muted">{t('customers.points')}</p>
          <p className="text-4xl font-semibold tabular-nums">
            {formatNumber(customer.loyaltyPoints)}
          </p>
        </div>

        {/* Side by side where the words fit on one line; the card is narrow on a tablet. */}
        <div className="flex flex-wrap gap-2">
          <Button className="flex-1 whitespace-nowrap" onClick={() => setAction('earn')}>
            <Plus className="size-5" />
            {t('customers.earn')}
          </Button>
          <Button
            variant="secondary"
            className="flex-1 whitespace-nowrap"
            disabled={customer.loyaltyPoints === 0}
            onClick={() => setAction('redeem')}
          >
            <Gift className="size-5" />
            {t('customers.redeem')}
          </Button>
        </div>

        <section aria-label={t('customers.history')}>
          <h3 className="mb-2 font-semibold">{t('customers.history')}</h3>
          {!history.data ? (
            cannotLoad(history) ? (
              <LoadProblem query={history} />
            ) : (
              <Skeleton className="min-h-24" />
            )
          ) : entries.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted">{t('customers.noHistory')}</p>
          ) : (
            <ul className="divide-y divide-border">
              {entries.map((entry) => (
                <li key={entry.id} className="py-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span
                      className={cn(
                        'font-semibold tabular-nums',
                        ADDS_POINTS[entry.type] ? 'text-success' : 'text-danger',
                      )}
                    >
                      {ADDS_POINTS[entry.type] ? '+' : '−'}
                      {formatNumber(entry.points)}
                    </span>
                    <span className="text-xs text-muted">{formatDateTime(entry.createdAt)}</span>
                  </div>
                  <p className="text-sm text-muted">
                    {/* A line written by a sale or a cancellation carries the bill's number. */}
                    {entry.orderId
                      ? t(FROM_BILL[entry.type], { number: entry.description })
                      : entry.description}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {total > entries.length && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
              <span>
                {t('customers.historyShown', {
                  shown: formatNumber(entries.length),
                  total: formatNumber(total),
                })}
              </span>
              {shown < LOYALTY_MAX && (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={history.isFetching}
                  onClick={() => setShown((n) => Math.min(LOYALTY_MAX, n + LOYALTY_PAGE))}
                >
                  {t('customers.historyMore')}
                </Button>
              )}
            </div>
          )}
        </section>
      </div>

      {action && (
        <PointsModal customer={customer} action={action} onClose={() => setAction(null)} />
      )}
    </>
  )
}

interface PointsModalProps {
  customer: Customer
  action: PointsAction
  onClose: () => void
}

function PointsModal({ customer, action, onClose }: PointsModalProps) {
  const { t } = useTranslation()
  const change = useChangePoints(customer.id)
  const formId = useId()
  const [points, setPoints] = useState('')
  const [description, setDescription] = useState('')

  const amount = Number(points)
  const overBalance = action === 'redeem' && amount > customer.loyaltyPoints
  const valid = Number.isInteger(amount) && amount > 0 && !overBalance

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!valid) return
    const fallback =
      action === 'earn' ? t('customers.defaultEarnNote') : t('customers.defaultRedeemNote')
    change.mutate(
      { kind: action, request: { points: amount, description: description.trim() || fallback } },
      {
        onSuccess: () => {
          toast.success(t(action === 'earn' ? 'customers.earned' : 'customers.redeemed'))
          onClose()
        },
      },
    )
  }

  const refusal = !change.isError
    ? null
    : getStatus(change.error) === 409
      ? t('customers.notEnoughPoints')
      : errorMessage(change.error, t('common.error'))

  const title = action === 'earn' ? t('customers.earn') : t('customers.redeem')

  return (
    <Modal
      open
      onClose={onClose}
      locked={change.isPending}
      title={`${title} – ${customer.fullName}`}
      footer={
        <>
          <FormError message={refusal} />
          <Button variant="secondary" disabled={change.isPending} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} disabled={!valid} loading={change.isPending}>
            {title}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <Input
          label={t('customers.points')}
          type="number"
          min="1"
          step="1"
          inputMode="numeric"
          autoFocus
          onWheel={leaveOnWheel}
          value={points}
          onChange={(event) => setPoints(event.target.value)}
          error={overBalance ? t('customers.notEnoughPoints') : undefined}
          hint={
            action === 'redeem'
              ? t('customers.balance', { points: formatNumber(customer.loyaltyPoints) })
              : undefined
          }
        />
        <Input
          label={t('customers.note')}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </form>
    </Modal>
  )
}
