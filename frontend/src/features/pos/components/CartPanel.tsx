import { CircleUserRound, CreditCard, Pencil, RefreshCw, Tag, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Chip, ConfirmDialog, Input, Select } from '@/components/ui'
import { pointsDiscountOf } from '@/features/shop/pricing'
import { cn } from '@/lib/cn'
import { formatCurrency, formatNumber } from '@/lib/format'
import { useNetworkStore } from '@/stores/network'
import { type CartLine, useCartStore } from '../cart-store'
import { focusSearch, hasMouse, useTillUi } from '../till-ui'
import { useBill } from '../useBill'
import { AmountRow, IncludedVat, PointsAndAddedVat } from './amounts'
import { CartLineItem } from './CartLineItem'
import { LastBill } from './LastBill'
import { amountText, leaveOnWheel } from './number-field'

type BillState = ReturnType<typeof useBill>

/** How long a line that was just added or changed is tinted. */
const TINT_MS = 600

/** The line that changed last, for a moment. */
function useNewLine(lines: CartLine[]): string | null {
  const [newId, setNewId] = useState<string | null>(null)
  const before = useRef(lines)

  useEffect(() => {
    const old = new Map(before.current.map((line) => [line.inventoryItemId, line.quantity]))
    before.current = lines
    const changed = lines.find((line) => line.quantity > (old.get(line.inventoryItemId) ?? 0))
    if (changed) setNewId(changed.inventoryItemId)
  }, [lines])

  useEffect(() => {
    if (!newId) return
    const timer = setTimeout(() => setNewId(null), TINT_MS)
    return () => clearTimeout(timer)
  }, [newId, lines])

  return newId
}

/**
 * The open bill. Only its lines scroll; the total and the button to pay are always in view. On a
 * low window (a phone on its side) customer and discount scroll together with the lines.
 */
export function CartPanel({ onClose }: { onClose?: () => void }) {
  const { t } = useTranslation()
  const bill = useBill()
  const lines = useCartStore((state) => state.lines)
  const locked = useCartStore((state) => state.locked)
  const removeItem = useCartStore((state) => state.removeItem)
  const clear = useCartStore((state) => state.clear)
  const [confirmingClear, setConfirmingClear] = useState(false)
  const newLine = useNewLine(lines)
  const list = useRef<HTMLUListElement>(null)
  const isEmpty = lines.length === 0

  /** The next bin gets the focus, which would otherwise be lost with the line. */
  function remove(line: CartLine, index: number) {
    removeItem(line.inventoryItemId)
    if (useCartStore.getState().lines.length === 0) {
      if (hasMouse()) focusSearch()
      return
    }
    requestAnimationFrame(() => {
      const bins = list.current?.querySelectorAll<HTMLElement>('[data-remove-line]')
      bins?.[Math.min(index, bins.length - 1)]?.focus()
    })
  }

  return (
    <section aria-label={t('pos.cart')} className="flex min-h-0 flex-1 flex-col bg-surface text-fg">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border pr-1 pl-4 lg:pl-5 [@media(height<34rem)]:h-12">
        <h2 className="text-lg font-semibold">{t('pos.cart')}</h2>
        {!isEmpty && (
          <span className="rounded-full bg-neutral-soft px-2.5 py-0.5 text-sm font-medium text-neutral tabular-nums">
            {t('pos.bill.pieces', { count: bill.totals.itemCount })}
          </span>
        )}
        <Button
          variant="ghost"
          className="ml-auto px-3 text-sm"
          disabled={isEmpty || locked}
          onClick={() => setConfirmingClear(true)}
        >
          <Trash2 className="size-4" aria-hidden="true" />
          {t('pos.clearCart')}
        </Button>
        {onClose && (
          <Button variant="ghost" size="icon" aria-label={t('common.close')} onClick={onClose}>
            <X className="size-5" aria-hidden="true" />
          </Button>
        )}
      </header>

      {isEmpty ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 overflow-y-auto p-5 text-center">
          <p className="font-medium">{t('pos.emptyCart')}</p>
          <p className="text-sm text-muted">{t('pos.bill.emptyHint')}</p>
          <LastBill className="mt-4" />
        </div>
      ) : (
        // Relative, both: hidden texts and radio buttons in a line are placed against the part
        // that scrolls, not against the page.
        <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto" inert={locked}>
          <ul
            ref={list}
            className="relative min-h-32 flex-1 divide-y divide-border overflow-y-auto [@media(height<34rem)]:flex-none [@media(height<34rem)]:overflow-visible"
          >
            {lines.map((line, index) => (
              <CartLineItem
                key={line.inventoryItemId}
                line={line}
                discountMax={bill.problems.lineDiscounts[line.inventoryItemId]}
                isNew={line.inventoryItemId === newLine}
                onRemove={() => remove(line, index)}
              />
            ))}
          </ul>
          <div className="flex shrink-0 flex-col gap-2 border-t border-border px-4 pt-2 pb-1 text-sm lg:px-5">
            <CustomerRow bill={bill} />
            <Points bill={bill} />
            <dl className="flex flex-col gap-1.5 border-t border-border pt-2">
              <AmountRow
                label={t('receipt.itemsTotal')}
                value={formatCurrency(bill.totals.itemsTotal)}
              />
              <BillDiscountRow bill={bill} />
              <PointsAndAddedVat
                pointsUsed={bill.points.used}
                pointsDiscount={bill.totals.pointsDiscount}
                vatMode={bill.shop.vatMode}
                vatRatePercent={bill.shop.vatRatePercent}
                tax={bill.totals.tax}
              />
            </dl>
          </div>
        </div>
      )}

      {!isEmpty && <TotalAndPay bill={bill} />}

      <ConfirmDialog
        open={confirmingClear}
        title={t('pos.clearCart')}
        confirmLabel={t('pos.clearCart')}
        danger
        onConfirm={() => {
          clear()
          setConfirmingClear(false)
          onClose?.()
        }}
        onCancel={() => setConfirmingClear(false)}
      >
        {t('pos.clearConfirm')}
      </ConfirmDialog>
    </section>
  )
}

