import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { VatMode } from '@/features/shop/pricing'
import { cn } from '@/lib/cn'
import { formatCurrency, formatNumber } from '@/lib/format'

// The lines of amounts of a bill: the same words, in the same order, in the cart, on the result
// and on the receipt (whose texts these are). A line that does not apply is left out.

interface AmountRowProps {
  label: ReactNode
  value: ReactNode
  muted?: boolean
  strong?: boolean
}

export function AmountRow({ label, value, muted, strong }: AmountRowProps) {
  return (
    <div
      className={cn(
        'flex items-baseline justify-between gap-3',
        muted && 'text-xs text-muted',
        strong && 'text-lg font-semibold',
      )}
    >
      <dt className={cn('min-w-0', !strong && 'text-muted')}>{label}</dt>
      <dd className="shrink-0 tabular-nums">{value}</dd>
    </div>
  )
}

interface Discounts {
  pointsUsed: number
  pointsDiscount: number
  vatMode: VatMode
  vatRatePercent: number
  tax: number
}

/** Between the bill discount and the total: points, and VAT that is added to the prices. */
export function PointsAndAddedVat({ pointsUsed, pointsDiscount, ...vat }: Discounts) {
  const { t } = useTranslation()
  return (
    <>
      {pointsUsed > 0 && (
        <AmountRow
          label={t('receipt.pointsDiscount', { points: formatNumber(pointsUsed) })}
          value={`-${formatCurrency(pointsDiscount)}`}
        />
      )}
      {vat.vatMode === 'Exclusive' && (
        <AmountRow
          label={t('receipt.vatAdded', { rate: vat.vatRatePercent })}
          value={formatCurrency(vat.tax)}
        />
      )}
    </>
  )
}

/** Under the total: VAT that is inside the prices. Never above it, where it would look added. */
export function IncludedVat(vat: Pick<Discounts, 'vatMode' | 'vatRatePercent' | 'tax'>) {
  const { t } = useTranslation()
  if (vat.vatMode !== 'Inclusive') return null
  return (
    <AmountRow
      muted
      label={t('receipt.vatIncluded', { rate: vat.vatRatePercent })}
      value={formatCurrency(vat.tax)}
    />
  )
}
