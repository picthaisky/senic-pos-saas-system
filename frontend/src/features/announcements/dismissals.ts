import type { Announcement } from './api'

// Which announcements a user has closed, on this device. Remembered by id and version, so an
// announcement the platform edits afterwards is shown again. Losing this (private window,
// cleared site data) only means a closed announcement shows once more.

const KEY_PREFIX = 'senic.announcements.dismissed.'

export function storageKeyFor(userId: string): string {
  return `${KEY_PREFIX}${userId}`
}

/** One entry per announcement and version. */
export function dismissalOf(announcement: Pick<Announcement, 'id' | 'version'>): string {
  return `${announcement.id}@${announcement.version}`
}

export function readDismissed(userId: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKeyFor(userId)) ?? '[]')
    return new Set(Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'string') : [])
  } catch {
    return new Set()
  }
}

/**
 * Remembers that `userId` closed this version of `announcement`. Entries of announcements no
 * longer in `current` are dropped, so the list does not grow for ever.
 */
export function rememberDismissed(
  userId: string,
  announcement: Announcement,
  current: readonly Announcement[],
): void {
  const stillShown = new Set(current.map(dismissalOf))
  const kept = [...readDismissed(userId)].filter((entry) => stillShown.has(entry))
  try {
    localStorage.setItem(
      storageKeyFor(userId),
      JSON.stringify([...new Set([...kept, dismissalOf(announcement)])]),
    )
  } catch {
    // Storage full or blocked: it stays closed until the page reloads.
  }
}
