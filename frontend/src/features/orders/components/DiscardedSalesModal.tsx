import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, EmptyState, Modal, Pagination } from '@/components/ui'
import { refusalName } from '@/features/pos/offline/refusal-name'
import { cannotLoad } from '@/features/reports/shared/load'
import { LoadProblem } from '@/features/reports/shared/LoadProblem'
import { Skeleton } from '@/features/reports/shared/Skeleton'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { type DiscardedSale, useDiscardedSales } from '../api'

/** Offline bills the server refused and a manager threw away: money that was taken, but no sale. */
export function DiscardedSalesModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(25)
  const sales = useDiscardedSales({ page: page + 1, pageSize })

  return (
    <Modal
      open
      onClose={onClose}
      title={t('offline.discardedList.title')}
      size="lg"
      phone="full"
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <p className="mb-3 text-sm text-muted">{t('offline.discardedList.note')}</p>
      {sales.data ? (
        sales.data.total === 0 ? (
          <EmptyState title={t('offline.discardedList.empty')} />
        ) : (
          <>
            <ul className="divide-y divide-border">
              {sales.data.items.map((sale) => (
                <Discarded key={sale.clientOrderId} sale={sale} />
              ))}
            </ul>
            <Pagination
              page={page}
              pageSize={pageSize}
              total={sales.data.total}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size)
                setPage(0)
              }}
            />
          </>
        )
      ) : cannotLoad(sales) ? (
        <LoadProblem query={sales} />
      ) : (
        <Skeleton className="min-h-40" />
      )}
    </Modal>
  )
}

function Discarded({ sale }: { sale: DiscardedSale }) {
  const { t } = useTranslation()
  const soldAt = formatDateTime(sale.soldAt)
  return (
    <li className="flex flex-col gap-1 py-3 text-sm [overflow-wrap:anywhere]">
      <div className="flex items-start justify-between gap-3">
        <p className="text-muted">
          {sale.soldByName
            ? t('offline.discardedList.soldBy', { time: soldAt, name: sale.soldByName })
            : t('offline.discardedList.soldAt', { time: soldAt })}
        </p>
        <p className="shrink-0 text-base font-semibold tabular-nums">
          {formatCurrency(sale.total)}
        </p>
      </div>
      <p>
        {sale.items.map((line) => `${line.name} × ${line.quantity}`).join(', ')} ·{' '}
        {t(`payment.${sale.paymentMethod}`)}
      </p>
      {sale.refusalCode && (
        <p>
          <span className="text-muted">{t('offline.discardedList.refusal')}</span>{' '}
          {refusalName(sale.refusalCode)}
        </p>
      )}
      <p>
        <span className="text-muted">{t('offline.discardedList.reason')}</span> {sale.reason}
      </p>
      <p className="text-muted">
        {t('offline.discardedList.discardedBy', {
          time: formatDateTime(sale.discardedAt),
          name: sale.discardedByName ?? t('common.unknownUser'),
        })}
      </p>
    </li>
  )
}
