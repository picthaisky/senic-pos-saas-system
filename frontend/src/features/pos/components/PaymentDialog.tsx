import { CircleAlert, RefreshCw } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Button, ConfirmDialog, Modal } from '@/components/ui'
import { formatCurrency } from '@/lib/format'
import { useNetworkStore } from '@/stores/network'
import { useCartStore } from '../cart-store'
import { changeOf, receivedOf } from '../cash'
import { closePayment, refusalText } from '../sale'
import { startNextSale, useTillStore } from '../till-store'
import { closeTillUi, focusSearch, usePaymentOpen, useTillUi } from '../till-ui'
import { useBill } from '../useBill'
import { useTillKeys } from '../useTillKeys'
import { AmountRow } from './amounts'
import { CashReceived } from './CashReceived'
import { PaymentMethods } from './PaymentMethods'
import { SaleResult, SaleResultActions } from './SaleResult'
import { TillNotices } from './TillNotices'

/** Longer than the second tap of a double tap takes, shorter than reading the new button. */
const STRAY_TAP_MS = 500

/**
 * Every step puts other buttons where the last ones were. The second tap of a double tap on "pay"
 * must not record the sale, and one on "record" must not close the result with the change in it.
 * Taps only: keys (`detail` 0) have rules of their own.
 */
function useStrayTapGuard(step: string, active: boolean) {
  useLayoutEffect(() => {
    if (!active) return
    const since = performance.now()
    const onTap = (event: MouseEvent) => {
      // By the time of the tap itself, which may have waited for a busy page.
      if (event.detail === 0 || event.timeStamp - since >= STRAY_TAP_MS) return
      // The buttons, and the backdrop: a tap beside the dialog closes it.
      const target = event.target as Element
      if (!target.matches('dialog') && !target.closest('dialog footer')) return
      event.preventDefault()
      event.stopPropagation()
    }
    // The press as well: it would move the focus to the button that records.
    window.addEventListener('mousedown', onTap, true)
    window.addEventListener('click', onTap, true)
    return () => {
      window.removeEventListener('mousedown', onTap, true)
      window.removeEventListener('click', onTap, true)
    }
  }, [step, active])
}

/**
 * One dialog from "take payment" to the result of the sale. The method is chosen here and the
 * sale is recorded here; the app neither takes nor checks the money, and says so.
 *
 * Nothing in it is a form and the focus never starts on the button that records: the Enter at
 * the end of a stray scan cannot record a sale.
 */
