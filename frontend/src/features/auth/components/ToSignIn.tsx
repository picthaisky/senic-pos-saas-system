import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { LOGIN_PATH } from '@/app/navigation'

/** The way on from a link that cannot be used. */
export function ToSignIn() {
  const { t } = useTranslation()
  return (
    <Link
      to={LOGIN_PATH}
      className="flex min-h-11 items-center justify-center self-center rounded-lg px-4 font-medium text-primary hover:underline"
    >
      {t('recovery.toSignIn')}
    </Link>
  )
}
