import { CircleCheck, CloudOff, Info, type LucideIcon, Printer, TriangleAlert } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui'
import { PrintReceiptButton, ReceiptPdfButton } from '@/features/receipt/print'
import { cn } from '@/lib/cn'
import { formatCurrency, formatNumber } from '@/lib/format'
import { changeOf } from '../cash'
import { type SaleOutcome, startNextSale, useTillStore } from '../till-store'
import { AmountRow, IncludedVat, PointsAndAddedVat } from './amounts'

interface SaleResultProps {
  outcome: SaleOutcome
  /** Cash handed over, when the cashier entered it. */
  received: number | null
}

/**
 * What became of the sale. Every amount is the one the server recorded, also the change: a price
 * may have been changed after the item was put into the cart. For a sale that is only on this
 * device they are estimates, and there is no number, no points and nothing to print yet.
 */
export function SaleResult({ outcome, received }: SaleResultProps) {
  return outcome.kind === 'sent' ? (
    <Recorded outcome={outcome} received={received} />
  ) : (
    <OnThisDevice outcome={outcome} received={received} />
  )
}

function Recorded({
  outcome: { order, shown, difference, late },
  received,
}: {
  outcome: Extract<SaleOutcome, { kind: 'sent' }>
  received: number | null
}) {
  const { t } = useTranslation()
  const change = received === null ? null : changeOf(received, order.netAmount)
  /** Baht still to be asked for; less than 0 = to be given back, beyond the change. */
  const missing = received === null ? difference : change! < 0 ? -change! : 0
  // Without a discount or added VAT the sum of the items is the total: once is enough.
  const showsItemsTotal = order.totalAmount !== order.netAmount

  return (
    <div className="flex flex-col gap-4">
      {difference !== 0 && (
        <Note icon={TriangleAlert} tone="warning" alert>
          {t('pos.pay.priceChanged', {
            recorded: formatCurrency(order.netAmount),
            shown: formatCurrency(shown),
          })}
          {missing !== 0 && (
            <strong className="block">
              {missing > 0
                ? t('pos.collectMore', { amount: formatCurrency(missing) })
                : t('pos.giveBack', { amount: formatCurrency(-missing) })}
            </strong>
          )}
        </Note>
      )}
      {late && (
        <Note icon={Info} tone="neutral">
          {t('pos.lateNumber')}
        </Note>
      )}
      <Lead
        icon={CircleCheck}
        tone="success"
        change={
          change !== null && change >= 0
            ? {
                label: t(difference === 0 ? 'pos.pay.change' : 'pos.pay.changeCorrect'),
                amount: change,
              }
            : null
        }
        total={{ label: t('receipt.total'), amount: order.netAmount }}
      >
        <AmountRow label={t('pos.orderNumber')} value={order.orderNumber} />
        <AmountRow label={t('pos.paymentMethod')} value={t(`payment.${order.paymentMethod}`)} />
        {showsItemsTotal && (
          <AmountRow label={t('receipt.itemsTotal')} value={formatCurrency(order.totalAmount)} />
        )}
        {order.discountAmount > 0 && (
          <AmountRow
            label={t('receipt.billDiscount')}
            value={`-${formatCurrency(order.discountAmount)}`}
          />
        )}
        <PointsAndAddedVat
          pointsUsed={order.pointsRedeemed}
          pointsDiscount={order.pointsDiscount}
          vatMode={order.vatMode}
          vatRatePercent={order.vatRatePercent}
          tax={order.taxAmount}
        />
      </Lead>
      {(order.vatMode === 'Inclusive' || order.pointsEarned > 0) && (
        <dl className="-mt-2 flex flex-col gap-1">
          <IncludedVat
            vatMode={order.vatMode}
            vatRatePercent={order.vatRatePercent}
            tax={order.taxAmount}
          />
          {order.pointsEarned > 0 && (
            <AmountRow
              muted
              label={t('pos.pointsEarned')}
              value={`+${formatNumber(order.pointsEarned)}`}
            />
          )}
        </dl>
      )}
      {order.vatMode !== 'None' && (
        <Note icon={Info} tone="neutral">
          {t('pos.pay.taxInvoice')}
        </Note>
      )}
    </div>
  )
}

