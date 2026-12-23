import { CircleAlert, Clock, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

const tones = {
  danger: 'bg-danger-soft text-danger',
  warning: 'bg-warning-soft text-warning',
  neutral: 'bg-neutral-soft text-neutral',
}

interface NoticeProps {
  /** `danger` interrupts a screen reader; the others wait for their turn. */
  tone: keyof typeof tones
  icon?: LucideIcon
  children: ReactNode
}

/** A message that belongs to the whole page: why something failed, or why one is here. */
export function Notice({ tone, icon, children }: NoticeProps) {
  const Icon = icon ?? (tone === 'neutral' ? Clock : CircleAlert)
  return (
    <p
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn('flex items-start gap-2.5 rounded-lg px-3 py-2.5 text-sm', tones[tone])}
    >
      <Icon className="mt-0.5 size-4.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  )
}
