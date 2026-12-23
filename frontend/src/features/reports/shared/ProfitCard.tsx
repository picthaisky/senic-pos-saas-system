import { TrendingUp, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { KpiCard } from '@/components/ui'
import { formatCurrency, formatNumber } from '@/lib/format'
import type { SalesReport } from '../api'

interface ProfitCardProps {
  totals: SalesReport['totals']
  action?: ReactNode
}

/**
 * Gross profit, never without a word about the sales it leaves out: a figure over half of the
 * goods looks like the profit of the whole shop.
 */
export function ProfitCard({ totals, action }: ProfitCardProps) {
  const { t } = useTranslation()
  const incomplete = totals.salesWithoutCost > 0
  // Nothing sold had a cost: "0.00" would say that the shop earned nothing.
  const unknown = incomplete && totals.cost === 0

  return (
    <KpiCard
      icon={TrendingUp}
      label={t('reports.grossProfit')}
      value={unknown ? '–' : formatCurrency(totals.grossProfit)}
      note={
        unknown ? (
          t('reports.noProfit')
        ) : (
          <>
            {totals.orderCount > 0 &&
              t('reports.margin', { percent: formatNumber(totals.grossMarginPercent) })}
            {incomplete && (
              <span className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-warning-soft px-2 py-1 text-xs font-medium text-warning">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                {t('reports.incomplete', { amount: formatCurrency(totals.salesWithoutCost) })}
              </span>
            )}
          </>
        )
      }
      action={action}
    />
  )
}
