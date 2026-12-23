import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import i18n from '@/i18n'

// What a cashier does at the till, for tests that need a sale and are about something else.

/** The one box for barcodes, names and SKUs. */
export const tillBox = () => screen.findByRole('textbox', { name: i18n.t('pos.grid.scanOrSearch') })

/** Scans a barcode into the box, as a scanner does: the digits, then Enter. */
export async function scan(code: string) {
  const input = await tillBox()
  fireEvent.change(input, { target: { value: code } })
  fireEvent.submit(input.closest('form')!)
}

/** The cart, to look inside it. */
export const cart = () =>
  within(screen.getByRole('region', { name: i18n.t('pos.cart'), hidden: true }))

/** Chooses who the bill is for, from the list of customers. */
export async function chooseCustomer(fullName: string) {
  fireEvent.click(cart().getByRole('button', { name: i18n.t('pos.bill.chooseCustomer') }))
  const picker = within(
    await screen.findByRole('dialog', { name: i18n.t('pos.bill.chooseCustomer') }),
  )
  fireEvent.change(picker.getByLabelText(i18n.t('pos.customers.search')), {
    target: { value: fullName },
  })
  fireEvent.click(await picker.findByRole('button', { name: new RegExp(fullName) }))
  await cart().findByText(fullName)
}

/**
 * Opens the payment step for what is in the cart. The button is off while the shop's settings
 * load and while a scan is being looked up.
 */
export async function openPayment() {
  const checkout = cart().getByRole('button', { name: i18n.t('pos.checkout') })
  await waitFor(() => {
    if (!checkout.isConnected || (checkout as HTMLButtonElement).disabled)
      throw new Error('The button to take the payment is off')
  })
  fireEvent.click(checkout)
  return within(await screen.findByRole('dialog', { name: i18n.t('pos.pay.title') }))
}

/** The button that records the sale, in the payment step. Its name holds the amount. */
export const recordButton = (step: Awaited<ReturnType<typeof openPayment>>) =>
  step.getByRole('button', {
    name: new RegExp(`^${i18n.t('pos.pay.record', { total: '' }).trim()}`),
  })

/** Records the sale of what is in the cart. Look for the result dialog with `findBy...`. */
export async function pay() {
  fireEvent.click(recordButton(await openPayment()))
}
