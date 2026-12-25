import { Download, Eye, FileX2 } from 'lucide-react'
import { lazy, Suspense, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NoSalesIllustration } from '@/components/illustrations'
import {
  Button,
  Card,
  type Column,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Input,
  PageHeader,
  Pagination,
  PHONE_QUERY,
  Select,
  useMediaQuery,
} from '@/components/ui'
import type { Order, OrderStatus } from '@/features/pos/types'
import { pagingOf, useAddress } from '@/features/reports/shared/address'
import { FormError } from '@/features/reports/shared/FormError'
import { cannotLoad } from '@/features/reports/shared/load'
import { LoadProblem } from '@/features/reports/shared/LoadProblem'
import {
  daysAgo,
  formatTime,
  isComplete,
  lastDaysParams,
  periodOf,
} from '@/features/reports/shared/period'
import { PeriodChips, PeriodDates } from '@/features/reports/shared/PeriodFilter'
import { PhoneFilters } from '@/features/reports/shared/PhoneFilters'
import { Skeleton } from '@/features/reports/shared/Skeleton'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/cn'
import { type CsvColumn, datedFilename, downloadCsv } from '@/lib/export-csv'
import { formatCurrency, formatDateTime, formatIsoDay, formatNumber, toIsoDate } from '@/lib/format'
import { clampPage } from '@/lib/paging'
import { hasAnyRole, useAuthStore } from '@/stores/auth'
import { toast } from '@/stores/toast'
import { CANCEL_REASON_MAX, ordersApi, useCancelOrder, useOrdersPage } from '../api'
import { OrderDetailModal } from '../components/OrderDetailModal'
import { OrderStatusBadge } from '../components/OrderStatusBadge'

const DiscardedSalesModal = lazy(() =>
  import('../components/DiscardedSalesModal').then((m) => ({ default: m.DiscardedSalesModal })),
)

/** What the till can produce today; the API knows more statuses, shown if they ever appear. */
const STATUS_FILTERS: readonly OrderStatus[] = ['Completed', 'Cancelled']

const DEFAULT_DAYS = 7

