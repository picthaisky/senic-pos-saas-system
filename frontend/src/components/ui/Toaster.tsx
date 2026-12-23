import { CircleAlert, CircleCheck, Info, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/cn'
import { type Toast, type ToastKind, useToastStore } from '@/stores/toast'

const icons = { success: CircleCheck, error: CircleAlert, info: Info }

const iconClass: Record<ToastKind, string> = {
  success: 'text-success',
  error: 'text-danger',
  info: 'text-primary',
}

const CLOSE_AFTER_MS = 4000
const MOST_AT_ONCE = 5

/** Adds a toast: one per message, and when there are too many an old error is the last to go. */
function withToast(shown: Toast[], added: Toast): Toast[] {
  const next = shown.filter((t) => t.kind !== added.kind || t.message !== added.message)
  if (next.length >= MOST_AT_ONCE) {
    const oldestNotice = next.findIndex((t) => t.kind !== 'error')
    next.splice(Math.max(oldestNotice, 0), 1)
  }
  return [...next, added]
}

/**
 * Shows the toasts raised with `toast.success/error/info`. Mounted once in App.
 *
 * The store says what was raised; how long it stays is decided here. An error stays until it is
 * closed, because nobody at a till can be expected to look up within four seconds.
 *
 * Where: bottom right, but at the top on phones and on a page that has an element with
 * `data-toasts="top"`, such as the till, whose pay button is at the bottom (styles/index.css).
 */
export function Toaster() {
  const [shown, setShown] = useState<Toast[]>([])
  const lastSeen = useRef(0)
  const close = useCallback((id: number) => {
    setShown((current) => current.filter((t) => t.id !== id))
  }, [])

  useEffect(() => {
    const take = (toasts: Toast[]) => {
      for (const item of toasts) {
        if (item.id <= lastSeen.current) continue
        lastSeen.current = item.id
        setShown((current) => withToast(current, item))
      }
    }
    take(useToastStore.getState().toasts)
    return useToastStore.subscribe((state) => take(state.toasts))
  }, [])

  return (
    <div
      aria-live="polite"
      className="toaster pointer-events-none fixed inset-x-0 z-50 flex flex-col gap-2 px-4"
    >
      {shown.map((item) => (
        <ToastItem key={item.id} item={item} onClose={close} />
      ))}
    </div>
  )
}

function ToastItem({ item, onClose }: { item: Toast; onClose: (id: number) => void }) {
  const { t } = useTranslation()
  const [held, setHeld] = useState(false)
  const Icon = icons[item.kind]
  const stays = item.kind === 'error' || held

  useEffect(() => {
    if (stays) return
    const timer = setTimeout(() => onClose(item.id), CLOSE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [stays, onClose, item.id])

  return (
    <div
      role={item.kind === 'error' ? 'alert' : 'status'}
      // Someone who is reading it, or on the way to the button, keeps it open.
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-tile border border-border bg-surface pl-3 text-fg shadow-dropdown"
    >
      <Icon className={cn('mt-3 size-5 shrink-0', iconClass[item.kind])} aria-hidden="true" />
      <p className="flex-1 py-3 text-sm">{item.message}</p>
      <button
        type="button"
        aria-label={t('common.close')}
        onClick={() => onClose(item.id)}
        className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-tile text-muted hover:text-fg"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  )
}
