import { FileUp } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui'
import { formatNumber } from '@/lib/format'
import { toast } from '@/stores/toast'
import { RestoreError, restoreQueue } from '../offline/backup'

interface RestoreQueueButtonProps {
  variant?: 'secondary' | 'ghost'
  /** Called after sales were put into the queue, e.g. to open the list of them. */
  onRestored?: () => void
}

/**
 * Takes over the unsent sales of another device from a backup file. Shown in the list of
 * waiting sales and on the till itself, because a device that has just replaced a broken one
 * has no waiting sales and so no list to open.
 */
export function RestoreQueueButton({ variant = 'secondary', onRestored }: RestoreQueueButtonProps) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  async function restore(file: File | undefined) {
    if (!file) return
    setBusy(true)
    try {
      const report = await restoreQueue(file)
      if (report.added > 0) {
        toast.success(t('offline.restore.added', { count: report.added }))
        onRestored?.()
      } else {
        toast.success(t('offline.restore.nothingNew', { sales: formatNumber(report.alreadyHere) }))
      }
    } catch (error) {
      toast.error(
        t(
          error instanceof RestoreError && error.reason === 'otherShop'
            ? 'offline.restore.otherShop'
            : 'offline.restore.unreadable',
        ),
      )
    } finally {
      setBusy(false)
      // So that choosing the same file again is noticed.
      if (input.current) input.current.value = ''
    }
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        // Not a control of its own: the button below opens it.
        hidden
        onChange={(event) => void restore(event.target.files?.[0])}
      />
      <Button variant={variant} loading={busy} onClick={() => input.current?.click()}>
        {!busy && <FileUp className="size-5" />}
        {t('offline.restore.open')}
      </Button>
    </>
  )
}
