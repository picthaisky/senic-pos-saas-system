import { Ellipsis } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Modal } from '@/components/ui'

/**
 * On a phone: the less used buttons of a page, behind one. They stay mounted while the sheet is
 * open, so a button can show that it is still working.
 */
export function MoreActions({ children }: { children: (close: () => void) => ReactNode }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        variant="secondary"
        size="icon"
        aria-label={t('filters.more')}
        title={t('filters.more')}
        onClick={() => setOpen(true)}
      >
        <Ellipsis className="size-5" aria-hidden="true" />
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t('filters.more')}>
        <div className="flex flex-col gap-2">{children(() => setOpen(false))}</div>
      </Modal>
    </>
  )
}