function CustomerRow({ bill }: { bill: BillState }) {
  const { t } = useTranslation()
  const customerId = useCartStore((state) => state.customerId)
  const customerName = useCartStore((state) => state.customerName)
  const balance = bill.customer?.loyaltyPoints ?? 0

  return (
    <div className="flex items-center gap-2">
      <CircleUserRound className="size-6 shrink-0 text-muted" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted">
          {customerId && balance > 0
            ? t('pos.bill.customerPoints', { points: formatNumber(balance) })
            : t('pos.customer')}
        </p>
        <p className="truncate font-medium">
          {customerId ? (bill.customer?.fullName ?? customerName) : t('pos.walkIn')}
        </p>
      </div>
      <Button
        variant="secondary"
        className="px-3 text-sm"
        aria-label={customerId ? t('pos.bill.changeCustomerNamed') : t('pos.bill.chooseCustomer')}
        aria-keyshortcuts="F8"
        title="F8"
        onClick={() => useTillUi.setState({ choosingCustomer: true })}
      >
        {customerId ? t('pos.bill.changeCustomer') : t('pos.bill.chooseCustomer')}
      </Button>
    </div>
  )
}

/** Points as a discount: a button until it is pressed, and only for a customer who has some. */
function Points({ bill: { points, shop } }: { bill: BillState }) {
  const { t } = useTranslation()
  const online = useNetworkStore((state) => state.online)
  const customerId = useCartStore((state) => state.customerId)
  const chosen = useCartStore((state) => state.pointsToRedeem)
  const setPoints = useCartStore((state) => state.setPointsToRedeem)
  /** The customer whose points are being entered: another one starts closed again. */
  const [enteringFor, setEnteringFor] = useState<string | null>(null)
  const [wasCut, setWasCut] = useState(false)

  if (!points.canUse) return null
  if (enteringFor !== customerId && chosen === 0) {
    return (
      <Button
        variant="ghost"
        className="-mx-2 self-start px-2 text-sm"
        onClick={() => {
          setEnteringFor(customerId)
          setWasCut(false)
        }}
      >
        <Tag className="size-4" aria-hidden="true" />
        {t('pos.bill.usePoints')}
      </Button>
    )
  }

  const max = formatNumber(points.max)
  // Also when the bill became smaller after the points were entered.
  const isCut = online && (wasCut || chosen > points.used)
  return (
    <div className="flex flex-col gap-2">
      <Input
        label={t('pos.usePoints')}
        type="number"
        inputMode="numeric"
        min={0}
        max={points.max}
        step={1}
        placeholder="0"
        disabled={points.max === 0}
        onWheel={leaveOnWheel}
        hint={
          !online
            ? t('pos.usePointsOffline')
            : isCut
              ? t('pos.bill.pointsCut', { max })
              : t('pos.usePointsHint', {
                  balance: formatNumber(points.balance),
                  max,
                  value: formatCurrency(shop.pointValueBaht),
                })
        }
        value={amountText(points.used)}
        onChange={(event) => {
          const typed = event.target.valueAsNumber
          setWasCut(typed > points.max)
          setPoints(Math.min(typed, points.max))
        }}
      />
      {online && points.max > 0 && points.used < points.max && (
        <Button
          variant="secondary"
          className="px-3 text-sm"
          onClick={() => {
            setWasCut(false)
            setPoints(points.max)
          }}
        >
          {t('pos.bill.useMaxPoints', {
            points: max,
            amount: formatCurrency(pointsDiscountOf(points.max, shop.pointValueBaht)),
          })}
        </Button>
      )}
    </div>
  )
}

