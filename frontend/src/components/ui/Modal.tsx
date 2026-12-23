import { X } from 'lucide-react'
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/cn'
import { Button } from './Button'

const sizes = { md: 'md:w-[32rem]', lg: 'md:w-[44rem]', xl: 'md:w-[60rem]' }

const phones = {
  /** Rises from the bottom edge, near the thumb. */
  sheet:
    'max-md:mt-auto max-md:mb-0 max-md:max-h-[92dvh] max-md:w-full max-md:rounded-b-none max-md:pb-[env(safe-area-inset-bottom)]',
  /** The whole screen, for long content such as the details of a customer. */
  full: 'max-md:m-0 max-md:h-dvh max-md:max-h-none max-md:w-full max-md:rounded-none max-md:border-0 max-md:pt-[env(safe-area-inset-top)] max-md:pb-[env(safe-area-inset-bottom)]',
  /** A small box in the middle, for a question. */
  center: 'max-md:w-[calc(100vw-2rem)]',
}

interface ModalProps {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  /** Action buttons, right-aligned under the content. They stay in view when it scrolls. */
  footer?: ReactNode
  /** Width from 768 px up: 512, 704 or 960 px. */
  size?: keyof typeof sizes
  /** The shape below 768 px. */
  phone?: keyof typeof phones
  /**
   * Whether closing would lose something. Then Esc, the X and a click outside ask first; a
   * "Cancel" button in the footer calls `onClose` itself and does not. When left out, the dialog
   * counts as dirty once a field of a <form> in it was changed.
   */
  dirty?: boolean
  /** While something is being sent: no X, and Esc and clicks outside do nothing. */
  locked?: boolean
  /** Gets the focus when the dialog opens, instead of the first control in it. */
  initialFocus?: RefObject<HTMLElement | null>
}

/** Built on the native <dialog>, which provides the focus trap, Esc to close and the backdrop. */
export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  size = 'md',
  phone = 'sheet',
  dirty,
  locked = false,
  initialFocus,
}: ModalProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const keepRef = useRef<HTMLButtonElement>(null)
  const changed = useRef(false)
  const pressedInside = useRef(false)
  const [asking, setAsking] = useState(false)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      changed.current = false
      setAsking(false)
      dialog.showModal()
      initialFocus?.current?.focus()
    }
    if (!open && dialog.open) dialog.close()
  }, [open, initialFocus])

  useEffect(() => {
    if (asking) keepRef.current?.focus()
  }, [asking])

  function requestClose() {
    if (locked) return
    if (dirty ?? changed.current) setAsking(true)
    else onClose()
  }

  // Events of a dialog opened from inside this one arrive here too; they are not about this one.
  const isOwn = (event: SyntheticEvent) =>
    (event.target as Element).closest('dialog') === ref.current

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || !isOwn(event)) return
    // Handled here and not in `onCancel`: a browser lets a page refuse `cancel` only once, and
    // the second Esc would close the dialog together with what was typed.
    event.preventDefault()
    if (asking) setAsking(false)
    else requestClose()
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      // The back gesture of a phone; Esc is dealt with above.
      onCancel={(event) => {
        if (!isOwn(event)) return
        event.preventDefault()
        requestClose()
      }}
      // Closed by the browser itself. When the owner closed it, `open` is already false.
      onClose={(event) => isOwn(event) && open && onClose()}
      onChange={(event) => {
        if (isOwn(event) && (event.target as Element).closest('form')) changed.current = true
      }}
      onMouseDown={(event) => {
        pressedInside.current = event.target !== ref.current
      }}
      // A click that lands on the dialog element itself is a click on the backdrop, unless it
      // began inside: selecting text and letting go outside must not close anything.
      onClick={(event) => {
        if (event.target === ref.current && !pressedInside.current) requestClose()
        pressedInside.current = false
      }}
      className={cn(
        'm-auto max-h-[calc(100dvh-2rem)] max-w-none flex-col overflow-hidden rounded-2xl border border-border bg-surface p-0 text-fg shadow-dialog backdrop:bg-black/50 open:flex',
        sizes[size],
        phones[phone],
      )}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border py-2 pr-2 pl-5">
        <h2 id={titleId} className="py-1.5 text-lg font-semibold">
          {title}
        </h2>
        {!locked && (
          <Button variant="ghost" size="icon" aria-label={t('common.close')} onClick={requestClose}>
            <X className="size-5" />
          </Button>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
      {asking ? (
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border bg-warning-soft px-5 py-3 max-md:*:flex-1">
          <p role="alert" className="min-w-44 flex-1 text-sm max-md:min-w-full">
            {t('modal.discardQuestion')}
          </p>
          <Button ref={keepRef} variant="secondary" onClick={() => setAsking(false)}>
            {t('modal.keepEditing')}
          </Button>
          <Button variant="danger" onClick={onClose}>
            {t('modal.discard')}
          </Button>
        </footer>
      ) : (
        footer && (
          <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border px-5 py-3 max-md:*:flex-1">
            {footer}
          </footer>
        )
      )}
    </dialog>
  )
}
