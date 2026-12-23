import { useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/cn'
import { formatCurrency } from '@/lib/format'
import { amountInput, quickAmounts, receivedOf } from '../cash'

interface CashReceivedProps {
  due: number
  /** The field as typed; empty = the exact amount, and never in the way of recording the sale. */
  text: string
  onChange: (text: string) => void
  change: number | null
  disabled: boolean
}

/** Works out the change. A help on the screen: nothing of it belongs to the bill. */
export function CashReceived({ due, text, onChange, change, disabled }: CashReceivedProps) {
  const { t } = useTranslation()
  const id = useId()
  const received = receivedOf(text)
  const isShort = change !== null && change < 0

  // On a phone the change can come up below the edge of the list, under the buttons.
  const result = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (change !== null) result.current?.scrollIntoView?.({ block: 'nearest' })
  }, [change])

  const quick = (label: string, amount: number) => (
    <button
      key={label}
      type="button"
      aria-pressed={received === amount}
      disabled={disabled}
      onClick={() => onChange(String(amount))}
      className={cn(
        'h-11 cursor-pointer rounded-lg border px-1 text-sm font-medium tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        received === amount
          ? 'border-primary bg-primary-soft text-primary-strong'
          : 'border-border-strong bg-surface hover:bg-surface-hover',
      )}
    >
      {label}
    </button>
  )
  const baht = (amount: number) => formatCurrency(amount).replace(/\.00$/, '')

  return (
    <div className="flex flex-col gap-3 rounded-tile border border-border bg-surface-muted p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          {t('pos.pay.received')}
        </label>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          disabled={disabled}
          value={text}
          aria-invalid={isShort || undefined}
          aria-describedby={`${id}-result`}
          onChange={(event) => {
            const amount = amountInput(event.target.value)
            if (amount !== null) onChange(amount)
          }}
          className={cn(
            'h-13 w-full rounded-lg border bg-surface px-3 text-right text-xl font-semibold tabular-nums disabled:opacity-50 sm:w-52',
            isShort ? 'border-danger' : 'border-border-strong',
          )}
        />
      </div>
      <div
        role="group"
        aria-label={t('pos.pay.quick')}
        className="grid grid-cols-[repeat(auto-fit,minmax(4.5rem,1fr))] gap-2"
      >
        {quick(t('pos.pay.exact'), due)}
        {quickAmounts(due).map((amount) => quick(baht(amount), amount))}
      </div>
      <div ref={result} id={`${id}-result`} role="status" className="border-t border-border pt-2">
        {isShort ? (
          <p className="py-1 text-sm text-danger">
            {t('pos.pay.short', { amount: formatCurrency(-change) })}
          </p>
        ) : (
          change !== null && (
            <p className="flex items-center justify-between gap-3">
              <span className="font-medium">{t('pos.pay.change')}</span>{' '}
              <strong className="text-[1.75rem] text-primary-strong tabular-nums">
                {formatCurrency(change)}
              </strong>
            </p>
          )
        )}
        <p className="text-xs text-muted">{t('pos.pay.screenOnly')}</p>
      </div>
    </div>
  )
}
