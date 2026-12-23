import { useTranslation } from 'react-i18next'
import { PrintReceiptButton, ReceiptPdfButton } from '@/features/receipt/print'
import { cn } from '@/lib/cn'
import { useTillStore } from '../till-store'

/**
 * The bill before this one, to print again. A cashier cannot open the sales history, and a
 * customer sometimes asks for the paper when the result is already closed.
 */
export function LastBill({ className, short }: { className?: string; short?: boolean }) {
  const { t } = useTranslation()
  const order = useTillStore((state) => state.lastBill)
  if (!order) return null
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-2 text-sm',
        short ? 'justify-between' : 'justify-center',
        className,
      )}
    >
      <p className={cn('text-muted tabular-nums', !short && 'w-full')}>
        {t('pos.bill.last', { number: order.orderNumber })}
      </p>
      <PrintReceiptButton order={order} />
      {!short && <ReceiptPdfButton order={order} />}
    </div>
  )
}
