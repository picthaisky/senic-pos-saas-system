import { useEffect } from 'react'
import { startNextSale, useTillStore } from './till-store'
import { focusSearch, useTillUi } from './till-ui'

interface TillKeys {
  /** F9 on the page. */
  openPayment: () => void
  /** F9 in the payment step. */
  record: () => void
}

/**
 * F2 search, F8 customer, F9 pay and then record. No Enter anywhere: a scanner ends with it.
 * With a dialog open the keys do nothing, except the ones that belong to it.
 */
export function useTillKeys({ openPayment, record }: TillKeys) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!['F2', 'F8', 'F9'].includes(event.key)) return
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
      event.preventDefault()
      // A key held down repeats: F9 must not open the payment and record the sale in one press.
      if (event.repeat) return
      const { phase } = useTillStore.getState()
      const dialogs = document.querySelectorAll('dialog[open]').length

      if (event.key === 'F9') {
        if (dialogs === 0) openPayment()
        // One dialog: the payment itself, and no question on top of it.
        else if (phase === 'paying' && dialogs === 1) record()
        return
      }
      if (phase === 'done') startNextSale()
      else if (dialogs > 0) return
      if (event.key === 'F2') focusSearch()
      else useTillUi.setState({ choosingCustomer: true })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [openPayment, record])
}
