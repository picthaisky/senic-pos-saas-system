import { Minus, Plus, Tag, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui'
import { lineSubtotal } from '@/features/shop/pricing'
import { cn } from '@/lib/cn'
import { formatCurrency, formatNumber } from '@/lib/format'
import { type CartLine, useCartStore } from '../cart-store'
import { amountText, leaveOnWheel } from './number-field'

interface CartLineItemProps {
  line: CartLine
  /** The most baht the line can be reduced by, when its discount is above that. */
  discountMax?: number
  /** It was just added or changed: it comes into view and is tinted for a moment. */
  isNew: boolean
  onRemove: () => void
}

export function CartLineItem({ line, discountMax, isNew, onRemove }: CartLineItemProps) {
  const { t } = useTranslation()
  const setQuantity = useCartStore((state) => state.setQuantity)
  const setLineDiscount = useCartStore((state) => state.setLineDiscount)
  const [editing, setEditing] = useState(false)
  const row = useRef<HTMLLIElement>(null)
  const { inventoryItemId: id, name, quantity } = line
  // A wrong discount keeps its field open: the button to pay is off until it is corrected.
  const fieldOpen = editing || discountMax !== undefined

  useEffect(() => {
    if (isNew) row.current?.scrollIntoView?.({ block: 'nearest' })
  }, [isNew, quantity])

  return (
    <li
      ref={row}
      className={cn(
        'px-4 py-2.5 transition-colors duration-(--sa-motion-slow) lg:px-5',
        isNew && 'bg-primary-soft',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="line-clamp-2 text-sm font-medium wrap-anywhere">{name}</p>
          <p className="text-xs text-muted tabular-nums">
            {t('pos.each', { price: formatCurrency(line.unitPrice) })}
          </p>
        </div>
        <p className="shrink-0 font-semibold tabular-nums">{formatCurrency(lineSubtotal(line))}</p>
      </div>

      <div className="mt-1 flex items-center gap-2">
        <div className="flex shrink-0 items-center rounded-lg border border-border-strong">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('pos.decreaseNamed', { name })}
            // At one piece the bin removes the line, not a tap too many on this one. It stays in
            // the tab order: a button that switches itself off drops the focus.
            aria-disabled={quantity <= 1 || undefined}
            className={quantity <= 1 ? 'opacity-50' : undefined}
            onClick={() => quantity > 1 && setQuantity(id, quantity - 1)}
          >
            <Minus className="size-4" aria-hidden="true" />
          </Button>
          <span className="min-w-8 text-center font-semibold tabular-nums">{quantity}</span>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('pos.increaseNamed', { name })}
            aria-disabled={quantity >= line.available || undefined}
            className={quantity >= line.available ? 'opacity-50' : undefined}
            onClick={() => setQuantity(id, quantity + 1)}
          >
            <Plus className="size-4" aria-hidden="true" />
          </Button>
        </div>

        {fieldOpen ? (
          <label className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted">
            <span aria-hidden="true" className="shrink-0">
              {t('pos.bill.lineDiscountShort')}
            </span>
            <input
              id={`discount-${id}`}
              aria-label={t('pos.lineDiscountNamed', { name })}
              type="number"
              inputMode="decimal"
              min={0}
              max={line.unitPrice * quantity}
              step="0.01"
              placeholder="0"
              // Someone has just pressed "Discount" to type one.
              autoFocus={editing}
              value={amountText(line.discount)}
              aria-invalid={discountMax !== undefined || undefined}
              aria-describedby={discountMax === undefined ? undefined : `discount-${id}-message`}
              onWheel={leaveOnWheel}
              onChange={(event) => setLineDiscount(id, event.target.valueAsNumber)}
              onBlur={() => setEditing(false)}
              className={cn(
                'h-11 w-full min-w-0 rounded-lg border bg-surface px-2 text-right text-base text-fg tabular-nums',
                discountMax === undefined ? 'border-border-strong' : 'border-danger',
              )}
            />
          </label>
        ) : (
          <button
            type="button"
            aria-label={
              line.discount > 0
                ? t('pos.bill.editLineDiscount', { name, amount: formatCurrency(line.discount) })
                : t('pos.bill.addLineDiscount', { name })
            }
            onClick={() => setEditing(true)}
            className={cn(
              'flex h-11 min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium',
              line.discount > 0
                ? 'bg-primary-soft text-primary-strong'
                : 'text-muted hover:bg-surface-hover hover:text-fg',
            )}
          >
            <Tag className="size-4 shrink-0" aria-hidden="true" />
            <span className="truncate tabular-nums">
              {line.discount > 0
                ? t('receipt.lineDiscount', { amount: formatCurrency(line.discount) })
                : t('pos.discount')}
            </span>
          </button>
        )}

        <Button
          variant="ghost"
          size="icon"
          className="ml-auto"
          data-remove-line
          aria-label={t('pos.removeNamed', { name })}
          onClick={onRemove}
        >
          <Trash2 className="size-5 text-muted" aria-hidden="true" />
        </Button>
      </div>

      {quantity > line.available && (
        <p className="mt-1 text-sm text-danger">
          {t('pos.bill.overStock', { count: formatNumber(line.available) })}
        </p>
      )}
      {discountMax !== undefined && (
        <p
          id={`discount-${id}-message`}
          role="alert"
          className="mt-1 text-right text-sm text-danger"
        >
          {t('pos.discountTooLarge', { max: formatCurrency(discountMax) })}
        </p>
      )}
    </li>
  )
}
