import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface KpiCardProps {
  label: string
  /** The formatted figure, e.g. from formatCurrency. */
  value: string
  icon?: LucideIcon
  /** The one leading figure of a page: 40 px. */
  lead?: boolean
  /** Small text under the figure: a hint, a comparison, a Badge. */
  note?: ReactNode
  /** A link to the list behind the figure. */
  action?: ReactNode
  className?: string
}

/** One figure with its name. */
export function KpiCard({ label, value, icon: Icon, lead, note, action, className }: KpiCardProps) {
  // A long amount gets smaller letters: money is never cut off with an ellipsis.
  const long = value.length > 12
  const size = lead
    ? long
      ? 'text-2xl sm:text-lead'
      : 'text-[32px] sm:text-lead'
    : long
      ? 'text-lg sm:text-xl'
      : 'text-xl sm:text-kpi'
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-surface p-4 shadow-card sm:p-5',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        {/* Only the name and the figure in this box: the browser tests read the number out of
            it, and any other digit in here (a "+12%") would become part of it. */}
        <div className="min-w-0">
          <p className="text-sm text-muted">{label}</p>
          <p className={cn('font-semibold [overflow-wrap:anywhere] tabular-nums', size)}>{value}</p>
        </div>
        {Icon && (
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-tile bg-primary-soft text-primary max-sm:hidden"
          >
            <Icon className="size-5" />
          </span>
        )}
      </div>
      {note && <div className="text-sm text-muted">{note}</div>}
      {action && <div className="mt-auto text-sm">{action}</div>}
    </div>
  )
}
