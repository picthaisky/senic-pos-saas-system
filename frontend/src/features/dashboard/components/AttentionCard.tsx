import type { UseQueryResult } from '@tanstack/react-query'
import {
  BadgeCheck,
  CircleCheck,
  ClipboardList,
  Clock,
  Coins,
  type LucideIcon,
  PackageOpen,
} from 'lucide-react'
import { lazy, type ReactNode, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import { planNotice } from '@/components/layout/plan-notice'
import { useMaySell, usePages } from '@/components/layout/shell'
import { useOrderQueue } from '@/features/pos/offline/queue'
import type { SalesReport } from '@/features/reports/api'
import { cannotLoad } from '@/features/reports/shared/load'
import { LoadProblem } from '@/features/reports/shared/LoadProblem'
import { OpenLink } from '@/features/reports/shared/OpenLink'
import { Skeleton } from '@/features/reports/shared/Skeleton'
import { useSubscription } from '@/features/subscription/api'
import { formatCurrency } from '@/lib/format'
import type { DashboardSummary } from '../api'

// The till's own button: it opens the list where the waiting sales can be sent.
const OfflineQueueButton = lazy(() =>
  import('@/features/pos/components/OfflineQueue').then((m) => ({
    default: m.OfflineQueueButton,
  })),
)

interface AttentionCardProps {
  summary: UseQueryResult<DashboardSummary>
  /** The report of the period, and how that period is called and written in an address. */
  report: UseQueryResult<SalesReport>
  period: string
  periodParams: string
}

/** What someone in the shop should do something about, each with the way to do it. */
export function AttentionCard({ summary, report, period, periodParams }: AttentionCardProps) {
  const { t } = useTranslation()
  const pages = usePages()
  const may = (path: string) => pages.some((page) => page.path === path)
  const maySell = useMaySell()
  const waiting = useOrderQueue((state) => state.orders.length)
  const plan = useSubscription()
  // Only the Admin and the Owner can do something about the plan.
  const planText = may('/subscription') ? planNotice(plan.data, t) : null
  const lowStock = summary.data?.lowStockCount ?? 0
  const negativeStock = summary.data?.negativeStockCount ?? 0
  const withoutCost = report.data?.totals.salesWithoutCost ?? 0

  const rows: ReactNode[] = []
  if (negativeStock > 0) {
    rows.push(
      <Row
        key="negative"
        icon={ClipboardList}
        title={t('dashboard.negativeStock', { number: negativeStock })}
        action={
          may('/inventory') && (
            // Without "on sale": an item closed since is counted as well.
            <OpenLink to="/inventory?negativeStock=1">{t('dashboard.viewNegativeStock')}</OpenLink>
          )
        }
      />,
    )
  }
  if (lowStock > 0) {
    rows.push(
      <Row
        key="stock"
        icon={PackageOpen}
        title={t('dashboard.lowStockCount', { number: lowStock })}
        action={
          may('/inventory') && (
            // The count is over the items on sale, so the list is too.
            <OpenLink to="/inventory?lowStock=1&isActive=true">
              {t('dashboard.viewLowStock')}
            </OpenLink>
          )
        }
      />,
    )
  }
  if (maySell && waiting > 0) {
    rows.push(
      <Row
        key="waiting"
        icon={Clock}
        title={t('offline.queueButton', { count: waiting })}
        note={t('dashboard.onThisDevice')}
        action={
          <Suspense>
            <OfflineQueueButton />
          </Suspense>
        }
      />,
    )
  }
  if (withoutCost > 0) {
    rows.push(
      <Row
        key="cost"
        icon={Coins}
        title={t('dashboard.withoutCost', { amount: formatCurrency(withoutCost), period })}
        note={`${t('dashboard.withoutCostNote')} ${t('reports.costForNextSales')}`}
        action={
          <OpenLink to={`/reports?view=byItem&noCost=1&${periodParams}`}>
            {t('dashboard.viewWithoutCost')}
          </OpenLink>
        }
      />,
    )
  }
  if (planText) {
    rows.push(
      <Row
        key="plan"
        icon={BadgeCheck}
        title={planText}
        action={<OpenLink to="/subscription">{t('plan.view')}</OpenLink>}
      />,
    )
  }

  const failed = [summary, report].find((query) => !query.data && cannotLoad(query))
  const loading = !failed && (!summary.data || !report.data)

  return (
    <section
      aria-label={t('dashboard.attention')}
      className="min-w-0 rounded-xl border border-border bg-surface p-4 shadow-card sm:p-5"
    >
      <h2 className="text-lg font-semibold">{t('dashboard.attention')}</h2>
      {rows.length > 0 && <ul className="mt-1 divide-y divide-border">{rows}</ul>}
      {loading && <Skeleton className="mt-3 min-h-16" />}
      {failed && <LoadProblem query={failed} />}
      {/* Said only when everything was looked at. */}
      {rows.length === 0 && !loading && !failed && (
        <p className="mt-3 flex items-center gap-2 text-muted">
          <CircleCheck className="size-5 shrink-0 text-success" aria-hidden="true" />
          {t('dashboard.attentionNone')}
        </p>
      )}
    </section>
  )
}

interface RowProps {
  icon: LucideIcon
  title: string
  note?: string
  action?: ReactNode
}

function Row({ icon: Icon, title, note, action }: RowProps) {
  return (
    <li className="flex items-start gap-3 py-2.5">
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-warning-soft text-warning"
      >
        <Icon className="size-5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 self-center">
        <div className="min-w-0 max-sm:w-full sm:max-w-[60%]">
          <p className="font-medium">{title}</p>
          {note && <p className="text-sm text-muted">{note}</p>}
        </div>
        {action}
      </div>
    </li>
  )
}