const QUICK_PERCENT = [5, 10]

function BillDiscountRow({ bill }: { bill: BillState }) {
  const { t } = useTranslation()
  const { kind, value } = useCartStore((state) => state.billDiscount)
  const setDiscount = useCartStore((state) => state.setBillDiscount)
  const [editing, setEditing] = useState(false)
  const field = useRef<HTMLDivElement>(null)
  const problem = bill.problems.billDiscount
  const limit = bill.discountLimit
  const open = editing || problem !== null
  const shown = kind === 'percent' ? `${value}%` : formatCurrency(value)

  useEffect(() => {
    if (editing) field.current?.querySelector('input')?.focus()
  }, [editing])

  return (
    <>
      {value > 0 ? (
        <AmountRow
          label={
            <span className="flex items-center gap-2">
              {t('receipt.billDiscount')}
              {!open && (
                <button
                  type="button"
                  aria-label={t('pos.bill.editBillDiscount', { value: shown })}
                  onClick={() => setEditing(true)}
                  className="-my-2 inline-flex h-11 cursor-pointer items-center"
                >
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-1 text-xs font-medium text-primary-strong">
                    {shown}
                    <Pencil className="size-3" aria-hidden="true" />
                  </span>
                </button>
              )}
            </span>
          }
          value={`-${formatCurrency(bill.totals.billDiscount)}`}
        />
      ) : (
        !open && (
          <div>
            <dt className="sr-only">{t('receipt.billDiscount')}</dt>
            <dd>
              <Button
                variant="ghost"
                className="-mx-2 px-2 text-sm"
                onClick={() => setEditing(true)}
              >
                <Tag className="size-4" aria-hidden="true" />
                {t('pos.bill.addBillDiscount')}
              </Button>
            </dd>
          </div>
        )
      )}
      {open && (
        <div ref={field} className="flex flex-col gap-2 pb-1">
          <dt className="sr-only">{t('pos.bill.addBillDiscount')}</dt>
          <dd className="grid grid-cols-[1fr_5rem] items-start gap-2">
            <Input
              label={t('pos.billDiscount')}
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              placeholder="0"
              error={
                problem
                  ? t('pos.discountTooLarge', {
                      max:
                        problem.kind === 'percent'
                          ? `${problem.max}%`
                          : formatCurrency(problem.max),
                    })
                  : undefined
              }
              hint={
                limit
                  ? t('pos.bill.discountLimit', {
                      max: formatCurrency(limit.max),
                      percent: formatNumber(limit.percent),
                    })
                  : undefined
              }
              onWheel={leaveOnWheel}
              value={amountText(value)}
              onChange={(event) => setDiscount({ kind, value: event.target.valueAsNumber })}
            />
            <Select
              label={t('pos.billDiscountKind')}
              labelHidden
              className="mt-6.5"
              value={kind}
              onChange={(event) =>
                setDiscount({ value, kind: event.target.value as 'amount' | 'percent' })
              }
            >
              <option value="amount">฿</option>
              <option value="percent">%</option>
            </Select>
          </dd>
          <dd className="flex flex-wrap gap-2">
            {QUICK_PERCENT.map((percent) => (
              <Chip
                key={percent}
                pressed={kind === 'percent' && value === percent}
                onClick={() => setDiscount({ kind: 'percent', value: percent })}
              >
                {percent}%
              </Chip>
            ))}
            <Button
              variant="ghost"
              className="px-3 text-sm"
              onClick={() => {
                setDiscount({ kind, value: 0 })
                setEditing(false)
              }}
            >
              {t('pos.bill.clearDiscount')}
            </Button>
            <Button
              variant="secondary"
              className="ml-auto px-3 text-sm"
              onClick={() => setEditing(false)}
            >
              {t('pos.bill.done')}
            </Button>
          </dd>
        </div>
      )}
    </>
  )
}

