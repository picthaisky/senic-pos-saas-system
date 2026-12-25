import type { UseQueryResult } from '@tanstack/react-query'
import { Banknote, ChartColumn, Receipt, RefreshCw, ShoppingBag, Table2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NoSalesIllustration } from '@/components/illustrations'
import { InstallNotice } from '@/components/install/InstallNotice'
import {
  Button,
  Card,
  Chip,
  ChipGroup,
  type Column,
  DataTable,
  EmptyState,
  KpiCard,
  PageHeader,
} from '@/components/ui'
import { type SalesReport, useSalesReport } from '@/features/reports/api'
import { useAddress } from '@/features/reports/shared/address'
import { cannotLoad } from '@/features/reports/shared/load'
import { LoadProblem } from '@/features/reports/shared/LoadProblem'
import { OpenLink } from '@/features/reports/shared/OpenLink'
import { formatPeriod, lastDays, lastDaysParams } from '@/features/reports/shared/period'
import { ProfitCard } from '@/features/reports/shared/ProfitCard'
import { Skeleton } from '@/features/reports/shared/Skeleton'
import { cn } from '@/lib/cn'
import { formatCurrency, formatDateTime, formatDay, formatNumber } from '@/lib/format'
import { type DailySales, type DashboardSummary, type TopItem, useDashboardSummary } from '../api'
import { AttentionCard } from '../components/AttentionCard'
import { SalesChart } from '../components/SalesChart'
import { TodayCard } from '../components/TodayCard'

const PERIODS = [7, 30] as const

export function DashboardPage() {
  const { t } = useTranslation()
  const address = useAddress()
  const days = address.params.get('days') === '30' ? 30 : 7
  const period = lastDays(days)
  const periodName = t('dashboard.lastDays', { count: days })
  // The same days for the page behind a figure, so that it adds up to that figure.
  const periodParams = new URLSearchParams(lastDaysParams(days)).toString()

  const summary = useDashboardSummary(period)
  const today = useSalesReport(lastDays(1), true)
  const report = useSalesReport(period, true)

  const queries = [summary, today, report]
  const refresh = () => queries.forEach((query) => void query.refetch())
  const refreshing = queries.some((query) => query.isFetching && !query.isPending)
  const loaded = queries.filter((query) => query.data)
  // Nothing came at all: one message for the page, not the same one five times.
  const nothing = loaded.length === 0 && queries.every(cannotLoad)
  // The oldest answer on the page, so that no figure is older than the page says.
  const updatedAt = Math.min(...loaded.map((query) => query.dataUpdatedAt))

  return (
    <>
      <PageHeader
        title={t('nav.dashboard')}
        actions={
          <>
            {loaded.length > 0 && (
              <p className="text-sm text-muted">
                {t('dashboard.updatedAt', {
                  time: formatDateTime(new Date(updatedAt).toISOString()),
                })}
              </p>
            )}
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('common.refresh')}
              title={t('common.refresh')}
              loading={refreshing}
              onClick={refresh}
            >
              {!refreshing && <RefreshCw className="size-5" aria-hidden="true" />}
            </Button>
          </>
        }
      />
      <InstallNotice />

      {nothing ? (
        <Card>
          <LoadProblem query={summary} onRetry={refresh} />
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
            <TodayCard report={today} summary={summary} />
            <AttentionCard
              summary={summary}
              report={report}
              period={periodName}
              periodParams={periodParams}
            />
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h2 className="text-lg font-semibold">{t('reports.totals')}</h2>
              <p className="text-sm text-muted">{formatPeriod(period)}</p>
            </div>
            <ChipGroup label={t('dashboard.period')}>
              {PERIODS.map((option) => (
                <Chip
                  key={option}
                  compact
                  pressed={days === option}
                  onClick={() => address.change({ days: option === 7 ? null : String(option) })}
                >
                  {t('dashboard.lastDays', { count: option })}
                </Chip>
              ))}
            </ChipGroup>
          </div>

          <Figures summary={summary} report={report} periodParams={periodParams} />

          <div className="grid gap-4 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
            <Block query={summary} className="min-h-80">
              {(data) => <SalesByDay data={data.salesByDay} periodParams={periodParams} />}
            </Block>
            <Block query={summary} className="min-h-80">
              {(data) => <TopItems items={data.topItems} periodParams={periodParams} />}
            </Block>
          </div>
        </div>
      )}
    </>
  )
}

interface BlockProps<T> {
  query: UseQueryResult<T>
  className?: string
  children: (data: T) => ReactNode
}

/** One part of the page, which loads and fails alone. */
function Block<T>({ query, className, children }: BlockProps<T>) {
  if (query.data) {
    return (
      // Still the figures of the period chosen before: dimmed, so that nobody reads them as new.
      <div className={cn('min-w-0 transition-opacity', query.isPlaceholderData && 'opacity-60')}>
        {children(query.data)}
      </div>
    )
  }
  return (
    <Card className="min-w-0">
      {cannotLoad(query) ? <LoadProblem query={query} /> : <Skeleton className={className} />}
    </Card>
  )
}

interface FiguresProps {
  summary: UseQueryResult<DashboardSummary>
  report: UseQueryResult<SalesReport>
  periodParams: string
}

