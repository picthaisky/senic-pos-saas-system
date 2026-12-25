import { CloudUpload, Download, RefreshCw, Trash2, TriangleAlert } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge, Button, ConfirmDialog, Input, Modal } from '@/components/ui'
import { FormError } from '@/features/reports/shared/FormError'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { hasAnyRole, useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { toast } from '@/stores/toast'
import type { QueuedOrder } from '../offline/db'
import { refusalOf } from '../offline/db'
import { backupQueue } from '../offline/backup'
import { dismissDifference, useAmountDifferences } from '../offline/differences'
import { exportQueue, isStale, STALE_AFTER_HOURS } from '../offline/export'
import { discardOrder, retryOrder, useOrderQueue } from '../offline/queue'
import { reportSync, sendWaitingSales } from '../offline/report'
import { useStorageProtection } from '../offline/storage'
import { RestoreQueueButton } from './RestoreQueueButton'

/**
 * Topbar button showing how many sales are waiting to be sent. Hidden while the queue is
 * empty. Opens a list where the cashier can send them now, or retry / discard refused ones.
 * `inShell`: the one that is on every page also opens it when another part of the app asks.
 */
export function OfflineQueueButton({ inShell = false }: { inShell?: boolean }) {
  const { t } = useTranslation()
  const orders = useOrderQueue((state) => state.orders)
  const syncing = useOrderQueue((state) => state.syncing)
  const online = useNetworkStore((state) => state.online)
  const differences = useAmountDifferences((state) => state.differences)
  // The server allows it to these only. It is no protection against someone who empties the
  // storage of this browser.
  const canDiscard = useAuthStore((state) => hasAnyRole(state.user, ['Admin', 'Owner']))
  const protection = useStorageProtection((state) => state.protection)
  const asked = useOrderQueue((state) => state.listOpen)
  const [pressed, setPressed] = useState(false)
  const open = pressed || (inShell && asked)
  const [discarding, setDiscarding] = useState<QueuedOrder | null>(null)

  if (orders.length === 0 && differences.length === 0 && !open) return null

  function close() {
    setPressed(false)
    if (inShell) useOrderQueue.setState({ listOpen: false })
  }

  const hasFailed = orders.some((order) => order.status === 'failed')
  const hasPending = orders.some((order) => order.status === 'pending')
  const hasStale = orders.some((order) => isStale(order))

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setPressed(true)}
        aria-label={t('offline.queueButton', { count: orders.length })}
        title={t('offline.queueButton', { count: orders.length })}
      >
        {hasFailed || hasStale || differences.length > 0 ? (
          <TriangleAlert className="size-5 text-danger" aria-hidden="true" />
        ) : (
          <CloudUpload className="size-5 text-warning" aria-hidden="true" />
        )}
        <span className="tabular-nums">{orders.length}</span>
      </Button>

      <Modal
        open={open}
        onClose={close}
        title={t('offline.queueTitle')}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={orders.length === 0}
              onClick={() => exportQueue(orders)}
            >
              <Download className="size-5" />
              {t('offline.exportFile')}
            </Button>
            <Button
              disabled={!online || !hasPending}
              loading={syncing}
              onClick={() => void sendWaitingSales()}
            >
              {!syncing && <CloudUpload className="size-5" />}
              {t('offline.syncNow')}
            </Button>
          </>
        }
      >
        {orders.length === 0 ? (
          <p className="py-6 text-center text-muted">{t('offline.queueEmpty')}</p>
        ) : (
          <>
            {!online && <p className="mb-3 text-sm text-muted">{t('offline.willSyncLater')}</p>}
            {(hasStale || protection === 'best-effort') && (
              <div
                role="alert"
                className="mb-3 flex flex-col gap-1 rounded-tile bg-warning-soft px-3 py-2 text-sm"
              >
                {hasStale && <p>{t('offline.staleWarning', { hours: STALE_AFTER_HOURS })}</p>}
                {protection === 'best-effort' && <p>{t('offline.notProtected')}</p>}
              </div>
            )}
            <ul className="divide-y divide-border">
              {orders.map((order) => (
                <li key={order.clientOrderId} className="flex flex-col gap-1 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-muted">{formatDateTime(order.createdAt)}</span>
                    <span className="font-semibold tabular-nums">
                      {formatCurrency(order.summary.total)}
                    </span>
                  </div>
                  <p className="text-sm">
                    {order.summary.lines
                      .map((line) => `${line.name} × ${line.quantity}`)
                      .join(', ')}
                  </p>
                  {order.status === 'pending' ? (
                    <div>
                      <Badge tone="warning">{t('offline.pending')}</Badge>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <Badge tone="danger">{t('offline.refused')}</Badge>
                        {refusalOf(order) && (
                          <span className="text-sm text-danger">{refusalOf(order)}</span>
                        )}
                      </div>
                      <div className="flex gap-1">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={!online || syncing}
                          onClick={() => void retryOrder(order).then(reportSync)}
                        >
                          <RefreshCw className="size-4" />
                          {t('common.retry')}
                        </Button>
                        {canDiscard && (
                          <Button
                            variant="danger-ghost"
                            size="sm"
                            onClick={() => setDiscarding(order)}
                          >
                            <Trash2 className="size-4" />
                            {t('offline.discard')}
                          </Button>
                        )}
                      </div>
                      {!canDiscard && (
                        <p className="w-full text-sm text-muted">{t('offline.askManager')}</p>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}

        {differences.length > 0 && (
          <section
            aria-label={t('offline.differences.title')}
            className="mt-4 flex flex-col gap-2 border-t border-border pt-4"
          >
            <h3 className="text-sm font-semibold">{t('offline.differences.title')}</h3>
            <ul className="divide-y divide-border text-sm">
              {differences.map((bill) => (
                <li
                  key={bill.clientOrderId}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <p>
                    <span className="font-medium">{bill.orderNumber}</span>{' '}
                    <span className="text-muted">{formatDateTime(bill.soldAt)}</span>
                    <br />
                    {t('pos.amountDiffers', {
                      saved: formatCurrency(bill.recorded),
                      shown: formatCurrency(bill.shown),
                    })}
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={t('offline.differences.doneNamed', { number: bill.orderNumber })}
                    onClick={() => dismissDifference(bill.clientOrderId)}
                  >
                    {t('offline.differences.done')}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* A copy another device can take over, and the way to take one over. One file per
            button: a browser may refuse a second download from a single click. */}
        <section
          aria-label={t('offline.backup.title')}
          className="mt-4 flex flex-col gap-2 border-t border-border pt-4"
        >
          <h3 className="text-sm font-semibold">{t('offline.backup.title')}</h3>
          <p className="text-sm text-muted">{t('offline.backup.hint')}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={orders.length === 0}
              onClick={() => backupQueue(orders)}
            >
              <Download className="size-5" />
              {t('offline.backup.save')}
            </Button>
            <RestoreQueueButton />
          </div>
        </section>
      </Modal>

      {discarding && <DiscardDialog order={discarding} onClose={() => setDiscarding(null)} />}
    </>
  )
}

/** Longest reason the server keeps. */
const REASON_MAX = 200

/** Throws one refused sale away, with the reason. It stays on the device until the server has it. */
function DiscardDialog({ order, onClose }: { order: QueuedOrder; onClose: () => void }) {
  const { t } = useTranslation()
  const [reason, setReason] = useState('')
  const [reasonMissing, setReasonMissing] = useState(false)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const field = useRef<HTMLInputElement>(null)

  async function discard() {
    const why = reason.trim()
    if (!why) {
      setReasonMissing(true)
      field.current?.focus()
      return
    }
    setSending(true)
    setFailed(false)
    try {
      const recordedAs = await discardOrder(order, why)
      if (recordedAs === null) toast.success(t('offline.discarded'))
      else toast.info(t('errors.sale_already_recorded', { number: recordedAs }))
      onClose()
    } catch {
      setFailed(true)
      setSending(false)
    }
  }

  return (
    <ConfirmDialog
      open
      title={t('offline.discardTitle')}
      confirmLabel={t('offline.discard')}
      danger
      loading={sending}
      onConfirm={() => void discard()}
      onCancel={() => !sending && onClose()}
    >
      <div className="flex flex-col gap-3">
        <p>{t('offline.discardConfirm', { total: formatCurrency(order.summary.total) })}</p>
        <Input
          ref={field}
          label={t('offline.discardReason')}
          hint={t('offline.discardReasonHint')}
          error={reasonMissing && !reason.trim() ? t('offline.discardReasonRequired') : undefined}
          required
          maxLength={REASON_MAX}
          autoComplete="off"
          disabled={sending}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        <FormError message={failed ? t('offline.discardNeedsServer') : null} />
      </div>
    </ConfirmDialog>
  )
}