export function PaymentDialog() {
  const { t } = useTranslation()
  const bill = useBill()
  const { phase, amountDue } = bill
  const open = usePaymentOpen()
  const outcome = useTillStore((state) => state.outcome)
  const refusal = useTillStore((state) => state.refusal)
  const reloading = useTillStore((state) => state.reloading)
  const chosen = useCartStore((state) => state.paymentMethod)
  const customerName = useCartStore((state) => state.customerName)
  /** As typed. Only on this screen, until the next sale: not sent, not kept, not printed. */
  const [cash, setCash] = useState('')
  if (cash && phase === 'selling') setCash('')
  const [confirmingFree, setConfirmingFree] = useState(false)
  const firstMethod = useRef<HTMLInputElement>(null)
  const top = useRef<HTMLDivElement>(null)
  // The amount of the refused bill, until it is confirmed again or left.
  const totalChanged = refusal?.code === 'sale_total_changed'
  // Until the new prices are here, what is on screen is not yet what will be recorded.
  const waiting = totalChanged && reloading
  useStrayTapGuard(`${phase} ${confirmingFree} ${waiting}`, open)
  const online = useNetworkStore((state) => state.online)
  const nextSale = useRef<HTMLButtonElement>(null)
  const backToCart = useRef<HTMLButtonElement>(null)

  // Recording a sale empties the cart, whose method is cash again. The result must go by how the
  // sale was paid, or a sale paid by QR would show change for an amount typed before.
  const method =
    outcome?.kind === 'sent'
      ? outcome.order.paymentMethod
      : (outcome?.queued.request.paymentMethod ?? chosen)
  const received = method === 'Cash' && !bill.isFree ? receivedOf(cash) : null
  const change = received === null ? null : changeOf(received, amountDue)
  const isShort = change !== null && change < 0
  const lostPoints = bill.blocked === 'points'
  // The same bill would be refused again: only the cart can put that right.
  const itemClosed = refusal?.code === 'item_not_for_sale'
  const mustChangeCart =
    refusal?.code === 'insufficient_stock' || refusal?.code === 'discount_over_limit' || itemClosed
  const canRecord = phase === 'paying' && !bill.blocked && !isShort && !mustChangeCart && !waiting

  function record() {
    if (!canRecord) return
    if (bill.isFree) setConfirmingFree(true)
    else void bill.pay()
  }
  useTillKeys({ openPayment: bill.openPayment, record })

  useEffect(() => {
    if (phase !== 'unanswered') useTillUi.setState({ lookedAway: false })
    if (phase !== 'done') return
    closeTillUi()
    // The button that was pressed is gone, and the focus with it.
    nextSale.current?.focus()

    // Typing the next search needs no button first. The key itself still arrives in the box.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.length !== 1 || event.key === ' ') return
      if (event.ctrlKey || event.altKey || event.metaKey) return
      flushSync(startNextSale)
      focusSearch()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [phase])

  useEffect(() => {
    if (refusal) backToCart.current?.focus()
  }, [refusal])

  // On a low window the step before may have been scrolled; what is new starts at the top.
  useEffect(() => {
    if (phase === 'done' || refusal) top.current?.scrollIntoView?.()
  }, [phase, refusal])

  // Its last item was taken off, because it is not for sale any more: a notice says so.
  const isEmpty = bill.totals.itemCount === 0
  useEffect(() => {
    if (phase === 'paying' && isEmpty) closePayment()
  }, [phase, isEmpty])

  function close() {
    if (phase === 'done') startNextSale()
    else if (phase === 'unanswered') useTillUi.setState({ lookedAway: true })
    else closePayment()
  }

  const title =
    phase !== 'done'
      ? t('pos.pay.title')
      : outcome?.kind === 'queued'
        ? t('offline.savedTitle')
        : t('pos.orderCreated')

  return (
    <>
      <Modal
        open={open}
        onClose={close}
        title={title}
        phone="full"
        locked={phase === 'sending'}
        dirty={false}
        initialFocus={firstMethod}
        footer={
          phase === 'done' ? (
            <SaleResultActions ref={nextSale} />
          ) : phase === 'unanswered' ? (
            <Button size="lg" className="flex-1" onClick={() => void bill.retry()}>
              <RefreshCw className="size-5" aria-hidden="true" />
              {t('pos.tryAgain')}
            </Button>
          ) : (
            <>
              <Button
                ref={backToCart}
                size="lg"
                variant={mustChangeCart || lostPoints ? 'primary' : 'secondary'}
                className="px-4 text-base max-md:order-last max-md:h-11"
                disabled={phase === 'sending'}
                onClick={() => {
                  closePayment()
                  // On a phone the cart is a sheet of its own; elsewhere this does nothing.
                  useTillUi.setState({ cartOpen: true })
                }}
              >
                {t('pos.pay.back')}
              </Button>
              <Button
                size="lg"
                className="flex-1 max-md:min-w-full"
                aria-keyshortcuts="F9"
                title="F9"
                disabled={!canRecord}
                loading={phase === 'sending' || waiting}
                onClick={record}
              >
                {phase === 'sending' ? (
                  t('pos.pay.saving')
                ) : waiting ? (
                  t('pos.pay.reloading')
                ) : (
                  <span className="tabular-nums">
                    {t(totalChanged ? 'pos.pay.confirmTotal' : 'pos.pay.record', {
                      total: formatCurrency(amountDue),
                    })}
                  </span>
                )}
              </Button>
            </>
          )
        }
      >
        <div ref={top}>{open && <TillNotices className="mb-4" />}</div>
        {!open ? null : phase === 'done' ? (
          outcome && <SaleResult outcome={outcome} received={received} />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
              <dl>
                <dt className="text-sm text-muted">{t('receipt.total')}</dt>
                <dd className="text-lead font-bold tabular-nums">{formatCurrency(amountDue)}</dd>
              </dl>
              <p className="pb-1.5 text-sm text-muted sm:text-right">
                {t('pos.bill.pieces', { count: bill.totals.itemCount })}
                {customerName && (
                  <span className="block">{t('pos.pay.customer', { name: customerName })}</span>
                )}
              </p>
            </div>

            {phase === 'unanswered' ? (
              <p role="alert" className="rounded-tile bg-warning-soft px-3 py-2.5 text-sm">
                {t('pos.unknownResult')}
              </p>
            ) : (
              <>
                {refusal && (
                  <div
                    role="alert"
                    className="flex gap-2.5 rounded-tile bg-danger-soft p-3 text-sm"
                  >
                    <CircleAlert className="size-5 shrink-0 text-danger" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-danger">{refusalText(refusal)}</p>
                      <p>
                        {t(
                          totalChanged
                            ? 'pos.pay.refusedTotal'
                            : itemClosed
                              ? 'pos.pay.refusedClosed'
                              : mustChangeCart
                                ? 'pos.pay.refusedStock'
                                : 'pos.pay.refused',
                        )}
                      </p>
                      {totalChanged && (
                        <dl className="mt-2 flex flex-col gap-1">
                          <AmountRow
                            label={t('pos.pay.oldTotal')}
                            value={formatCurrency(Number(refusal.params?.expected))}
                          />
                          <AmountRow
                            strong
                            label={t('pos.pay.changedTotal')}
                            value={waiting ? t('pos.pay.reloading') : formatCurrency(amountDue)}
                          />
                        </dl>
                      )}
                    </div>
                  </div>
                )}
                {lostPoints && (
                  <div role="alert" className="rounded-tile bg-warning-soft px-3 py-2.5 text-sm">
                    <p className="font-semibold">
                      {t(online ? 'pos.pay.fewerPoints' : 'pos.usePointsOffline')}
                    </p>
                    <p>{t('pos.pay.newTotal', { total: formatCurrency(amountDue) })}</p>
                  </div>
                )}
                <PaymentMethods chosenRef={firstMethod} disabled={phase === 'sending'} />
                {method === 'Cash' && !bill.isFree && (
                  <CashReceived
                    due={amountDue}
                    text={cash}
                    onChange={setCash}
                    change={change}
                    disabled={phase === 'sending'}
                  />
                )}
              </>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmingFree}
        title={t('pos.freeBillTitle')}
        confirmLabel={t('pos.freeBillRecord')}
        onConfirm={() => {
          setConfirmingFree(false)
          void bill.pay()
        }}
        onCancel={() => setConfirmingFree(false)}
      >
        {t('pos.freeBillConfirm')}
      </ConfirmDialog>
    </>
  )
}
