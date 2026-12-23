import {
  Banknote,
  ChevronDown,
  CloudUpload,
  Download,
  Receipt,
  ShoppingBag,
  TriangleAlert,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NoSalesIllustration } from '@/components/illustrations'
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
  PHONE_QUERY,
  useMediaQuery,
} from '@/components/ui'
import { SalesChart } from '@/features/dashboard/components/SalesChart'
import { useFeature } from '@/features/subscription/api'
import { LockedFeatureButton } from '@/features/subscription/components/LockedFeatureButton'
import { cn } from '@/lib/cn'
import { saveFile } from '@/lib/export-csv'
import { formatCurrency, formatDay, formatIsoDay, formatNumber } from '@/lib/format'
import { toast } from '@/stores/toast'
import { type LateBills, reportsApi, type SalesReport, useSalesReport } from '../api'
import { useAddress } from '../shared/address'
import { cannotLoad } from '../shared/load'
import { LoadProblem } from '../shared/LoadProblem'
import { OpenLink } from '../shared/OpenLink'
import { isComplete, lastDaysParams, type Period, periodOf } from '../shared/period'
import { PeriodChips, PeriodDates } from '../shared/PeriodFilter'
import { ProfitCard } from '../shared/ProfitCard'
import { Skeleton } from '../shared/Skeleton'

const VIEWS = ['byDay', 'byItem', 'byCategory', 'byCashier', 'byPaymentMethod'] as const
type View = (typeof VIEWS)[number]

const DEFAULT_DAYS = 30

/** The longest list shown on screen; the spreadsheet always has every row. */
const MAX_ROWS = 100

export function ReportsPage() {
  const { t, i18n } = useTranslation()
  const address = useAddress()
  const period = periodOf(address.params, DEFAULT_DAYS)
  const view = VIEWS.find((name) => name === address.params.get('view')) ?? 'byDay'
  const onlyWithoutCost = address.params.get('noCost') === '1'
  const [downloading, setDownloading] = useState(false)
  const canExport = useFeature('reports_export')

  // An emptied or reversed period is not sent: the last good report stays on screen.
  const { from, to } = period
  const valid = isComplete(period)
  const report = useSalesReport({ from, to }, valid)
  const data = report.data

  async function download() {
    setDownloading(true)
    try {
      const file = await reportsApi.salesWorkbook(
        { from, to },
        i18n.language === 'en' ? 'en' : 'th',
      )
      saveFile(`sales-${from}-${to}.xlsx`, file)
    } catch {
      toast.error(t('common.exportFailed'))
    } finally {
      setDownloading(false)
    }
  }

  return (
    <>
      <PageHeader
        title={t('nav.reports')}
        actions={
          // The spreadsheet is a feature of the plan; the report on screen is not.
          canExport ? (
            <Button
              variant="secondary"
              disabled={!valid || !data}
              loading={downloading}
              onClick={() => void download()}
            >
              {!downloading && <Download className="size-5" />}
              {t('reports.download')}
            </Button>
          ) : (
            <LockedFeatureButton label={t('reports.download')} />
          )
        }
      />

      <div className="flex flex-col gap-4">
        <PeriodChips address={address} period={period} defaultDays={DEFAULT_DAYS} />
        <PeriodDates address={address} period={period} />

        {data ? (
          <div
            className={cn(
              'flex min-w-0 flex-col gap-4 transition-opacity',
              report.isPlaceholderData && 'opacity-60',
            )}
          >
            <Totals totals={data.totals} period={period} />
            {data.totals.salesWithoutCost > 0 && (
              <div className="flex items-start gap-2 rounded-xl bg-warning-soft px-4 py-3 text-sm">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                <p>
                  {t('reports.withoutCost', {
                    amount: formatCurrency(data.totals.salesWithoutCost),
                  })}{' '}
                  {t('reports.costForNextSales')}
                </p>
              </div>
            )}
            {data.late && <LateSales late={data.late} />}
            <Card className="min-w-0">
              <ChipGroup label={t('reports.view')} scroll>
                {VIEWS.map((option) => (
                  <Chip
                    key={option}
                    compact
                    pressed={view === option}
                    onClick={() =>
                      address.change({ view: option === 'byDay' ? null : option, noCost: null })
                    }
                  >
                    {t(`reports.views.${option}`)}
                  </Chip>
                ))}
              </ChipGroup>
              {view === 'byItem' && (onlyWithoutCost || data.totals.salesWithoutCost > 0) && (
                <div className="mt-3">
                  <Chip
                    compact
                    pressed={onlyWithoutCost}
                    onClick={() => address.change({ noCost: onlyWithoutCost ? null : '1' })}
                  >
                    {t('reports.onlyNoCost')}
                  </Chip>
                </div>
              )}
              <div className="mt-4">
                <ReportTable view={view} report={data} onlyWithoutCost={onlyWithoutCost} />
              </div>
              <Explanation />
            </Card>
          </div>
        ) : cannotLoad(report) ? (
          <Card>
            <LoadProblem query={report} />
          </Card>
        ) : (
          valid && (
            <Card>
              <Skeleton className="min-h-80" />
            </Card>
          )
        )}
      </div>
    </>
  )
}

