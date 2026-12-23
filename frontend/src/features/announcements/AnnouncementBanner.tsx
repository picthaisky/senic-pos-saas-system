import { Info, type LucideIcon, OctagonAlert, TriangleAlert, X } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useAuthStore } from '@/stores/auth'
import { type Announcement, SEVERITIES, type Severity, useAnnouncements } from './api'
import { dismissalOf, readDismissed, rememberDismissed } from './dismissals'

const looks: Record<Severity, { box: string; icon: LucideIcon; iconClass: string }> = {
  Info: { box: 'bg-primary-soft', icon: Info, iconClass: 'text-primary' },
  Warning: { box: 'bg-warning-soft', icon: TriangleAlert, iconClass: 'text-warning' },
  Critical: { box: 'bg-danger-soft', icon: OctagonAlert, iconClass: 'text-danger' },
}

/**
 * While a start or end is coming, the clock is read at least this often: a timer can fire late
 * after the device has slept, or in a tab in the background.
 */
const RECHECK_MS = 60_000

/** Running at `now`: startsAt <= now < endsAt, where no end means until the platform withdraws it. */
function isRunning(announcement: Announcement, now: number): boolean {
  return (
    Date.parse(announcement.startsAt) <= now &&
    (announcement.endsAt === null || now < Date.parse(announcement.endsAt))
  )
}

/** The first start or end after `now` among `announcements`; Infinity when none is coming. */
function nextChange(announcements: readonly Announcement[], now: number): number {
  let next = Infinity
  for (const { startsAt, endsAt } of announcements) {
    for (const at of [Date.parse(startsAt), endsAt === null ? NaN : Date.parse(endsAt)]) {
      if (at > now && at < next) next = at
    }
  }
  return next
}

/**
 * The announcements of the tenants platform for this shop, above every page. Each one can be
 * closed; it stays closed for this user on this device until the platform edits it.
 */
export function AnnouncementBanner() {
  const { t } = useTranslation()
  const userId = useAuthStore((state) => state.user?.id ?? null)
  const { data, dataUpdatedAt } = useAnnouncements()
  // Closed in this session, for when the browser does not let the page store anything.
  const [closedHere, setClosedHere] = useState<string[]>([])

  // The server answers with what is running when it is asked, but the list is kept between
  // fetches, and for as long as the till is offline or fetches fail. So the time window is
  // judged here too, and the banner renders again at the next start or end without a fetch.
  // When the clock was last read: on mount and by the timer below. A new object every time, so
  // that a timer firing a little early still renders, and then waits again.
  const [checked, setChecked] = useState(() => ({ at: Date.now() }))
  // A list that has just arrived is judged by the time it arrived.
  const now = Math.max(checked.at, dataUpdatedAt)

  useEffect(() => {
    if (!data?.length) return
    const next = nextChange(data, now)
    if (next === Infinity) return
    const wait = Math.min(Math.max(next - Date.now(), 0), RECHECK_MS)
    const timer = setTimeout(() => setChecked({ at: Date.now() }), wait)
    return () => clearTimeout(timer)
  }, [data, now, checked])

  if (!userId || !data?.length) return null
  const stored = readDismissed(userId)
  const shown = data.filter((announcement) => {
    if (!isRunning(announcement, now)) return false
    const entry = dismissalOf(announcement)
    return !stored.has(entry) && !closedHere.includes(`${userId}/${entry}`)
  })
  if (shown.length === 0) return null

  function dismiss(announcement: Announcement) {
    // A support session keeps nothing on the device: closed here until the page reloads.
    if (!useAuthStore.getState().user?.isSupport) rememberDismissed(userId!, announcement, data!)
    setClosedHere((closed) => [...closed, `${userId}/${dismissalOf(announcement)}`])
  }

  return (
    // Capped, so that long messages never push the till off the screen.
    <section
      aria-label={t('announcements.label')}
      className="max-h-[40vh] shrink-0 overflow-y-auto border-b border-border"
    >
      {shown.map((announcement) => (
        <AnnouncementItem
          key={announcement.id}
          announcement={announcement}
          onDismiss={() => dismiss(announcement)}
        />
      ))}
    </section>
  )
}

function AnnouncementItem({
  announcement,
  onDismiss,
}: {
  announcement: Announcement
  onDismiss: () => void
}) {
  const { t } = useTranslation()
  const titleId = useId()
  // A severity this app does not know yet (a newer server) is shown like Info.
  const severity: Severity = SEVERITIES.includes(announcement.severity)
    ? announcement.severity
    : 'Info'
  const { box, icon: Icon, iconClass } = looks[severity]
  const dismissLabel = t('announcements.dismiss', { title: announcement.title })

  // Title and message are plain text from outside the shop: text nodes only, never markup.
  return (
    <article
      aria-labelledby={titleId}
      data-severity={severity}
      className={cn('flex items-start gap-3 px-4 py-2 text-sm sm:px-6', box)}
    >
      <Icon className={cn('mt-0.5 size-5 shrink-0', iconClass)} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p id={titleId} className="font-semibold break-words">
          <span className="sr-only">{t(`announcements.severity.${severity}`)}: </span>
          <span>{announcement.title}</span>
        </p>
        <p className="break-words whitespace-pre-line">{announcement.message}</p>
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        className="-my-1"
        aria-label={dismissLabel}
        title={dismissLabel}
        onClick={onDismiss}
      >
        <X className="size-4" />
      </Button>
    </article>
  )
}
