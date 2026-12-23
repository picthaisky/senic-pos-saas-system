import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatCurrency } from '@/lib/format'
import { useCartStore } from '../cart-store'
import { useBill } from '../useBill'

/** Says what a tap or a scan did to the cart, for people who do not see it change. */
export function TillAnnouncer() {
  const { t } = useTranslation()
  const lines = useCartStore((state) => state.lines)
  const { totals, phase } = useBill()
  const [text, setText] = useState('')
  const before = useRef(lines)
  const total = formatCurrency(totals.total)

  useEffect(() => {
    if (lines === before.current) return
    const old = before.current
    before.current = lines
    // The end of a sale empties the cart, and the result dialog says so itself.
    if (phase !== 'selling') return
    const was = new Map(old.map((line) => [line.inventoryItemId, line.quantity]))
    const changed = lines.find((line) => line.quantity !== was.get(line.inventoryItemId))
    if (changed) {
      const { name, quantity } = changed
      const isMore = quantity > (was.get(changed.inventoryItemId) ?? 0)
      setText(t(isMore ? 'pos.bill.added' : 'pos.bill.changed', { name, quantity, total }))
      return
    }
    const removed = old.find(
      (line) => !lines.some((other) => other.inventoryItemId === line.inventoryItemId),
    )
    if (removed) setText(t('pos.bill.removed', { name: removed.name, total }))
  }, [lines, phase, t, total])

  return (
    <p role="status" className="sr-only">
      {text}
    </p>
  )
}