/** The figures of the period: four large ones, and the rest in a row under them. */
function Totals({ totals, period }: { totals: SalesReport['totals']; period: Period }) {
  const { t } = useTranslation()
  const days = new URLSearchParams(
    period.preset ? lastDaysParams(period.preset) : { from: period.from, to: period.to },
  )
  const small: { label: string; value: string; note?: string; link?: string }[] = [
    { label: t('reports.discounts'), value: formatCurrency(totals.discounts) },
    // A shop without VAT has no tax to show.
    ...(totals.taxAmount > 0
      ? [
          { label: t('reports.tax'), value: formatCurrency(totals.taxAmount) },
          {
            label: t('reports.beforeVat'),
            value: formatCurrency(totals.netSales - totals.taxAmount),
          },
        ]
      : []),
    {
      label: t('reports.cancelled'),
      value: formatNumber(totals.cancelledCount),
      note: t('reports.cancelledHint'),
      link: totals.cancelledCount > 0 ? `/orders?status=Cancelled&${days.toString()}` : undefined,
    },
  ]

  return (
    <section aria-label={t('reports.totals')} className="flex flex-col gap-3 sm:gap-4">
      <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4 lg:grid-cols-4">
        <KpiCard
          icon={Banknote}
          label={t('reports.netSales')}
          value={formatCurrency(totals.netSales)}
          note={t('dashboard.netSalesHint')}
        />
        <KpiCard
          icon={ShoppingBag}
          label={t('reports.orders')}
          value={formatNumber(totals.orderCount)}
          note={t('dashboard.ordersHint')}
          action={
            totals.orderCount > 0 && (
              <OpenLink to={`/orders?status=Completed&${days.toString()}`}>
                {t('dashboard.viewBills')}
              </OpenLink>
            )
          }
        />
        <KpiCard
          icon={Receipt}
          label={t('reports.average')}
          value={formatCurrency(totals.averageOrderValue)}
        />
        <ProfitCard totals={totals} />
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border border-border bg-surface px-4 py-3 shadow-card sm:flex sm:flex-wrap sm:gap-x-10 sm:px-5">
        {small.map((figure) => (
          <div key={figure.label} className="min-w-0">
            <dt className="text-sm text-muted">{figure.label}</dt>
            <dd className="font-semibold tabular-nums">{figure.value}</dd>
            {figure.note && <dd className="text-xs text-muted">{figure.note}</dd>}
            {figure.link && (
              <dd>
                <OpenLink to={figure.link}>{t('dashboard.viewBills')}</OpenLink>
              </dd>
            )}
          </div>
        ))}
      </dl>
    </section>
  )
}

