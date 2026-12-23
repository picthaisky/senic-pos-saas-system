import i18n from '@/i18n'
import { toIsoDate } from '@/lib/format'

// The period of a list or report, as it stands in the address: `from` and `to`. A day is written
// as a date, or as "today" / "today-6": a page that is opened again tomorrow then still shows
// "the last 7 days" and not the same seven days of yesterday.

export const PRESETS = [1, 7, 30] as const
export type Preset = (typeof PRESETS)[number]

export interface Period {
  /** `YYYY-MM-DD`, or '' while someone is choosing a day. */
  from: string
  to: string
  /** The number of days up to today, or null for days chosen one by one. */
  preset: Preset | null
}

const RELATIVE = /^today(?:-(\d{1,3}))?$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The day this many days ago, as `YYYY-MM-DD`. */
export function daysAgo(days: number): string {
  const date = new Date()
  date.setDate(date.getDate() - days)
  return toIsoDate(date)
}

/** How a day this many days ago is written in the address. */
const relative = (days: number) => (days === 0 ? 'today' : `today-${days}`)

/** The last `days` days, today included. */
export function lastDays(days: Preset): Period {
  return { from: daysAgo(days - 1), to: daysAgo(0), preset: days }
}

/** The same period for an address. */
export function lastDaysParams(days: Preset) {
  return { from: relative(days - 1), to: 'today' }
}

/** The day a text in the address means; undefined for a text that is none. */
function dayOf(text: string | null): string | undefined {
  if (text === null) return undefined
  if (text === '') return ''
  const ago = RELATIVE.exec(text)
  if (ago) return daysAgo(Number(ago[1] ?? 0))
  if (!DAY.test(text)) return undefined
  const date = new Date(`${text}T00:00:00`)
  // 31 February becomes 3 March: not a day anyone meant.
  return !Number.isNaN(date.getTime()) && toIsoDate(date) === text ? text : undefined
}

export function periodOf(params: URLSearchParams, defaultDays: Preset): Period {
  const [fromText, toText] = [params.get('from'), params.get('to')]
  const usual = lastDays(defaultDays)
  const [from, to] = [dayOf(fromText), dayOf(toText)]
  if (from === undefined && to === undefined) return usual

  const preset = PRESETS.find((days) => {
    const { from: first, to: last } = lastDaysParams(days)
    return fromText === first && toText === last
  })
  return { from: from ?? usual.from, to: to ?? usual.to, preset: preset ?? null }
}

/** Both days are chosen, in the right order. Anything else is not worth a request. */
export const isComplete = ({ from, to }: Period) => from !== '' && to !== '' && from <= to

const locale = () => (i18n.language === 'en' ? 'en-US' : 'th-TH')

/** The time of day alone, for a list that already names the day. */
export function formatTime(iso: string): string {
  return new Intl.DateTimeFormat(locale(), { timeStyle: 'short' }).format(new Date(iso))
}

/** "16 – 22 ธ.ค. 2569" */
export function formatPeriod({ from, to }: Pick<Period, 'from' | 'to'>): string {
  return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' }).formatRange(
    new Date(`${from}T00:00:00`),
    new Date(`${to}T00:00:00`),
  )
}
