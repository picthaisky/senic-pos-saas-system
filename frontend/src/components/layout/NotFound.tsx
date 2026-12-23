import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { HOME_PATH } from '@/app/navigation'
import { LazyNotFoundIllustration } from '@/components/illustrations/lazy'

/** An address without a page. Inside the shell, so that the menu is there to go on with. */
export function NotFound() {
  const { t } = useTranslation()
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center">
      <LazyNotFoundIllustration />
      <h1 className="text-xl font-semibold">{t('notFound.title')}</h1>
      <p className="text-muted">{t('notFound.message')}</p>
      <Link
        to={HOME_PATH}
        className="flex min-h-11 items-center font-medium text-primary hover:underline"
      >
        {t('forbidden.back')}
      </Link>
    </div>
  )
}
