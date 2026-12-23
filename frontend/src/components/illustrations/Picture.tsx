import { type ReactElement, useState } from 'react'
import { cn } from '@/lib/cn'
import { night, paintStyle } from './iso'

export interface IllustrationProps {
  /** For another size than the 112 px height of an empty list. */
  className?: string
}

/** The frame of a small illustration. Decoration only: the text beside it says everything. */
export function Picture({
  draw,
  className = 'h-28',
}: IllustrationProps & { draw: () => ReactElement[] }) {
  const [shapes] = useState(draw)
  return (
    <svg
      viewBox="-80 -78 160 128"
      aria-hidden="true"
      focusable="false"
      style={paintStyle}
      className={cn('w-auto', night, className)}
    >
      <ellipse cx="0" cy="12" rx="74" ry="37" fill="var(--ground)" />
      {shapes}
    </svg>
  )
}
