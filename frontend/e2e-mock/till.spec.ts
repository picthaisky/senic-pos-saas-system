import { expect, type Locator, type Page, test } from '@playwright/test'
import {
  card,
  cart,
  expectTotal,
  openPayment,
  openTill,
  payment,
  record,
  result,
  scan,
  signIn,
  SOLD_OUT,
  TEA,
  tillBox,
  startNextSale,
  waitOutStrayTaps,
  WATER,
} from './helpers'

test('sells for cash and shows the change', async ({ page }) => {
  await openTill(page)
  await scan(page, TEA.barcode)
  await scan(page, WATER.barcode)
  await expectTotal(page, '฿35.00')
  await openPayment(page)
  await payment(page).getByLabel('รับเงินมา (บาท) ไม่บังคับ').fill('100')
  await expect(payment(page).getByText('฿65.00')).toBeVisible()
  await record(page).click()
  await expect(result(page).getByText('฿65.00')).toBeVisible()
  await startNextSale(result(page))
  await expect(cart(page).getByText('ยังไม่มีสินค้าในตะกร้า')).toBeVisible()
})

test('gives no change for a sale by QR, also when cash was typed first', async ({ page }) => {
  await openTill(page)
  await scan(page, WATER.barcode)
  await openPayment(page)
  await payment(page).getByLabel('รับเงินมา (บาท) ไม่บังคับ').fill('100')
  await payment(page).getByText('QR Code', { exact: true }).click()
  await record(page).click()
  await expect(result(page).getByText('QR Code')).toBeVisible()
  await expect(result(page).getByText('เงินทอน')).toHaveCount(0)
})

test('finds an item by a part of its name, and says why a sold-out one is not added', async ({
  page,
}) => {
  await openTill(page)
  await tillBox(page).fill('ช็อก')
  await expect(card(page, WATER.name)).toHaveCount(0)
  // It says aria-disabled, which Playwright waits for; a cashier's tap does not.
  await card(page, SOLD_OUT.name).click({ force: true })
  await expect(page.getByText(`${SOLD_OUT.name} หมดในระบบ`)).toBeVisible()
  await expect(cart(page).getByText('ยังไม่มีสินค้าในตะกร้า')).toBeVisible()
})

test('goes on selling without the network, and sends the sale when it is back', async ({
  page,
  context,
}) => {
  await openTill(page)
  // The first sale loads what the dev server sends on demand; the built app has it on the device.
  await scan(page, WATER.barcode)
  await openPayment(page)
  await record(page).click()
  await startNextSale(result(page))

  await context.setOffline(true)
  await expect(page.getByText('ขายต่อได้ ระบบจะส่งรายการให้เมื่อกลับมาออนไลน์')).toBeVisible()
  await scan(page, TEA.barcode)
  await expectTotal(page, '฿25.00')
  await openPayment(page)
  await record(page).click()
  const kept = page.getByRole('dialog', { name: 'บันทึกการขายไว้ในเครื่องแล้ว' })
  await expect(kept).toBeVisible()
  await startNextSale(kept)
  await expect(page.getByRole('button', { name: /รอส่ง/ }).first()).toBeVisible()

  await context.setOffline(false)
  await expect(page.getByRole('button', { name: /รอส่ง/ })).toHaveCount(0)
})

test('on a phone the cart is a sheet over the items, and nothing is wider than the screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openTill(page)
  await card(page, WATER.name).click()
  await page.getByRole('button', { name: /^ตะกร้า 1 ชิ้น/ }).click()
  await expectTotal(page, '฿10.00')
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(wide).toBe(0)
  await openPayment(page)
  await expect(record(page)).toBeInViewport()
  await record(page).click()
  await expect(result(page)).toBeVisible()
})

test('a sale can be cancelled from its bill, after a question that says no money goes back', async ({
  page,
}) => {
  await openTill(page, 'owner')
  await scan(page, WATER.barcode)
  await openPayment(page)
  await record(page).click()
  await startNextSale(result(page))

  await page.getByRole('link', { name: 'ประวัติการขาย' }).click()
  await page
    .getByRole('button', { name: /^ดูรายละเอียด/ })
    .first()
    .click()
  await page.getByRole('button', { name: 'ยกเลิกบิล' }).click()
  await expect(page.getByText(/ระบบไม่ได้คืนเงินให้ลูกค้า/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'เก็บบิลไว้' })).toBeVisible()
  // Not without a reason: the focus goes to where it is asked for.
  const reason = page.getByLabel('เหตุผลที่ยกเลิก')
  await page.getByRole('button', { name: 'ยกเลิกบิล' }).last().click()
  await expect(reason).toBeFocused()
  await reason.fill('คิดเงินผิด')
  await page.getByRole('button', { name: 'ยกเลิกบิล' }).last().click()
  await expect(page.getByText(/^ยกเลิกบิล .+ แล้ว$/).first()).toBeVisible()
})