/** Which part of the figures came later, and what of it may concern a VAT return already filed. */
function LateSales({ late }: { late: NonNullable<SalesReport['late']> }) {
  const { t } = useTranslation()
  const { afterMonthEnd, cancelledAfterMonthEnd } = late
  const overMonth = afterMonthEnd.orderCount > 0
  const cancelled = cancelledAfterMonthEnd.orderCount > 0
  if (late.orderCount === 0 && !cancelled) return null
  const values = (bills: LateBills) => ({
    count: bills.orderCount,
    amount: formatCurrency(bills.netSales),
    tax: formatCurrency(bills.taxAmount),
  })
  return (
    <section
      aria-label={t('reports.late.title')}
      className={cn(
        'flex items-start gap-2 rounded-xl px-4 py-3 text-sm',
        overMonth || cancelled ? 'bg-warning-soft' : 'border border-border bg-surface',
      )}
    >
      <CloudUpload className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
      <div className="flex min-w-0 flex-col gap-1">
        {late.orderCount > 0 && (
          <p>
            {t('reports.late.included', {
              count: late.orderCount,
              amount: formatCurrency(late.netSales),
            })}
          </p>
        )}
        {overMonth && <p>{t('reports.late.afterMonth', values(afterMonthEnd))}</p>}
        {cancelled && <p>{t('reports.late.cancelled', values(cancelledAfterMonthEnd))}</p>}
        {(overMonth || cancelled) && <p className="font-medium">{t('reports.late.vat')}</p>}
      </div>
    </section>
  )
}

function Explanation() {
  const { t } = useTranslation()
  return (
    <details className="group mt-4 text-sm text-muted">
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1 rounded font-medium text-fg [&::-webkit-details-marker]:hidden">
        <ChevronDown
          className="size-4 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
        {t('reports.how')}
      </summary>
      <div className="flex max-w-prose flex-col gap-2 pb-1">
        <p>{t('reports.note')}</p>
        <p>{t('reports.profitNote')}</p>
        <p>{t('reports.cancelNote')}</p>
        <p>{t('reports.late.note')}</p>
      </div>
    </details>
  )
}

/** A dash where the cost was not recorded, so no profit can be worked out. */
const moneyOrDash = (value: number | null) =>
  value === null ? <span className="text-muted">–</span> : formatCurrency(value)

interface ReportTableProps {
  view: View
  report: SalesReport
  onlyWithoutCost: boolean
}

