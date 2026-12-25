import { Ban, Package, TriangleAlert } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { type InventoryItem, isLowStock, smallPicture } from '@/features/inventory/types'
import { cn } from '@/lib/cn'
import { formatCurrency, formatNumber } from '@/lib/format'

interface ProductCardProps {
  item: InventoryItem
  /** Pieces of it on the open bill. */
  inCart: number
  /** Whether the shop uses pictures at all; without any, the cards are lower. */
  withPicture: boolean
  onAdd: (item: InventoryItem, byMouse: boolean) => void
}

/**
 * One item of the grid; the whole card is the button. A sold-out item can still be tapped: the
 * till then asks the server once more and says why it is not added, which a disabled button
 * cannot do. Its cost is not here to show: the till's copy of the items has none.
 *
 * Memoised: a tap changes one card, not the sixty on screen.
 */
export const ProductCard = memo(function ProductCard({
  item,
  inCart,
  withPicture,
  onAdd,
}: ProductCardProps) {
  const { t } = useTranslation()
  const soldOut = item.quantity <= 0
  const low = !soldOut && isLowStock(item)

  return (
    <button
      type="button"
      aria-disabled={soldOut || undefined}
      // A key press on a button is a click without a pointer (detail 0).
      onClick={(event) => onAdd(item, event.detail > 0)}
      className={cn(
        'relative flex size-full min-h-24 cursor-pointer touch-manipulation flex-col overflow-hidden rounded-xl border bg-surface p-2 text-left transition-colors hover:bg-surface-hover active:bg-primary-soft',
        inCart > 0 ? 'border-primary ring-1 ring-primary' : 'border-border',
      )}
    >
      {withPicture && (
        <span
          className={cn(
            'mb-2 flex h-24 w-full shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-muted text-muted',
            soldOut && 'opacity-50',
          )}
        >
          {item.imageUrl ? (
            <img
              src={smallPicture(item.imageUrl)}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-cover"
              style={soldOut ? { filter: 'grayscale(1)' } : undefined}
            />
          ) : (
            <Package className="size-9" aria-hidden="true" />
          )}
        </span>
      )}
      <span
        title={item.name}
        className={cn(
          'line-clamp-2 px-1 text-sm font-medium wrap-anywhere',
          inCart > 0 && !withPicture && 'pr-9',
          soldOut && 'text-muted',
        )}
      >
        {item.name}
      </span>
      <span className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-1 pt-1">
        <span className={cn('font-bold tabular-nums', soldOut && 'text-muted')}>
          {formatCurrency(item.price)}
        </span>
        {(soldOut || low) && (
          <span
            className={cn(
              'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
              soldOut ? 'bg-neutral-soft text-neutral' : 'bg-warning-soft text-warning',
            )}
          >
            {soldOut ? (
              <Ban className="size-3 shrink-0" aria-hidden="true" />
            ) : (
              <TriangleAlert className="size-3 shrink-0" aria-hidden="true" />
            )}
            <span>
              {soldOut
                ? t('pos.outOfStock')
                : t('pos.grid.lowStock', { count: formatNumber(item.quantity) })}
            </span>
          </span>
        )}
      </span>
      {inCart > 0 && (
        <span className="absolute top-0 right-0 flex h-8 min-w-8 items-center justify-center rounded-bl-xl bg-primary px-2 text-sm font-bold text-primary-fg tabular-nums">
          <span aria-hidden="true">{formatNumber(inCart)}</span>
          <span className="sr-only">{t('pos.grid.inCart', { count: inCart })}</span>
        </span>
      )}
    </button>
  )
})
