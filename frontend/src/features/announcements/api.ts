import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'

// docs/API_REFERENCE.md §7. Announcements are sent by the tenants platform; the app only shows them.

export const SEVERITIES = ['Info', 'Warning', 'Critical'] as const
export type Severity = (typeof SEVERITIES)[number]

export interface Announcement {
  id: string
  /** Grows with every edit on the platform: a dismissal counts for one version only. */
  version: number
  /** Plain text. */
  title: string
  /** Plain text; its line breaks are kept. Never markup. */
  message: string
  severity: Severity
  startsAt: string
  /** Null: until the platform withdraws it. */
  endsAt: string | null
}

/** What the platform announces to the signed-in user's shop right now, most severe first. */
export function useAnnouncements() {
  const signedIn = useAuthStore((state) => state.status === 'authenticated')
  return useQuery({
    queryKey: ['announcements'],
    enabled: signedIn,
    staleTime: 5 * 60_000,
    // A till stays on one page all day: new and withdrawn announcements show without a reload.
    // One that ends goes on time even without a fetch: the banner checks the window as well.
    refetchInterval: 5 * 60_000,
    queryFn: () => api.get<Announcement[]>('/announcements').then((r) => r.data),
  })
}
