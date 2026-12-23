import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import type { SortState } from '@/components/ui'

// The filters of a list are kept in the address, not in the component. So a reload and the Back
// button show the same list again, and a figure on another page can link to exactly the rows it
// was counted from.

export interface Address {
  params: URLSearchParams
  /** Writes some values; null takes one out. Everything else in the address stays. */
  change: (changes: Record<string, string | null>) => void
  /**
   * What is kept with this page in the history of the tab, and not in the address: a search for
   * a customer's name or phone number does not belong in a link or in the log of a proxy.
   */
  kept: Record<string, string | undefined>
  /** Writes into `kept`, together with the changes of the address. */
  keep: (values: Record<string, string>, changes: Record<string, string | null>) => void
}

export function useAddress(): Address {
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  // Two fields can write before the page is drawn again; the second must not undo the first.
  const latest = useRef({ params, state: state as unknown })
  useLayoutEffect(() => {
    latest.current = { params, state }
  }, [params, state])

  const kept = (state as { kept?: Address['kept'] } | null)?.kept ?? {}

  function write(changes: Record<string, string | null>, values?: Address['kept']) {
    const next = new URLSearchParams(latest.current.params)
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key)
      else next.set(key, value)
    }
    const nextState = values
      ? { ...(latest.current.state as object | null), kept: { ...kept, ...values } }
      : latest.current.state
    latest.current = { params: next, state: nextState }
    // Replaced, not added: Back leaves the page instead of undoing one letter of a search.
    setParams(next, { replace: true, state: nextState })
  }

  return {
    params,
    kept,
    change: (changes) => write(changes),
    keep: (values, changes) => write(changes, values),
  }
}

export const PAGE_SIZES = [10, 25, 50]

/** The page of a list in the address (`page` from 1, `size`), and the handlers of <Pagination>. */
export function pagingOf({ params, change }: Address, defaultSize = 10) {
  const page = Number(params.get('page'))
  const size = Number(params.get('size'))
  return {
    page: Number.isInteger(page) && page > 1 ? page - 1 : 0,
    pageSize: PAGE_SIZES.includes(size) ? size : defaultSize,
    onPageChange: (next: number) => change({ page: next > 0 ? String(next + 1) : null }),
    onPageSizeChange: (next: number) =>
      change({ size: next === defaultSize ? null : String(next), page: null }),
  }
}

/** The order of a list in the address, written like the API's own `sort`: "-price". */
export function sortOf({ params }: Address, fields: readonly string[]): SortState | null {
  const text = params.get('sort') ?? ''
  const descending = text.startsWith('-')
  const key = descending ? text.slice(1) : text
  return fields.includes(key) ? { key, direction: descending ? 'desc' : 'asc' } : null
}

interface DraftOptions {
  delayMs?: number
  /** False for a text that is not worth sending yet, e.g. a half-typed year. */
  ready?: (text: string) => boolean
}

/**
 * What is typed in a field whose value is kept elsewhere (see `useAddress`). The field shows every key
 * at once; `save` gets the text once the typing stops. When the kept value changes by other means,
 * such as "clear filters", the field follows.
 */
export function useDraft(
  kept: string,
  save: (text: string) => void,
  { delayMs = 300, ready = () => true }: DraftOptions = {},
): [draft: string, setDraft: (text: string) => void] {
  const [draft, setDraft] = useState(kept)
  /** The value this field last wrote, to tell its own change from someone else's. */
  const [written, setWritten] = useState(kept)
  const [seen, setSeen] = useState(kept)
  if (kept !== seen) {
    setSeen(kept)
    if (kept !== written) {
      setWritten(kept)
      setDraft(kept)
    }
  }

  const write = useEffectEvent((text: string) => {
    if (text === written || !ready(text)) return
    setWritten(text)
    save(text)
  })
  useEffect(() => {
    const timer = setTimeout(() => write(draft.trim()), delayMs)
    return () => clearTimeout(timer)
  }, [draft, delayMs])

  return [draft, setDraft]
}
