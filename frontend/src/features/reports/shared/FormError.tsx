import { TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/cn'

/**
 * Why a form was not saved. Shown in the footer of its dialog, which never scrolls away: a toast
 * would lie behind the open dialog.
 */
export function FormError({ message, className }: { message: string | null; className?: string }) {
  if (!message) return null
  return (
    <p
      role="alert"
      className={cn(
        'flex basis-full items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger',
        className,
      )}
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </p>
  )
}
