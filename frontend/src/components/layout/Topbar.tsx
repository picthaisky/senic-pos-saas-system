import { Store } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useShopSettings } from '@/features/shop/api'
import { ShellActions } from './ShellActions'

/** Whose shop this is, and what concerns the person and this device. */
export function Topbar() {
  const { t } = useTranslation()
  const shopName = useShopSettings().data?.shopName || t('app.name')

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface px-4 md:h-16 [@media(max-height:30rem)]:h-12">
      <img src="/logo.svg" alt="" className="size-8 md:hidden" />
      <Store className="size-5 shrink-0 text-primary max-md:hidden" aria-hidden="true" />
      <p className="min-w-0 flex-1 truncate font-semibold" title={shopName}>
        {shopName}
      </p>
      <ShellActions inTopbar />
    </header>
  )
}