/** The four figures of the period. The report has them all; the summary has three of them. */
function Figures({ summary, report, periodParams }: FiguresProps) {
  const { t } = useTranslation()
  const totals = summary.data && {
    netSales: summary.data.totalSales,
    orderCount: summary.data.orderCount,
    averageOrderValue: summary.data.averageOrderValue,
  }
  const dim = (query: UseQueryResult) =>
    cn('grid min-w-0 transition-opacity', query.isPlaceholderData && 'opacity-60')

  return (
    // Two in a row from 360 px; below that an amount would not fit beside another.
    <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4 lg:grid-cols-4">
      {totals ? (
        <>
          <div className={dim(summary)}>
            <KpiCard
              icon={Banknote}
              label={t('dashboard.totalSales')}
              value={formatCurrency(totals.netSales)}
              note={t('dashboard.netSalesHint')}
              action={
                <OpenLink to={`/reports?view=byDay&${periodParams}`}>
                  {t('dashboard.viewByDay')}
                </OpenLink>
              }
            />
          </div>
          <div className={dim(summary)}>
            <KpiCard
              icon={ShoppingBag}
              label={t('dashboard.orders')}
              value={formatNumber(totals.orderCount)}
              note={t('dashboard.ordersHint')}
              action={
                <OpenLink to={`/orders?status=Completed&${periodParams}`}>
                  {t('dashboard.viewBills')}
                </OpenLink>
              }
            />
          </div>
          <div className={dim(summary)}>
            <KpiCard
              icon={Receipt}
              label={t('dashboard.averageOrder')}
              value={formatCurrency(totals.averageOrderValue)}
              note={t('dashboard.averageHint')}
            />
          </div>
        </>
      ) : (
        <Card className="col-span-full lg:col-span-3">
          {cannotLoad(summary) ? (
            <LoadProblem query={summary} />
          ) : (
            <Skeleton className="min-h-24" />
          )}
        </Card>
      )}
      {report.data ? (
        <div className={dim(report)}>
          <ProfitCard
            totals={report.data.totals}
            action={
              <OpenLink to={`/reports?view=byItem&${periodParams}`}>
                {t('dashboard.viewByItem')}
              </OpenLink>
            }
          />
        </div>
      ) : (
        <Card className="min-w-0">
          {cannotLoad(report) ? <LoadProblem query={report} /> : <Skeleton className="min-h-24" />}
        </Card>
      )}
    </div>
  )
}

function SalesByDay({ data, periodParams }: { data: DailySales[]; periodParams: string }) {
  const { t } = useTranslation()
  const [asTable, setAsTable] = useState(false)
  const none = data.every((day) => day.orderCount === 0)

  const columns: Column<DailySales>[] = [
    { key: 'date', header: t('dashboard.date'), cell: (day) => formatDay(day.date) },
    {
      key: 'total',
      header: t('dashboard.totalSales'),
      align: 'right',
      cell: (day) => formatCurrency(day.total),
    },
    {
      key: 'orders',
      header: t('dashboard.orders'),
      align: 'right',
      cell: (day) => formatNumber(day.orderCount),
    },
  ]

  return (
    <Card
      title={t('dashboard.salesByDay')}
      className="h-full min-w-0"
      actions={
        !none && (
          <Button variant="secondary" size="sm" onClick={() => setAsTable(!asTable)}>
            {asTable ? (
              <ChartColumn className="size-4" aria-hidden="true" />
            ) : (
              <Table2 className="size-4" aria-hidden="true" />
            )}
            {t(asTable ? 'dashboard.showChart' : 'dashboard.showTable')}
          </Button>
        )
      }
    >
      {none ? (
        <EmptyState title={t('dashboard.noSales')} illustration={<NoSalesIllustration />} />
      ) : (
        <>
          {asTable ? (
            <DataTable
              caption={t('dashboard.salesByDay')}
              columns={columns}
              rows={data}
              rowKey={(day) => day.date}
            />
          ) : (
            <SalesChart data={data} />
          )}
          <div className="mt-2 flex justify-end">
            <OpenLink to={`/reports?view=byDay&${periodParams}`}>
              {t('dashboard.viewByDay')}
            </OpenLink>
          </div>
        </>
      )}
    </Card>
  )
}

function TopItems({ items, periodParams }: { items: TopItem[]; periodParams: string }) {
  const { t } = useTranslation()
  const columns: Column<TopItem>[] = [
    { key: 'name', header: t('dashboard.item'), cell: (item) => item.name },
    {
      key: 'quantity',
      header: t('dashboard.unitsSold'),
      align: 'right',
      card: 'subtitle',
      cell: (item) => t('dashboard.pieces', { number: formatNumber(item.quantity) }),
    },
    {
      key: 'total',
      // Not "net sales": the bill discounts are not taken off here.
      header: t('reports.amount'),
      align: 'right',
      card: 'amount',
      cell: (item) => <span className="font-semibold">{formatCurrency(item.total)}</span>,
    },
  ]

  return (
    <Card title={t('dashboard.topItems')} className="h-full min-w-0">
      <p className="mb-2 text-sm text-muted">{t('dashboard.topItemsNote')}</p>
      <DataTable
        caption={t('dashboard.topItems')}
        columns={columns}
        rows={items}
        rowKey={(item) => item.inventoryItemId}
        cards
        empty={t('dashboard.noSales')}
      />
      {items.length > 0 && (
        <div className="mt-2 flex justify-end">
          <OpenLink to={`/reports?view=byItem&${periodParams}`}>
            {t('dashboard.viewAllItems')}
          </OpenLink>
        </div>
      )}
    </Card>
  )
}