function ReportTable({ view, report, onlyWithoutCost }: ReportTableProps) {
  const { t } = useTranslation()
  const phone = useMediaQuery(PHONE_QUERY)
  const caption = t(`reports.views.${view}`)

  /** Bills and net sales, the figures of the views that are not about goods. */
  function sales<T extends { orderCount: number; netSales: number }>(): Column<T>[] {
    return [
      {
        key: 'orders',
        header: t('reports.orders'),
        align: 'right',
        card: 'subtitle',
        // A card has no headers, so the number needs its unit.
        cell: (row) =>
          phone
            ? t('dashboard.ordersCount', { count: row.orderCount })
            : formatNumber(row.orderCount),
      },
      {
        key: 'net',
        header: t('reports.netSales'),
        align: 'right',
        card: 'amount',
        cell: (row) => formatCurrency(row.netSales),
      },
    ]
  }

  function goods<
    T extends { quantity: number; amount: number; cost: number | null; profit: number | null },
  >(): Column<T>[] {
    return [
      {
        key: 'quantity',
        header: t('reports.quantity'),
        align: 'right',
        cell: (row) => formatNumber(row.quantity),
      },
      {
        key: 'amount',
        header: t('reports.amount'),
        align: 'right',
        card: 'amount',
        cell: (row) => formatCurrency(row.amount),
      },
      {
        key: 'cost',
        header: t('reports.cost'),
        align: 'right',
        cell: (row) => moneyOrDash(row.cost),
      },
      {
        key: 'profit',
        header: t('reports.grossProfit'),
        align: 'right',
        cell: (row) => moneyOrDash(row.profit),
      },
    ]
  }

  const givenDiscounts: Column<SalesReport['byCashier'][number]> = {
    key: 'discounts',
    header: t('reports.givenDiscounts'),
    align: 'right',
    cell: ({ discounts = 0, discountedOrderCount = 0 }) => (
      <>
        {formatCurrency(discounts)}
        {discountedOrderCount > 0 && (
          <span className="block text-xs text-muted">
            {t('reports.discountedBills', {
              count: discountedOrderCount,
              number: formatNumber(discountedOrderCount),
            })}
          </span>
        )}
      </>
    ),
  }

  const category = (name: string | null) =>
    name ?? <span className="text-muted">{t('reports.noCategory')}</span>

  switch (view) {
    case 'byDay': {
      // "1 Jan" twice in one list is two different days.
      const twoYears = report.from.slice(0, 4) !== report.to.slice(0, 4)
      return (
        <>
          {report.totals.orderCount > 0 && report.byDay.length > 1 && (
            <div className="mb-4">
              <SalesChart
                withTable={false}
                data={report.byDay.map((row) => ({
                  date: row.date,
                  total: row.netSales,
                  orderCount: row.orderCount,
                }))}
              />
            </div>
          )}
          <Rows
            caption={caption}
            columns={[
              {
                key: 'date',
                header: t('reports.date'),
                cell: (row) => (twoYears ? formatIsoDay(row.date) : formatDay(row.date)),
              },
              ...sales<SalesReport['byDay'][number]>(),
            ]}
            // Newest day first: that is the one people look for.
            rows={[...report.byDay].reverse()}
            rowKey={(row) => row.date}
          />
        </>
      )
    }
    case 'byItem':
      return (
        <Rows
          caption={caption}
          columns={[
            {
              key: 'name',
              header: t('reports.item'),
              cell: (row) => <span className="font-medium">{row.name}</span>,
            },
            {
              key: 'category',
              header: t('reports.category'),
              card: 'subtitle',
              cell: (row) => category(row.category),
            },
            ...goods<SalesReport['byItem'][number]>(),
          ]}
          rows={onlyWithoutCost ? report.byItem.filter((row) => row.cost === null) : report.byItem}
          rowKey={(row) => row.inventoryItemId}
          empty={
            onlyWithoutCost && report.byItem.length > 0
              ? t(
                  report.totals.salesWithoutCost > 0
                    ? 'reports.noneWithoutCost'
                    : 'reports.noneMissing',
                )
              : undefined
          }
        />
      )
    case 'byCategory':
      return (
        <Rows
          caption={caption}
          columns={[
            {
              key: 'category',
              header: t('reports.category'),
              cell: (row) => category(row.category),
            },
            ...goods<SalesReport['byCategory'][number]>(),
          ]}
          rows={report.byCategory}
          rowKey={(row) => row.category ?? ''}
        />
      )
    case 'byCashier':
      return (
        <Rows
          caption={caption}
          columns={[
            {
              key: 'name',
              header: t('reports.cashier'),
              cell: (row) =>
                row.name ?? <span className="text-muted">{t('reports.unknownCashier')}</span>,
            },
            ...sales<SalesReport['byCashier'][number]>(),
            ...(report.byCashier.some((row) => row.discounts !== undefined)
              ? [givenDiscounts]
              : []),
          ]}
          rows={report.byCashier}
          rowKey={(row) => row.userId ?? ''}
        />
      )
    case 'byPaymentMethod':
      return (
        <Rows
          caption={caption}
          columns={[
            {
              key: 'method',
              header: t('orders.payment'),
              cell: (row) => t(`payment.${row.paymentMethod}`),
            },
            ...sales<SalesReport['byPaymentMethod'][number]>(),
          ]}
          rows={report.byPaymentMethod}
          rowKey={(row) => row.paymentMethod}
        />
      )
  }
}

interface RowsProps<T> {
  caption: string
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string
  /** Why there are no rows, when it is not that nothing was sold. */
  empty?: ReactNode
}

/** One table of the report. Long lists are cut on screen, and the page says so. */
function Rows<T>({ caption, columns, rows, rowKey, empty }: RowsProps<T>) {
  const { t } = useTranslation()
  return (
    <>
      <DataTable
        caption={caption}
        columns={columns}
        rows={rows.slice(0, MAX_ROWS)}
        rowKey={rowKey}
        cards
        empty={
          empty ?? <EmptyState title={t('reports.empty')} illustration={<NoSalesIllustration />} />
        }
      />
      {rows.length > MAX_ROWS && (
        <p className="mt-2 text-sm text-muted">
          {t('reports.cut', { shown: MAX_ROWS, total: formatNumber(rows.length) })}
        </p>
      )}
    </>
  )
}
