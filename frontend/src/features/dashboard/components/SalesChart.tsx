import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PHONE_QUERY, useMediaQuery } from '@/components/ui'
import { daysAgo } from '@/features/reports/shared/period'
import { cn } from '@/lib/cn'
import { formatCompactCurrency, formatCurrency, formatDay, formatNumber } from '@/lib/format'
import type { DailySales } from '../api'
import { axisSteps } from './axis'

// Plain boxes, no chart library: it is one series of bars, and a library for it was a third of
// all the JavaScript a till had to download. One series, so a single hue and no legend: the card
// title names it. The colours come from the theme tokens, for light and dark.

interface SalesChartProps {
  data: DailySales[]
  /** False where the page shows the same figures in a table of its own. */
  withTable?: boolean
}

/** The best day and today carry their amount, unless there are many bars or the two would touch. */
function labelled(data: DailySales[], today: string): Set<number> {
  if (data.length > 7) return new Set()
  const best = data.reduce((top, day, index) => (day.total > data[top].total ? index : top), 0)
  const current = data.findIndex((day) => day.date === today)
  const shown = new Set<number>()
  if (data[best]?.total > 0) shown.add(best)
  if (current >= 0 && data[current].total > 0 && Math.abs(current - best) > 1) shown.add(current)
  return shown
}

export function SalesChart({ data, withTable = true }: SalesChartProps) {
  const { t } = useTranslation()
  const phone = useMediaQuery(PHONE_QUERY)
  const today = daysAgo(0)
  // With many days, label only some of them so they do not collide.
  const ticks = phone ? 6 : 10
  const everyNth = data.length > ticks + 4 ? Math.ceil(data.length / ticks) : 1
  const steps = axisSteps(Math.max(0, ...data.map((day) => day.total)))
  const top = steps[steps.length - 1]
  /** The day under the pointer, or the one that was tapped. */
  const [pointed, setPointed] = useState<number | null>(null)
  const withAmount = labelled(data, today)
  // A phone has no room for seven times "16 Dec".
  const tickOf = (date: string) =>
    date === today && data.length <= 7
      ? t('filters.today')
      : phone && data.length <= 7
        ? String(Number(date.slice(8)))
        : formatDay(date)

  return (
    <>
      <div
        aria-hidden="true"
        className="flex h-55 gap-2 pt-5 text-xs text-muted tabular-nums md:h-72"
        onPointerLeave={() => setPointed(null)}
      >
        <div className="relative mb-6 w-11 shrink-0 md:w-14">
          {steps.map((step) => (
            <span
              key={step}
              className="absolute right-0 translate-y-1/2"
              style={{ bottom: `${(step / top) * 100}%` }}
            >
              {formatCompactCurrency(step)}
            </span>
          ))}
        </div>
        <div className="relative mb-6 flex min-w-0 flex-1">
          {steps.map((step) => (
            <span
              key={step}
              className="absolute inset-x-0 border-t border-border"
              style={{ bottom: `${(step / top) * 100}%` }}
            />
          ))}
          {data.map((day, index) => (
            <div
              key={day.date}
              onPointerEnter={() => setPointed(index)}
              onPointerDown={() => setPointed(index)}
              className={cn(
                'relative flex min-w-0 flex-1 items-end justify-center',
                pointed === index && 'bg-neutral-soft',
              )}
            >
              <span
                className="relative w-4/5 max-w-10 rounded-t bg-(--sa-viz-1)"
                style={{ height: `${(day.total / top) * 100}%` }}
              >
                {withAmount.has(index) && (
                  <span className="absolute bottom-full left-1/2 -translate-x-1/2 pb-0.5 font-semibold whitespace-nowrap text-fg">
                    {formatNumber(day.total)}
                  </span>
                )}
              </span>
              {index % everyNth === 0 && (
                <span className="absolute top-full left-1/2 -translate-x-1/2 pt-1.5 whitespace-nowrap">
                  {tickOf(day.date)}
                </span>
              )}
              {pointed === index && (
                <div
                  className={cn(
                    'pointer-events-none absolute top-2 z-10 rounded-lg border border-border bg-surface px-3 py-2 text-sm whitespace-nowrap shadow-dropdown',
                    // Beside the bar, on the side that has room.
                    index < data.length / 2 ? 'left-full' : 'right-full',
                  )}
                >
                  <p>{formatDay(day.date)}</p>
                  <p className="font-semibold text-fg">{formatCurrency(day.total)}</p>
                  <p>{t('dashboard.ordersCount', { count: day.orderCount })}</p>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Same data as a table for screen readers; the chart above is hidden from them. */}
      {withTable && (
        <table className="sr-only">
          <caption>{t('dashboard.salesByDay')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('dashboard.date')}</th>
              <th scope="col">{t('dashboard.totalSales')}</th>
              <th scope="col">{t('dashboard.orders')}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((day) => (
              <tr key={day.date}>
                <th scope="row">{formatDay(day.date)}</th>
                <td>{formatCurrency(day.total)}</td>
                <td>{formatNumber(day.orderCount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}
