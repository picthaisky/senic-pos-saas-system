import { create } from 'zustand'
import { SCAN_FIELD } from './scan/scan-capture'
import { useTillStore } from './till-store'

// Which parts of the selling screen are open. Where the sale itself is, is in till-store.ts.

interface TillUi {
  /** The cart sheet. Phones only: everywhere else the cart is always in view. */
  cartOpen: boolean
  choosingCustomer: boolean
  /** The dialog of a bill without an answer was closed; the cart then says what is the matter. */
  lookedAway: boolean
}

const closed: TillUi = { cartOpen: false, choosingCustomer: false, lookedAway: false }

export const useTillUi = create<TillUi>(() => closed)

export const closeTillUi = () => useTillUi.setState(closed)

/** Whether the payment covers the page. Notices then belong in it. */
export function usePaymentOpen(): boolean {
  const phase = useTillStore((state) => state.phase)
  const lookedAway = useTillUi((state) => state.lookedAway)
  return phase !== 'selling' && !(phase === 'unanswered' && lookedAway)
}

/**
 * Whether the main pointer is a mouse. Only then is the search box given the focus unasked: on a
 * touch screen that opens the keyboard over half of the products. True where the browser cannot
 * say, such as the unit tests.
 */
export const hasMouse = () => window.matchMedia?.('(pointer: fine)').matches ?? true

const [SCAN_ATTRIBUTE] = Object.keys(SCAN_FIELD)

/** Puts the cursor into the search and scan box, with its text selected: typing replaces it. */
export function focusSearch() {
  const box = document.querySelector<HTMLInputElement>(`input[${SCAN_ATTRIBUTE}]`)
  box?.focus()
  box?.select()
}