export function OrdersPage() {
  const { t } = useTranslation()
  // Same rule as the API: only managers cancel bills; a viewer reads.
  const canCancel = useAuthStore((state) => hasAnyRole(state.user, ['Admin', 'Owner']))
  const phone = useMediaQuery(PHONE_QUERY)

  const address = useAddress()
  const period = periodOf(address.params, DEFAULT_DAYS)
  const status = STATUS_FILTERS.find((name) => name === address.params.get('status'))
  const { page, pageSize, onPageChange, onPageSizeChange } = pagingOf(address)
  /** The open bill. Kept here and not looked up in the list, which it may have left since. */
  const [viewing, setViewing] = useState<Order | null>(null)
  const [cancelling, setCancelling] = useState<Order | null>(null)
  const [reason, setReason] = useState('')
  const [reasonMissing, setReasonMissing] = useState(false)
  const reasonField = useRef<HTMLInputElement>(null)
  const [exporting, setExporting] = useState(false)
  const [showingDiscarded, setShowingDiscarded] = useState(false)

  // An emptied or reversed range is not sent: the last good list stays on screen.
  const validRange = isComplete(period)
  const filter = { from: period.from, to: period.to, status }
  // Paging is done by the server: only one page of bills is ever loaded.
  const [shown, setShown] = useState<{ total?: number }>({})
  const currentPage = clampPage(page, pageSize, shown.total)
  const orders = useOrdersPage(filter, { page: currentPage + 1, pageSize }, validRange)
  if (orders.data && orders.data.total !== shown.total) setShown({ total: orders.data.total })
  const cancel = useCancelOrder()

  const rows = orders.data?.items ?? []
  const total = orders.data?.total ?? 0

  const setStatus = (next: string) => address.change({ status: next || null, page: null })

  function confirmCancel() {
    if (!cancelling) return
    const cancelReason = reason.trim()
    if (!cancelReason) {
      setReasonMissing(true)
      reasonField.current?.focus()
      return
    }
    cancel.mutate(
      { id: cancelling.id, reason: cancelReason },
      {
        onSuccess: () => {
          toast.success(t('orders.cancelled', { number: cancelling.orderNumber }))
          // The bill stays open with its new status, also when the list no longer shows it.
          setViewing({ ...cancelling, status: 'Cancelled', cancelReason })
          endQuestion()
        },
      },
    )
  }

  function endQuestion() {
    setCancelling(null)
    setReason('')
    setReasonMissing(false)
  }

  function closeQuestion() {
    // Once it is sent there is no way back: the answer must be seen.
    if (cancel.isPending) return
    cancel.reset()
    endQuestion()
  }

  /** Exports every bill matching the filters, not just the visible page. */
  async function exportCsv() {
    const columns: CsvColumn<Order>[] = [
      { header: t('orders.time'), value: (order) => formatDateTime(order.createdAt) },
      { header: t('pos.orderNumber'), value: (order) => order.orderNumber },
      { header: t('orders.customer'), value: (order) => order.customerName || t('pos.walkIn') },
      {
        header: t('orders.items'),
        value: (order) =>
          order.items.map((line) => `${line.itemName} × ${line.quantity}`).join('; '),
      },
      { header: t('orders.payment'), value: (order) => t(`payment.${order.paymentMethod}`) },
      { header: t('pos.subtotal'), value: (order) => order.totalAmount },
      { header: t('orders.discount'), value: (order) => order.discountAmount },
      { header: t('orders.tax'), value: (order) => order.taxAmount },
      { header: t('pos.total'), value: (order) => order.netAmount },
      { header: t('orders.status'), value: (order) => t(`orders.statuses.${order.status}`) },
      { header: t('orders.cancelReason'), value: (order) => order.cancelReason ?? '' },
    ]
    setExporting(true)
    try {
      downloadCsv(datedFilename('orders'), await ordersApi.list(filter), columns)
    } catch {
      toast.error(t('common.exportFailed'))
    } finally {
      setExporting(false)
    }
  }

  const statusSelect = (
    <Select
      label={t('orders.status')}
      labelHidden={!phone}
      compact
      value={status ?? ''}
      onChange={(event) => setStatus(event.target.value)}
    >
      <option value="">{t('orders.allStatuses')}</option>
      {STATUS_FILTERS.map((value) => (
        <option key={value} value={value}>
          {t(`orders.statuses.${value}`)}
        </option>
      ))}
    </Select>
  )

  return (
    <>
      <PageHeader
        title={t('nav.orders')}
        actions={
          <Button
            variant="secondary"
            disabled={total === 0 || !validRange}
            loading={exporting}
            onClick={() => void exportCsv()}
          >
            {!exporting && <Download className="size-5" />}
            {t('common.exportCsv')}
          </Button>
        }
      />

      <Card>
        <div className="mb-3 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <PeriodChips address={address} period={period} defaultDays={DEFAULT_DAYS} />
            </div>
            {phone ? (
              <PhoneFilters count={status ? 1 : 0} onClear={() => setStatus('')}>
                {statusSelect}
              </PhoneFilters>
            ) : (
              <div className="w-44 shrink-0">{statusSelect}</div>
            )}
          </div>
          <PeriodDates address={address} period={period} />
        </div>

        <p className="min-h-5 text-sm text-muted md:mb-2">
          {orders.data &&
            t('orders.summary', {
              count: orders.data.completedCount,
              bills: formatNumber(orders.data.completedCount),
              total: formatCurrency(orders.data.completedTotal),
            })}
        </p>

        {orders.data ? (
          <div className={cn('transition-opacity', orders.isPlaceholderData && 'opacity-60')}>
            {rows.length === 0 ? (
              <EmptyState
                title={t(status ? 'orders.emptyStatus' : 'orders.empty')}
                illustration={<NoSalesIllustration />}
                action={
                  status ? (
                    <Button variant="secondary" onClick={() => setStatus('')}>
                      {t('filters.clear')}
                    </Button>
                  ) : (
                    period.preset !== 30 && (
                      <Button
                        variant="secondary"
                        onClick={() => address.change({ ...lastDaysParams(30), page: null })}
                      >
                        {t('orders.showMonth')}
                      </Button>
                    )
                  )
                }
              />
            ) : phone ? (
              <BillsByDay orders={rows} onOpen={setViewing} />
            ) : (
              <BillTable orders={rows} onOpen={setViewing} />
            )}
            {total > 0 && (
              <Pagination
                page={currentPage}
                pageSize={pageSize}
                total={total}
                onPageChange={onPageChange}
                onPageSizeChange={onPageSizeChange}
              />
            )}
          </div>
        ) : cannotLoad(orders) ? (
          <LoadProblem query={orders} />
        ) : (
          validRange && <Skeleton className="min-h-80" />
        )}
        {canCancel && (
          <Button
            variant="ghost"
            className="-mx-2 mt-2 px-2 text-sm"
            onClick={() => setShowingDiscarded(true)}
          >
            <FileX2 className="size-4" aria-hidden="true" />
            {t('offline.discardedList.title')}
          </Button>
        )}
      </Card>

      {showingDiscarded && (
        <Suspense>
          <DiscardedSalesModal onClose={() => setShowingDiscarded(false)} />
        </Suspense>
      )}

      {viewing && (
        <OrderDetailModal
          order={viewing}
          onClose={() => setViewing(null)}
          onCancelOrder={
            canCancel && viewing.status !== 'Cancelled' ? () => setCancelling(viewing) : undefined
          }
        />
      )}

      <ConfirmDialog
        open={!!cancelling}
        title={t('orders.cancelOrder')}
        confirmLabel={t('orders.cancelOrder')}
        // Not "Cancel" beside "Cancel bill": the two would be easy to mix up.
        cancelLabel={t('orders.keepBill')}
        danger
        loading={cancel.isPending}
        onConfirm={confirmCancel}
        onCancel={closeQuestion}
      >
        <div className="flex flex-col gap-3">
          <p>
            {t('orders.cancelConfirm', {
              number: cancelling?.orderNumber,
              total: formatCurrency(cancelling?.netAmount ?? 0),
            })}
          </p>
          <p className="font-medium">{t('orders.noRefund')}</p>
          <Input
            ref={reasonField}
            label={t('orders.cancelReason')}
            hint={t('orders.cancelReasonHint')}
            error={reasonMissing && !reason.trim() ? t('orders.cancelReasonRequired') : undefined}
            required
            maxLength={CANCEL_REASON_MAX}
            autoComplete="off"
            disabled={cancel.isPending}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <FormError
            message={cancel.isError ? errorMessage(cancel.error, t('common.error')) : null}
          />
        </div>
      </ConfirmDialog>
    </>
  )
}

