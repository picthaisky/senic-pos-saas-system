import { RefreshCw, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useRouteError } from 'react-router'
import { Button } from '@/components/ui'

/**
 * Shown when a page fails while it is being drawn or loaded, in place of the router's own
 * screen, which is written for developers. The sales waiting on the device are not touched by
 * a reload: they are kept outside the page.
 */
export function RouteError() {
  const { t } = useTranslation()
  const error = useRouteError()
  const detail = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  // A page file that is gone means a new version was deployed while this tab was open.
  const outdated =
    /dynamically imported module|Importing a module script failed|Failed to fetch/i.test(detail)

  return (
    <div
      role="alert"
      className="flex min-w-0 flex-1 flex-col items-center justify-center gap-4 p-6 text-center"
    >
      <TriangleAlert className="size-12 text-warning" aria-hidden="true" />
      <h1 className="text-xl font-semibold">{t('routeError.title')}</h1>
      <p className="max-w-md text-muted">
        {t(outdated ? 'routeError.outdated' : 'routeError.message')}
      </p>
      <Button onClick={() => window.location.reload()}>
        <RefreshCw className="size-5" aria-hidden="true" />
        {t('routeError.reload')}
      </Button>
      {detail && (
        // Someone has to read it out to an administrator: all of it, also on a phone.
        <p className="w-full max-w-md text-xs [overflow-wrap:anywhere] text-muted">
          {t('routeError.detail')} <code>{detail}</code>
        </p>
      )}
    </div>
  )
}
