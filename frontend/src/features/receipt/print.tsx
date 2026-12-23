import { FileDown, Printer } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui'
import type { Order } from '@/features/pos/types'
import { DEFAULT_SHOP_SETTINGS, useShopSettings } from '@/features/shop/api'
import { api, errorMessage } from '@/lib/api'
import { saveFile } from '@/lib/export-csv'
import { useNetworkStore } from '@/stores/network'
import { toast } from '@/stores/toast'
import { printReceipt, usePrintJob } from './print-job'
import { Receipt } from './Receipt'

// Printing goes through the browser's own print dialog, which also offers "Save as PDF".
// The receipt is rendered next to the app, outside #root; the print stylesheet
// (styles/index.css) hides the app and shows only the receipt.

/** Mounted once, in the app layout. Renders the receipt being printed, if any. */
export function ReceiptPrintHost() {
  const order = usePrintJob((state) => state.order)
  const shop = useShopSettings().data ?? DEFAULT_SHOP_SETTINGS

  useEffect(() => {
    if (!order) return
    const done = () => usePrintJob.setState({ order: null })
    window.addEventListener('afterprint', done, { once: true })
    // The receipt is in the document by now: effects run after the commit.
    window.print()
    return () => window.removeEventListener('afterprint', done)
  }, [order])

  return order
    ? createPortal(
        <div className="receipt-print">
          <Receipt order={order} shop={shop} />
        </div>,
        document.body,
      )
    : null
}

export function PrintReceiptButton({ order }: { order: Order }) {
  const { t } = useTranslation()
  return (
    <Button variant="secondary" onClick={() => printReceipt(order)}>
      <Printer className="size-5" />
      {t('receipt.print')}
    </Button>
  )
}

/**
 * Saves the receipt as a PDF drawn by the server (GET /orders/{id}/receipt): the same file on
 * every device, to send to a customer or keep. Only for a bill the server has, so not while
 * offline; printing above works either way.
 */
export function ReceiptPdfButton({
  order,
  label,
}: {
  order: Pick<Order, 'id' | 'orderNumber'>
  /** For a row of a list: the button is only its icon, and this is its name. */
  label?: string
}) {
  const { t } = useTranslation()
  const online = useNetworkStore((state) => state.online)
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      const { data } = await api.get<Blob>(`/orders/${order.id}/receipt`, { responseType: 'blob' })
      saveFile(`receipt-${order.orderNumber}.pdf`, data)
    } catch (error) {
      toast.error(errorMessage(error, t('receipt.pdfFailed')))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Button
      variant={label ? 'ghost' : 'secondary'}
      size={label ? 'icon-sm' : undefined}
      aria-label={label}
      title={label}
      loading={saving}
      disabled={!online}
      onClick={() => void save()}
    >
      {!saving && <FileDown className="size-5" />}
      {!label && t('receipt.pdf')}
    </Button>
  )
}
