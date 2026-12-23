import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/cn'

/**
 * Grey bars where the content of a block will be, so that the page does not jump when it comes.
 * Only after 200 ms: most answers are faster, and a flash of grey is worse than nothing.
 */
export function Skeleton({ className }: { className?: string }) {
  const { t } = useTranslation()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 200)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div
      role="status"
      aria-label={t('common.loading')}
      className={cn('flex flex-col gap-3', className)}
    >
      {slow && (
        <>
          <span className="h-4 w-2/5 animate-pulse rounded bg-neutral-soft" />
          <span className="min-h-8 w-full flex-1 animate-pulse rounded-lg bg-neutral-soft" />
        </>
      )}
    </div>
  )
}
