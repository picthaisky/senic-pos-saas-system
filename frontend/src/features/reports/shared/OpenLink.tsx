import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

/** From a figure to the list behind it. */
export function OpenLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-9 items-center gap-0.5 rounded text-sm font-medium text-primary hover:underline pointer-coarse:min-h-11"
    >
      {children}
      <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
    </Link>
  )
}
