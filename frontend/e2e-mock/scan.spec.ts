import { expect, test } from '@playwright/test'
import {
  card,
  cart,
  COFFEE,
  expectTotal,
  openPayment,
  openTill,
  payment,
  record,
  result,
  scan,
  tillBox,
  WATER,
  startNextSale,
} from './helpers'

// A scanner is a keyboard that ends with Enter. Wherever the focus is, a scan must put the item
// in the cart or say that it did not: never press the button that has the focus.

test.beforeEach(({ page }) => openTill(page))

test('after a tap on a card', async ({ page }) => {
  await card(page, WATER.name).click()
  await expectTotal(page, '฿10.00')
  await scan(page, COFFEE.barcode)
  await expectTotal(page, '฿28.00')
})

test('after "+" in the cart', async ({ page }) => {
  await scan(page, WATER.barcode)
  await expectTotal(page, '฿10.00')
  await cart(page)
    .getByRole('button', { name: `เพิ่มจำนวน ${WATER.name}` })
    .click()
  await expectTotal(page, '฿20.00')
  await scan(page, COFFEE.barcode)
  await expectTotal(page, '฿38.00')
})

test('in a discount field: the barcode does not become the discount', async ({ page }) => {
  await scan(page, COFFEE.barcode)
  await cart(page)
    .getByRole('button', { name: `ใส่ส่วนลดให้ ${COFFEE.name}` })
    .click()
  await cart(page).getByLabel(`ส่วนลดของ ${COFFEE.name} (บาท)`).fill('3')
  await expectTotal(page, '฿15.00')
  await scan(page, WATER.barcode)
  await expectTotal(page, '฿25.00')
})

test('on the button that takes the payment: it does not open the payment', async ({ page }) => {
  await scan(page, WATER.barcode)
  await expectTotal(page, '฿10.00')
  await cart(page).getByRole('button', { name: 'ชำระเงิน' }).focus()
  await scan(page, COFFEE.barcode)
  await expectTotal(page, '฿28.00')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('on the list of payment methods: refused, the method stays, nothing is recorded', async ({
  page,
}) => {
  await scan(page, WATER.barcode)
  await expectTotal(page, '฿10.00')
  await openPayment(page)
  const transfer = payment(page).getByRole('radio', { name: 'โอนเงิน' })
  await payment(page).getByText('โอนเงิน', { exact: true }).click()
  await expect(transfer).toBeChecked()
  await scan(page, COFFEE.barcode)
  await expect(page.getByText(`สแกน ${COFFEE.barcode} แล้วแต่ไม่ได้เพิ่มลงบิล`)).toBeVisible()
  await expect(payment(page)).toBeVisible()
  await expect(transfer).toBeChecked()
  await expect(record(page)).toContainText('฿10.00')
})

test('in the field for the cash received: it does not become the cash', async ({ page }) => {
  await scan(page, WATER.barcode)
  await openPayment(page)
  await payment(page).getByLabel('รับเงินมา (บาท) ไม่บังคับ').fill('20')
  await scan(page, COFFEE.barcode)
  await expect(payment(page).getByLabel('รับเงินมา (บาท) ไม่บังคับ')).toHaveValue('20')
  await expect(record(page)).toContainText('฿10.00')
})

test('in the result: it starts the next bill', async ({ page }) => {
  await scan(page, WATER.barcode)
  await openPayment(page)
  await record(page).click()
  await expect(result(page)).toBeVisible()
  await scan(page, COFFEE.barcode)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expectTotal(page, '฿18.00')
})

test('after the result was closed', async ({ page }) => {
  await scan(page, WATER.barcode)
  await openPayment(page)
  await record(page).click()
  await startNextSale(result(page))
  await expect(result(page)).toHaveCount(0)
  await scan(page, COFFEE.barcode)
  await expectTotal(page, '฿18.00')
})

test('after an unknown code: a notice that stays, and the next scan works', async ({ page }) => {
  await scan(page, '9999999999999')
  const notice = page.getByText('ไม่พบบาร์โค้ด 9999999999999')
  await expect(notice).toBeVisible()
  await scan(page, WATER.barcode)
  await expectTotal(page, '฿10.00')
  await expect(notice).toBeVisible()
  await expect(tillBox(page)).toHaveValue('')
})

test('ten scans in a row, none lost and none doubled', async ({ page }) => {
  for (let n = 0; n < 5; n++) {
    await scan(page, WATER.barcode)
    await scan(page, COFFEE.barcode)
  }
  await expectTotal(page, '฿140.00')
})