function OnThisDevice({
  outcome: { queued },
  received,
}: {
  outcome: Extract<SaleOutcome, { kind: 'queued' }>
  received: number | null
}) {
  const { t } = useTranslation()
  const { total } = queued.summary
  return (
    <div className="flex flex-col gap-4">
      <Lead
        icon={CloudOff}
        tone="warning"
        change={
          received === null
            ? null
            : { label: t('pos.pay.changeEstimate'), amount: changeOf(received, total) }
        }
        total={{ label: t('offline.estimatedTotal'), amount: total }}
      >
        <AmountRow
          label={t('pos.paymentMethod')}
          value={t(`payment.${queued.request.paymentMethod}`)}
        />
      </Lead>
      <Note icon={CloudOff} tone="warning">
        {t('offline.savedMessage')}
      </Note>
      <Note icon={Printer} tone="neutral">
        {t('pos.pay.noReceiptYet')}
      </Note>
    </div>
  )
}

interface Figure {
  label: string
  amount: number
}

/** The change in the largest figure when there is one, otherwise the total; the rest below. */
function Lead(props: {
  icon: LucideIcon
  tone: 'success' | 'warning'
  change: Figure | null
  total: Figure
  children: ReactNode
}) {
  const { icon: Icon, tone, change, total, children } = props
  const lead = change ?? total
  return (
    <>
      <div className="flex items-center gap-4">
        <span
          className={cn(
            'flex size-14 shrink-0 items-center justify-center rounded-full',
            tone === 'success' ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning',
          )}
        >
          <Icon className="size-7" aria-hidden="true" />
        </span>
        <dl className="min-w-0">
          <dt className="text-sm text-muted">{lead.label}</dt>
          <dd className="text-lead font-bold wrap-anywhere tabular-nums">
            {formatCurrency(lead.amount)}
          </dd>
        </dl>
      </div>
      <dl className="flex flex-col gap-1.5 text-sm">
        {children}
        {change && (
          <div className="border-t border-border pt-2">
            <AmountRow strong label={total.label} value={formatCurrency(total.amount)} />
          </div>
        )}
      </dl>
    </>
  )
}

function Note(props: {
  icon: LucideIcon
  tone: 'warning' | 'neutral'
  alert?: boolean
  children: ReactNode
}) {
  const { icon: Icon, tone, alert, children } = props
  return (
    <div
      role={alert ? 'alert' : 'status'}
      className={cn(
        'flex gap-2.5 rounded-tile p-3 text-sm',
        tone === 'warning' ? 'bg-warning-soft' : 'bg-neutral-soft',
      )}
    >
      <Icon
        className={cn('size-5 shrink-0', tone === 'warning' ? 'text-warning' : 'text-neutral')}
        aria-hidden="true"
      />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** The buttons under the result. The next sale comes first and has the focus. */
export function SaleResultActions({ ref }: { ref: Ref<HTMLButtonElement> }) {
  const { t } = useTranslation()
  const outcome = useTillStore((state) => state.outcome)
  return (
    <div className="flex w-full flex-wrap items-center gap-2 *:flex-auto *:whitespace-nowrap">
      <Button
        ref={ref}
        size="lg"
        className="min-w-full [@media(height<34rem)]:min-w-0 [@media(height<34rem)]:px-3"
        onClick={startNextSale}
      >
        {t('pos.newSale')}
      </Button>
      {outcome?.kind === 'sent' && (
        <>
          <PrintReceiptButton order={outcome.order} />
          <ReceiptPdfButton order={outcome.order} />
        </>
      )}
    </div>
  )
}
