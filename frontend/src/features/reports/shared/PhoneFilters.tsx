import { SlidersHorizontal } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Modal } from '@/components/ui'

interface PhoneFiltersProps {
  /** How many of the filters inside are in use. */
  count: number
  onClear: () => void
  children: ReactNode
}

/**
 * The filters of a list on a phone: one button with the number in use, so that the list itself
 * starts near the top. A choice takes effect at once; "Show results" only closes the sheet.
 */
export function PhoneFilters({ count, onClear, children }: PhoneFiltersProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <SlidersHorizontal className="size-5" aria-hidden="true" />
        {count > 0 ? t('filters.openCount', { number: count }) : t('filters.open')}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('filters.open')}
        dirty={false}
        footer={
          <>
            <Button variant="secondary" disabled={count === 0} onClick={onClear}>
              {t('filters.clear')}
            </Button>
            <Button onClick={() => setOpen(false)}>{t('filters.apply')}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">{children}</div>
      </Modal>
    </>
  )
}
