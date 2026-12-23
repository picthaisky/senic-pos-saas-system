import i18n from '@/i18n'
import { toast } from '@/stores/toast'
import { type SyncReport, syncQueue } from './queue'

/** Says how many waiting sales were sent, and how many a person has to look at. */
export function reportSync({ sent, failed }: SyncReport) {
  if (sent > 0) toast.success(i18n.t('offline.synced', { count: sent }))
  if (failed > 0) toast.error(i18n.t('offline.syncRefused', { count: failed }))
}

/** Sends the waiting sales and says what came of it. Never throws. */
export async function sendWaitingSales(): Promise<SyncReport> {
  try {
    const report = await syncQueue()
    reportSync(report)
    return report
  } catch {
    // This device's storage could not be read; the next attempt may.
    return { sent: 0, failed: 0 }
  }
}
