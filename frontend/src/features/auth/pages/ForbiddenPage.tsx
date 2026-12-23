import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { HOME_PATH } from '@/app/navigation'
import { LazyLockedIllustration } from '@/components/illustrations/lazy'

export function ForbiddenPage() {
  const { t } = useTranslation()
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center">
      <LazyLockedIllustration />
      <h1 className="text-xl font-semibold">{t('forbidden.title')}</h1>
      <p className="text-muted">{t('forbidden.message')}</p>
      <Link
        to={HOME_PATH}
        className="flex min-h-11 items-center rounded-lg px-4 font-medium text-primary hover:underline"
      >
        {t('forbidden.back')}
      </Link>
    </div>
  )
}
