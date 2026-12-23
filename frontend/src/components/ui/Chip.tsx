import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Whether this choice is the one in use. */
  pressed: boolean
  /** 36 px where a mouse is used. Management pages only, never on the till. */
  compact?: boolean
}

/** One choice of a short list that filters what is shown: a category, a period, a view. */
export function Chip({ pressed, compact, className, children, ...props }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cn(
        'inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-4 text-sm font-medium whitespace-nowrap transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        compact ? 'h-9 pointer-coarse:h-11' : 'h-11',
        pressed
          ? 'border-primary bg-primary text-primary-fg'
          : 'border-border-strong bg-surface text-fg hover:bg-surface-hover',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}

interface ChipGroupProps {
  /** What the choices are about, for screen readers, e.g. "Product categories". */
  label: string
  /** One line that scrolls sideways, instead of several lines. */
  scroll?: boolean
  children: ReactNode
}

export function ChipGroup({ label, scroll, children }: ChipGroupProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'flex gap-2',
        // The padding leaves room for the focus ring, which the scroll box would cut off.
        scroll ? '-m-1 overflow-x-auto p-1 [scrollbar-width:none]' : 'flex-wrap',
      )}
    >
      {children}
    </div>
  )
}
