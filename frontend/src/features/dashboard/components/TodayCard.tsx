import type { UseQueryResult } from '@tanstack/react-query'
import { Banknote, CreditCard, Landmark, type LucideIcon, QrCode } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui'
import type { PaymentMethod } from '@/features/pos/types'
import type { SalesReport } from '@/features/reports/api'
import { cannotLoad } from '@/features/reports/shared/load'
import { LoadProblem } from '@/features/reports/shared/LoadProblem'
import { OpenLink } from '@/features/reports/shared/OpenLink'
import { daysAgo } from '@/features/reports/shared/period'
import { Skeleton } from '@/features/reports/shared/Skeleton'
import { formatCurrency } from '@/lib/format'
import type { DashboardSummary } from '../api'

const METHOD_ICONS: Record<PaymentMethod, LucideIcon> = {
  Cash: Banknote,
  QRCode: QrCode,
  BankTransfer: Landmark,
  CreditCard,
  DebitCard: CreditCard,
}

interface TodayCardProps {
  /** The sales report of today: the amounts by payment method. */
  report: UseQueryResult<SalesReport>
  /** Has every day of the period, today too: the figure still shows when the report fails. */
  summary: UseQueryResult<DashboardSummary>
}

/** The leading figure of the dashboard: what the shop sold today. */
export function TodayCard({ report, summary }: TodayCardProps) {
  const { t } = useTranslation()
  const day = (date: string) => summary.data?.salesByDay.find((entry) => entry.date === date)
  const today = day(daysAgo(0))
  const yesterday = day(daysAgo(1))
  const amount = report.data?.totals.netSales ?? today?.total
  const bills = report.data?.totals.orderCount ?? today?.orderCount ?? 0

  return (
    <section
      aria-label={t('dashboard.salesToday')}
      className="flex min-w-0 flex-col rounded-xl border border-border bg-surface p-4 shadow-card sm:p-5"
    >
      {amount === undefined ? (
        cannotLoad(report) && cannotLoad(summary) ? (
          <LoadProblem query={report} />
        ) : (
          <Skeleton className="min-h-40" />
        )
      ) : (
        <>
          <div className="grid flex-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            <div className="min-w-0">
              <h2 className="text-sm text-muted">{t('dashboard.salesToday')}</h2>
              <p className="text-[32px] leading-tight font-semibold [overflow-wrap:anywhere] tabular-nums sm:text-lead">
                {formatCurrency(amount)}
              </p>
              <p className="font-medium tabular-nums">
                {bills > 0
                  ? t('dashboard.ordersCount', { count: bills })
                  : t('dashboard.noSalesToday')}
              </p>
              {/* A whole day beside half a one, so no "less than yesterday" is worked out. */}
              {yesterday && (
                <p className="mt-2 text-sm text-muted tabular-nums">
                  {t('dashboard.yesterday', { amount: formatCurrency(yesterday.total) })}
                </p>
              )}
            </div>
            <Methods report={report} />
          </div>
          {bills > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-3">
              <p className="text-sm text-muted">{t('dashboard.byMethodNote')}</p>
              <OpenLink to="/orders?from=today&to=today&status=Completed">
                {t('dashboard.viewToday')}
              </OpenLink>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function Methods({ report }: { report: UseQueryResult<SalesReport> }) {
  const { t } = useTranslation()
  if (!report.data) {
    if (!cannotLoad(report)) return <Skeleton />
    return (
      <div role="alert" className="flex flex-col items-start gap-2 text-sm text-muted">
        <p>{t('common.loadFailed')}</p>
        <Button variant="secondary" size="sm" onClick={() => void report.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    )
  }
  if (report.data.byPaymentMethod.length === 0) return null
  return (
    <ul className="divide-y divide-border text-sm sm:border-l sm:border-border sm:pl-6">
      {report.data.byPaymentMethod.map((row) => {
        const Icon = METHOD_ICONS[row.paymentMethod]
        return (
          <li key={row.paymentMethod} className="flex items-center gap-3 py-2 first:pt-0">
            <Icon className="size-5 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 flex-1">{t(`payment.${row.paymentMethod}`)}</span>
            <span className="text-muted tabular-nums">
              {t('dashboard.ordersCount', { count: row.orderCount })}
            </span>
            <span className="min-w-20 text-right font-semibold tabular-nums">
              {formatCurrency(row.netSales)}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
