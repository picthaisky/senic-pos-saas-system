import { type ReactNode, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { CartPanel } from './CartPanel'

interface CartSheetProps {
  open: boolean
  onClose: () => void
  /** Notices and announcements: what is behind an open sheet is neither seen nor read out. */
  children: ReactNode
}

/** The cart of a phone, over the products. Not a Modal: the cart has its own header and footer. */
export function CartSheet({ open, onClose, children }: CartSheetProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (open && dialog && !dialog.open) {
      dialog.showModal()
      // Not the first button in it, which empties the cart.
      dialog.focus()
    }
    if (!open && dialog?.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      aria-label={t('pos.cart')}
      // Dialogs opened from the cart report here too.
      onClose={(event) => event.target === ref.current && open && onClose()}
      onClick={(event) => event.target === ref.current && onClose()}
      className="mx-0 mt-auto mb-0 h-[calc(100dvh-max(3rem,env(safe-area-inset-top)))] max-h-none w-full max-w-none flex-col overflow-hidden rounded-t-2xl border-t border-border bg-surface p-0 outline-none pb-[env(safe-area-inset-bottom)] text-fg shadow-dialog backdrop:bg-black/50 open:flex"
    >
      {open && (
        <>
          {children}
          <CartPanel onClose={onClose} />
        </>
      )}
    </dialog>
  )
}
