import { CloudUpload, Download, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui'
import { useOrderQueue } from '@/features/pos/offline/queue'
import { toast } from '@/stores/toast'
import guide from './guide.json'
import { useGuideText } from './guide-text'
import { answerSuggestion, installApp } from './install'

/** `beforeSelling`: on a device where sales made without internet would be left behind. */
export function InstallCard({ beforeSelling }: { beforeSelling: boolean }) {
  const { t } = useTranslation()
  const text = useGuideText()
  const waiting = useOrderQueue((state) => state.orders.length)
  const sendFirst = beforeSelling && waiting > 0

  return (
    <div className="relative mb-3 flex min-h-40 flex-col items-start gap-2 rounded-tile border border-border bg-primary-soft p-4 sm:min-h-0">
      <h2 className="pr-10 font-semibold">
        {sendFirst
          ? t('install.waiting.title')
          : beforeSelling
            ? t('install.beforeSelling.title')
            : text(guide.texts.title)}
      </h2>
      <p className="text-sm">
        {sendFirst
          ? t('install.waiting.body', { count: waiting })
          : beforeSelling
            ? t('install.beforeSelling.body')
            : text(guide.texts.why)}
      </p>
      {sendFirst ? (
        <Button className="mt-auto" onClick={() => useOrderQueue.setState({ listOpen: true })}>
          <CloudUpload className="size-5" aria-hidden="true" />
          {t('install.waiting.show')}
        </Button>
      ) : (
        <>
          <Button className="mt-auto" onClick={() => void installApp()}>
            <Download className="size-5" aria-hidden="true" />
            {t('pwa.install')}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="absolute top-1 right-1"
            aria-label={t('common.close')}
            onClick={() => {
              answerSuggestion()
              toast.info(t('install.later'))
            }}
          >
            <X className="size-5" aria-hidden="true" />
          </Button>
        </>
      )}
    </div>
  )
}
