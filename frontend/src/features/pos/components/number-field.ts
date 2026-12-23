import type { WheelEvent } from 'react'

/** Text of a number field: empty for zero, so the placeholder shows. */
export const amountText = (value: number) => (value > 0 ? String(value) : '')

/** The wheel scrolls the page; over a number field with the focus it would change the amount. */
export const leaveOnWheel = (event: WheelEvent<HTMLInputElement>) => event.currentTarget.blur()
