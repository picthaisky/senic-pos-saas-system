import { Circle, CircleCheck, CircleX, Clock, Info, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

export type BadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger'

// The icon says the same as the colour, for people who cannot tell the colours apart.
const tones: Record<BadgeTone, { className: string; icon: LucideIcon }> = {
  neutral: { className: 'bg-neutral-soft text-neutral', icon: Circle },
  primary: { className: 'bg-primary-soft text-primary', icon: Info },
  success: { className: 'bg-success-soft text-success', icon: CircleCheck },
  warning: { className: 'bg-warning-soft text-warning', icon: Clock },
  danger: { className: 'bg-danger-soft text-danger', icon: CircleX },
}

interface BadgeProps {
  tone?: BadgeTone
  /** Replaces the icon of the tone. `null` for a plain label that is no status, e.g. a category. */
  icon?: LucideIcon | null
  children: ReactNode
}

export function Badge({ tone = 'neutral', icon, children }: BadgeProps) {
  const Icon = icon === undefined ? tones[tone].icon : icon
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
        tones[tone].className,
      )}
    >
      {Icon && <Icon className="size-3.5 shrink-0" aria-hidden="true" />}
      {children}
    </span>
  )
}
