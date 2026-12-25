import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui'
import { installApp, useCanInstall } from './install'
import { installPlaceOf, isPhoneOrTablet } from './place'

/**
 * On the sign-in page of a phone. Whoever installs first signs in only once: on an iPhone the app
 * does not know the session of the browser. A link in LINE leads here too, to be opened outside.
 */
export function InstallLink() {
  const { t } = useTranslation()
  const canInstall = useCanInstall()
  if (!canInstall || !isPhoneOrTablet(installPlaceOf(navigator))) return null
  return (
    <Button variant="ghost" className="mt-3 self-center" onClick={() => void installApp()}>
      <Download className="size-5" aria-hidden="true" />
      {t('pwa.install')}
    </Button>
  )
}
