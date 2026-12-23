import type { ReactNode } from 'react'

interface EmptyStateProps {
  /** One sentence: what is missing and, if it helps, what to do about it. */
  title: string
  description?: string
  /** A picture or icon. Decoration only: the text must say everything. */
  illustration?: ReactNode
  /** The one useful next step, usually a Button. */
  action?: ReactNode
}

/** Shown in place of a list that has nothing in it. For a failed request use ErrorState. */
export function EmptyState({ title, description, illustration, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
      {illustration && (
        <div aria-hidden="true" className="text-muted">
          {illustration}
        </div>
      )}
      <p className="font-medium text-fg">{title}</p>
      {description && <p className="max-w-md text-sm text-muted">{description}</p>}
      {action && <div className="mt-1 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  )
}