test('each role sees its own pages', async ({ page }) => {
  await signIn(page, 'cashier')
  const menu = page.getByRole('navigation', { name: 'เมนูหลัก' })
  // A cashier has the till only: no menu with one entry.
  await expect(tillBox(page)).toBeVisible()
  await expect(menu).toHaveCount(0)
  await page.getByRole('button', { name: 'เมนูผู้ใช้งาน' }).click()
  await page.getByRole('button', { name: 'ออกจากระบบ' }).click()
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบ' })).toBeVisible()

  await signIn(page, 'owner')
  await expect(menu.getByRole('link', { name: 'ผู้ใช้งาน' })).toBeVisible()
  await expect(menu.getByRole('link', { name: 'ตั้งค่าร้าน' })).toBeVisible()
})

test.describe('a double tap', () => {
  /** A point on a button, as a finger finds it: whatever is there by then gets the next tap. */
  async function pointOn(button: Locator, across = 0.5) {
    const { x, y, width, height } = (await button.boundingBox())!
    return [x + width * across, y + height / 2] as const
  }
  const at = (page: Page, [x, y]: readonly [number, number]) =>
    page.evaluate(
      ([x, y]) => {
        const there = document.elementFromPoint(x, y)
        return there?.closest('button')?.textContent ?? there?.tagName
      },
      [x, y] as const,
    )

  /**
   * Taps again as soon as the step with this title is there. Asked every frame: `waitFor` looks
   * at growing intervals, and half a second later it is not a double tap any more.
   */
  async function tapAgain(page: Page, spot: readonly [number, number], title: string) {
    await page.waitForFunction(
      (title) =>
        [...document.querySelectorAll('dialog[open] h2')].some((h2) => h2.textContent === title),
      title,
    )
    await page.mouse.click(...spot)
  }

  test('on the button that records does not close the result with the change', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openTill(page)
    await card(page, WATER.name).click()
    await page.getByRole('button', { name: /^ตะกร้า 1 ชิ้น/ }).click()
    await openPayment(page)
    await payment(page).getByLabel('รับเงินมา (บาท) ไม่บังคับ').fill('100')

    const spot = await pointOn(record(page))
    await page.mouse.click(...spot)
    await tapAgain(page, spot, 'บันทึกการขายแล้ว')
    // Or this shows nothing.
    expect(await at(page, spot)).toBe('ขายรายการใหม่')
    await page.waitForTimeout(300)
    await expect(result(page).getByText('฿90.00')).toBeVisible()

    await startNextSale(result(page))
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('on "pay" does not record the sale on a phone on its side', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 })
    await openTill(page)
    await card(page, WATER.name).click()
    const pay = cart(page).getByRole('button', { name: 'ชำระเงิน' })
    await expect(pay).toBeEnabled()

    const spot = await pointOn(pay, 0.1)
    await page.mouse.click(...spot)
    await tapAgain(page, spot, 'รับชำระเงิน')
    expect(await at(page, spot)).toMatch(/^บันทึกการขาย/)
    await page.waitForTimeout(300)
    await expect(record(page)).toBeEnabled()
    // Nor does it leave the focus there, for the Enter of the next scan.
    await expect(record(page)).not.toBeFocused()

    await waitOutStrayTaps(page)
    await record(page).click()
    await expect(result(page)).toBeVisible()
  })

  test('on "pay" does not close the payment on a tablet', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    await openTill(page)
    await card(page, WATER.name).click()
    const pay = cart(page).getByRole('button', { name: 'ชำระเงิน' })
    await expect(pay).toBeEnabled()

    const spot = await pointOn(pay)
    await page.mouse.click(...spot)
    await tapAgain(page, spot, 'รับชำระเงิน')
    expect(await at(page, spot)).toBe('DIALOG')
    await page.waitForTimeout(300)
    await expect(payment(page)).toBeVisible()
  })
})
