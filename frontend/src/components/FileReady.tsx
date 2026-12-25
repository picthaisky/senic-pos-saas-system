import { Share } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button, Modal } from '@/components/ui'
import { shareFile, useReadyFile } from '@/lib/save-file'

/** Asks for the tap that an iPhone wants before it takes a file from the installed app. */
export function FileReady() {
  const { t } = useTranslation()
  const file = useReadyFile((state) => state.file)
  if (!file) return null
  const close = () => useReadyFile.setState({ file: null })
  return (
    <Modal
      open
      onClose={close}
      title={t('common.fileReady')}
      footer={
        <Button
          onClick={() => {
            close()
            void shareFile(file)
          }}
        >
          <Share className="size-5" aria-hidden="true" />
          {t('common.shareFile')}
        </Button>
      }
    >
      <p className="break-words">{file.name}</p>
    </Modal>
  )
}