interface BillListProps {
  orders: Order[]
  onOpen: (order: Order) => void
}

/** The amount of a bill; struck through once the bill no longer counts. */
function Amount({ order }: { order: Order }) {
  return (
    <span
      className={
        order.status === 'Cancelled' ? 'text-muted tabular-nums line-through' : 'tabular-nums'
      }
    >
      {formatCurrency(order.netAmount)}
    </span>
  )
}

function BillTable({ orders, onOpen }: BillListProps) {
  const { t } = useTranslation()
  const columns: Column<Order>[] = [
    {
      key: 'time',
      header: t('orders.time'),
      cell: (order) => <span className="whitespace-nowrap">{formatDateTime(order.createdAt)}</span>,
    },
    {
      key: 'number',
      header: t('pos.orderNumber'),
      cell: (order) => <span className="font-medium">{order.orderNumber}</span>,
    },
    {
      key: 'customer',
      header: t('orders.customer'),
      cell: (order) => order.customerName || <span className="text-muted">{t('pos.walkIn')}</span>,
    },
    {
      key: 'payment',
      header: t('orders.payment'),
      cell: (order) => t(`payment.${order.paymentMethod}`),
    },
    {
      key: 'total',
      header: t('pos.total'),
      align: 'right',
      cell: (order) => <Amount order={order} />,
    },
    {
      key: 'status',
      header: t('orders.status'),
      cell: (order) => <OrderStatusBadge status={order.status} />,
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'right',
      cell: (order) => (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('orders.viewNamed', { number: order.orderNumber })}
          title={t('orders.view')}
          onClick={() => onOpen(order)}
        >
          <Eye className="size-4" />
        </Button>
      ),
    },
  ]
  return (
    <DataTable
      caption={t('nav.orders')}
      columns={columns}
      rows={orders}
      rowKey={(order) => order.id}
      onRowOpen={onOpen}
    />
  )
}

/** On a phone: a card for each bill, under the day it was made. */
function BillsByDay({ orders, onOpen }: BillListProps) {
  const { t } = useTranslation()
  const days = new Map<string, Order[]>()
  for (const order of orders) {
    const day = toIsoDate(new Date(order.createdAt))
    days.set(day, [...(days.get(day) ?? []), order])
  }
  const today = daysAgo(0)

  const columns: Column<Order>[] = [
    {
      key: 'number',
      header: t('pos.orderNumber'),
      cell: (order) => (
        <button
          type="button"
          aria-label={t('orders.viewNamed', { number: order.orderNumber })}
          onClick={() => onOpen(order)}
          className="-my-2 min-h-11 max-w-full py-2 text-left break-all"
        >
          {order.orderNumber}
        </button>
      ),
    },
    {
      key: 'total',
      header: t('pos.total'),
      card: 'amount',
      cell: (order) => <Amount order={order} />,
    },
    {
      key: 'time',
      header: t('orders.time'),
      card: 'subtitle',
      cell: (order) =>
        [formatTime(order.createdAt), t(`payment.${order.paymentMethod}`), order.customerName]
          .filter(Boolean)
          .join(' · '),
    },
    {
      key: 'status',
      header: t('orders.status'),
      card: 'badge',
      cell: (order) => <OrderStatusBadge status={order.status} />,
    },
  ]

  return [...days].map(([day, bills]) => {
    const name = day === today ? t('filters.today') : formatIsoDay(day)
    return (
      <section key={day} aria-label={name}>
        {/* No total of the day: the list may go on, on the next page. */}
        <h2 className="border-b border-border pt-3 pb-1 text-sm font-semibold text-muted">
          {name}
        </h2>
        <DataTable
          caption={`${t('nav.orders')} ${name}`}
          columns={columns}
          rows={bills}
          rowKey={(order) => order.id}
          cards
          onRowOpen={onOpen}
        />
      </section>
    )
  })
}
