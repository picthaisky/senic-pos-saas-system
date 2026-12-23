import { useTranslation } from 'react-i18next'
import { Button, Modal } from '@/components/ui'
import { useOrderQueue } from '@/features/pos/offline/queue'
import type { OwnSales } from '@/features/pos/types'
import { ReceiptPdfButton } from '@/features/receipt/print'
import { cannotLoad } from '@/features/reports/shared/load'
import { LoadProblem } from '@/features/reports/shared/LoadProblem'
import { formatTime } from '@/features/reports/shared/period'
import { Skeleton } from '@/features/reports/shared/Skeleton'
import { formatCurrency, formatIsoDay, formatNumber, toIsoDate } from '@/lib/format'
import { useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { useOwnSales } from '../api'
import { OrderStatusBadge } from './OrderStatusBadge'

/** The day of the person at the till: what they sold on any device, and what still waits here. */
export function OwnSalesModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const userId = useAuthStore((state) => state.user?.id)
  const online = useNetworkStore((state) => state.online)
  const sales = useOwnSales(userId)
  const waiting = useOrderQueue((state) => state.orders).filter(
    ({ request, createdAt }) =>
      request.offline?.soldByUserId === userId &&
      toIsoDate(new Date(createdAt)) === toIsoDate(new Date()),
  )
  const waitingAmount = waiting.reduce(
    (satang, { summary }) => satang + Math.round(summary.total * 100),
    0,
  )

  return (
    <Modal
      open
      onClose={onClose}
      title={t('ownSales.title')}
      phone="full"
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {!online ? (
          <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm">{t('ownSales.offline')}</p>
        ) : sales.data ? (
          <Recorded sales={sales.data} />
        ) : cannotLoad(sales) ? (
          <LoadProblem query={sales} />
        ) : (
          <Skeleton className="min-h-40" />
        )}
        {waiting.length > 0 && (
          <div className="rounded-lg border border-border px-3 py-2">
            <p className="font-medium">
              {t('ownSales.waiting', {
                count: waiting.length,
                amount: formatCurrency(waitingAmount / 100),
              })}
            </p>
            {online && <p className="text-sm text-muted">{t('ownSales.waitingNote')}</p>}
          </div>
        )}
        <p className="text-sm text-muted">{t('ownSales.note')}</p>
      </div>
    </Modal>
  )
}

function Recorded({ sales }: { sales: OwnSales }) {
  const { t } = useTranslation()
  return (
    <>
      <section aria-label={t('ownSales.total')}>
        <p className="text-sm text-muted">
          {t('ownSales.total')} · {formatIsoDay(sales.date)}
        </p>
        <p className="text-3xl font-bold tabular-nums">{formatCurrency(sales.netSales)}</p>
        <p className="text-sm text-muted">
          {t('ownSales.count', { count: sales.orderCount, bills: formatNumber(sales.orderCount) })}
          {sales.cancelledCount > 0 &&
            ` · ${t('ownSales.cancelled', { count: sales.cancelledCount })}`}
        </p>
      </section>

      {sales.byPaymentMethod.length > 0 && (
        <section aria-label={t('ownSales.byMethod')}>
          <h3 className="mb-1 text-sm font-semibold">{t('ownSales.byMethod')}</h3>
          <dl className="divide-y divide-border">
            {sales.byPaymentMethod.map((row) => (
              <div key={row.paymentMethod} className="flex items-center justify-between gap-3 py-2">
                <dt>
                  {t(`payment.${row.paymentMethod}`)}{' '}
                  <span className="text-sm text-muted">
                    {t('ownSales.count', {
                      count: row.orderCount,
                      bills: formatNumber(row.orderCount),
                    })}
                  </span>
                </dt>
                <dd className="font-medium tabular-nums">{formatCurrency(row.netSales)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {sales.orders.length === 0 ? (
        <p className="py-4 text-center text-muted">{t('ownSales.empty')}</p>
      ) : (
        <section aria-label={t('ownSales.bills')}>
          <h3 className="mb-1 text-sm font-semibold">{t('ownSales.bills')}</h3>
          <ul className="divide-y divide-border">
            {sales.orders.map((order) => (
              <li key={order.id} className="flex items-center gap-2 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium break-all">{order.orderNumber}</p>
                  <p className="text-muted">
                    {formatTime(order.createdAt)} · {t(`payment.${order.paymentMethod}`)}
                  </p>
                  {order.status !== 'Completed' && <OrderStatusBadge status={order.status} />}
                </div>
                <span
                  className={
                    order.status === 'Cancelled'
                      ? 'text-muted tabular-nums line-through'
                      : 'font-medium tabular-nums'
                  }
                >
                  {formatCurrency(order.netAmount)}
                </span>
                <ReceiptPdfButton
                  order={order}
                  label={t('ownSales.pdfNamed', { number: order.orderNumber })}
                />
              </li>
            ))}
          </ul>
          {sales.orders.length < sales.orderCount + sales.cancelledCount && (
            <p className="pt-2 text-sm text-muted">
              {t('ownSales.latest', { shown: sales.orders.length })}
            </p>
          )}
        </section>
      )}
    </>
  )
}
