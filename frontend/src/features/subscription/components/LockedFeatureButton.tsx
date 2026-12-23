import { Lock } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePages } from '@/components/layout/shell'
import { NotInPlan } from '@/components/layout/NotInPlan'
import { Button, type ButtonProps, Modal } from '@/components/ui'

interface LockedFeatureButtonProps extends Pick<ButtonProps, 'size' | 'className'> {
  /** What the button does in a plan that has the feature. */
  label: string
}

/**
 * In place of a button whose feature the shop's plan leaves out: says so when pressed. Only for
 * those who may open the plan page; for anyone else there is nothing to do about it.
 */
export function LockedFeatureButton({ label, ...props }: LockedFeatureButtonProps) {
  const { t } = useTranslation()
  const mayChangePlan = usePages().some((page) => page.path === '/subscription')
  const [open, setOpen] = useState(false)
  if (!mayChangePlan) return null
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)} {...props}>
        <Lock className="size-5 text-muted" aria-hidden="true" />
        {label} <span className="sr-only">({t('plan.locked')})</span>
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={label} phone="center">
        {open && <NotInPlan />}
      </Modal>
    </>
  )
}
