import { Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button, Card } from '@/components/ui'
import { useAuthStore } from '@/stores/auth'
import { toast } from '@/stores/toast'
import { useLoginCode } from '../api'

/**
 * What the shop's people type to sign in to it, to pass on to new staff. A shop that has no
 * code yet signs in with its tenant id, so that is shown instead.
 */
export function ShopCodeCard() {
  const { t } = useTranslation()
  const tenantId = useAuthStore((state) => state.user?.tenantId)
  const loginCode = useLoginCode()
  // While it cannot be loaded (offline, say) nothing is shown: the tenant id in its place
  // would look like the code had changed.
  if (!loginCode.isSuccess) return null
  const shown = loginCode.data.loginCode ?? tenantId ?? ''

  async function copy() {
    try {
      // Not there on a page without https; the code can then still be selected by hand.
      await navigator.clipboard.writeText(shown)
      toast.success(t('settings.shopCodeCopied'))
    } catch {
      toast.error(t('settings.shopCodeNotCopied'))
    }
  }

  return (
    <Card title={t('settings.shopCode')} className="mb-4 max-w-3xl">
      <div className="flex flex-wrap items-center gap-3">
        <code className="text-xl font-semibold break-all select-all">{shown}</code>
        <Button variant="secondary" size="sm" onClick={() => void copy()}>
          <Copy className="size-4" aria-hidden="true" />
          {t('settings.copyShopCode')}
        </Button>
      </div>
      <p className="mt-2 text-sm text-muted">{t('settings.shopCodeHint')}</p>
    </Card>
  )
}