function TotalAndPay({ bill }: { bill: BillState }) {
  const { t } = useTranslation()

  return (
    <div className="shrink-0 border-t border-border px-4 pt-2 pb-3 lg:px-5">
      <dl className="flex flex-col text-sm">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-base font-semibold">{t('receipt.total')}</dt>
          <dd className="text-[1.75rem] font-bold tabular-nums">
            {formatCurrency(bill.totals.total)}
          </dd>
        </div>
        <IncludedVat
          vatMode={bill.shop.vatMode}
          vatRatePercent={bill.shop.vatRatePercent}
          tax={bill.totals.tax}
        />
        {bill.points.toEarn > 0 && (
          <AmountRow
            muted
            label={t('pos.pointsToEarn')}
            value={`+${formatNumber(bill.points.toEarn)}`}
          />
        )}
      </dl>
      <WhyNotPay bill={bill} />
      <PayButton bill={bill} className="mt-2 w-full justify-between" withAmount />
    </div>
  )
}

/** What stands in the way of paying, beside the button that is switched off. */
function WhyNotPay({ bill }: { bill: BillState }) {
  const { t } = useTranslation()
  const text =
    bill.phase === 'unanswered'
      ? t('pos.unknownResult')
      : bill.settings !== 'ready'
        ? t(bill.settings === 'loading' ? 'pos.settingsLoading' : 'pos.settingsMissing')
        : bill.blocked === 'discount'
          ? t('pos.bill.fixDiscount')
          : bill.blocked === 'discountLimit' && bill.discountLimit
            ? t('pos.bill.overDiscountLimit', {
                max: formatCurrency(bill.discountLimit.max),
                percent: formatNumber(bill.discountLimit.percent),
              })
            : null
  return (
    text && (
      <p role="status" className="mt-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-fg">
        {text}
      </p>
    )
  )
}

interface PayButtonProps {
  bill: BillState
  className?: string
  /** Shows the amount in the button too. Its name stays the same: the total says the amount. */
  withAmount?: boolean
}

/** Opens the payment step, or sends a bill without an answer once more. */
export function PayButton({ bill, className, withAmount }: PayButtonProps) {
  const { t } = useTranslation()
  if (bill.phase === 'unanswered') {
    return (
      <Button size="lg" className={className} onClick={() => void bill.retry()}>
        <span className="flex items-center gap-2">
          <RefreshCw className="size-5" aria-hidden="true" />
          {t('pos.tryAgain')}
        </span>
        {withAmount && <span className="tabular-nums">{formatCurrency(bill.amountDue)}</span>}
      </Button>
    )
  }
  return (
    <Button
      size="lg"
      className={cn(className)}
      aria-label={t('pos.checkout')}
      aria-keyshortcuts="F9"
      title="F9"
      disabled={bill.blocked !== null}
      loading={bill.phase === 'sending'}
      onClick={bill.openPayment}
    >
      <span className="flex items-center gap-2">
        {withAmount && <CreditCard className="size-5" aria-hidden="true" />}
        {t('pos.checkout')}
      </span>
      {withAmount && <span className="tabular-nums">{formatCurrency(bill.amountDue)}</span>}
    </Button>
  )
}
