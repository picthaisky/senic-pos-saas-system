import { CircleAlert, Info, Search, Volume2, VolumeX, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui'
import { cn } from '@/lib/cn'
import { dismissNotice, isQuiet, noticeText, useTillNotices } from '../scan/notices'
import { useScanTone } from '../scan/tone'

interface TillNoticesProps {
  className?: string
  /** Offered where a code was not found: look for the item by its name instead. */
  onSearchByName?: () => void
}

/**
 * What went wrong with a scan or changed on the bill. Each stays until it is closed. Shown on
 * the page, or in the dialog that covers it: a notice behind a dialog would not be seen.
 */
export function TillNotices({ className, onSearchByName }: TillNoticesProps) {
  const { t } = useTranslation()
  const notices = useTillNotices((state) => state.notices)
  const { muted, setMuted } = useScanTone()
  // Beside the newest notice that made a sound: that is when someone wants to switch it off.
  const loud = notices.find((notice) => !isQuiet(notice))
  const ToneIcon = muted ? VolumeX : Volume2
  const toneLabel = muted ? t('pos.tone.unmute') : t('pos.tone.mute')

  return (
    <section aria-label={t('pos.notice.title')} aria-live="assertive">
      {notices.length > 0 && (
        <ul className={cn('flex max-h-[40dvh] flex-col gap-2 overflow-y-auto', className)}>
          {notices.map((notice) => {
            const quiet = isQuiet(notice)
            const Icon = quiet ? Info : CircleAlert
            const isLookup = notice.kind === 'unknownBarcode' || notice.kind === 'lookupFailed'
            return (
              <li
                key={notice.id}
                className={cn(
                  'flex shrink-0 items-start rounded-tile pl-3 text-sm',
                  quiet ? 'bg-warning-soft' : 'bg-danger-soft',
                )}
              >
                <Icon
                  className={cn('mt-3 size-5 shrink-0', quiet ? 'text-warning' : 'text-danger')}
                  aria-hidden="true"
                />
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 px-2.5">
                  <p className="min-w-40 flex-1 py-3 wrap-anywhere">
                    <span>{noticeText(t, notice)}</span>
                    {notice.count > 1 && (
                      <strong> ({t('pos.notice.count', { count: notice.count })})</strong>
                    )}
                  </p>
                  {isLookup && onSearchByName && (
                    <Button
                      variant="ghost"
                      className="px-2 text-sm"
                      onClick={() => {
                        dismissNotice(notice.id)
                        onSearchByName()
                      }}
                    >
                      <Search className="size-4" aria-hidden="true" />
                      {t('pos.grid.searchByName')}
                    </Button>
                  )}
                </div>
                {notice === loud && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={toneLabel}
                    title={toneLabel}
                    onClick={() => setMuted(!muted)}
                  >
                    <ToneIcon className="size-5" aria-hidden="true" />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('common.close')}
                  onClick={() => dismissNotice(notice.id)}
                >
                  <X className="size-5" aria-hidden="true" />
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
