import { ChevronUp, ShoppingCart } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatCurrency } from '@/lib/format'
import { useTillStore } from '../till-store'
import { useTillUi } from '../till-ui'
import { useBill } from '../useBill'
import { PayButton } from './CartPanel'
import { LastBill } from './LastBill'

/**
 * The cart on a phone: what is in it, what it comes to, and the button to pay. Always in view,
 * so a tap on a product is seen to have done something. With an empty cart it offers the last
 * bill to print again, or is not there at all.
 */
export function CartBar() {
  const { t } = useTranslation()
  const bill = useBill()
  const lastBill = useTillStore((state) => state.lastBill)
  const count = bill.totals.itemCount
  const openCart = () => useTillUi.setState({ cartOpen: true })

  if (count === 0) {
    return lastBill ? (
      <div className="shrink-0 border-t border-border bg-surface px-3 py-2">
        <LastBill short />
      </div>
    ) : null
  }

  const total = formatCurrency(bill.amountDue)
  return (
    <div className="flex min-h-16 shrink-0 items-center gap-2 border-t border-border bg-surface py-1 pr-3 pl-2 shadow-dropdown">
      <button
        type="button"
        aria-label={t('pos.bill.open', { count, total })}
        aria-haspopup="dialog"
        onClick={openCart}
        className="flex h-14 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-2 text-left active:bg-surface-hover"
      >
        <ShoppingCart className="size-6 shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs text-muted">
            {t('pos.bill.cartPieces', { count })}
          </span>
          <span className="block truncate text-lg font-bold tabular-nums">{total}</span>
        </span>
        <ChevronUp className="size-5 shrink-0 text-muted" aria-hidden="true" />
      </button>
      {bill.blocked === 'discount' || bill.settings === 'missing' ? (
        // Something about the bill has to be read first, and it is said in the cart.
        <PayButton bill={{ ...bill, blocked: null, openPayment: openCart }} />
      ) : (
        <PayButton bill={bill} />
      )}
    </div>
  )
}
