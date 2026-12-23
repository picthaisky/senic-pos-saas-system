import { type CDPSession, expect, type Locator, type Page } from '@playwright/test'

// Items of src/mocks/mock-data.ts.
export const WATER = { name: 'น้ำดื่ม 600 มล.', barcode: '8850000000001' } // ฿10
export const COFFEE = { name: 'กาแฟกระป๋อง', barcode: '8850000000002' } // ฿18
export const TEA = { name: 'ชาเขียวขวด', barcode: '8850000000003' } // ฿25
export const SOLD_OUT = { name: 'ช็อกโกแลตแท่ง', barcode: '8850000000009' }

type Role = 'owner' | 'admin' | 'cashier' | 'viewer'

/** The mock takes the role from the first part of the e-mail address. */
export async function signIn(page: Page, role: Role = 'owner') {
  await page.goto('/')
  await page.getByLabel(/^รหัสร้าน/).fill('demo')
  await page.getByLabel('อีเมล').fill(`${role}@example.com`)
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill('password1')
  await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click()
  await expect(page.getByRole('button', { name: 'เมนูผู้ใช้งาน' })).toBeVisible()
}

/** Signs in and waits until the till has its items. */
export async function openTill(page: Page, role: Role = 'cashier') {
  await signIn(page, role)
  // A cashier has no other page, and lands on it.
  if (role !== 'cashier') await page.getByRole('link', { name: 'ขายหน้าร้าน' }).first().click()
  await expect(card(page, WATER.name)).toBeVisible()
}

export const tillBox = (page: Page) => page.getByRole('textbox', { name: 'สแกนบาร์โค้ดหรือค้นหาสินค้า' })
export const cart = (page: Page) => page.getByRole('region', { name: 'ตะกร้า' })
export const card = (page: Page, name: string) =>
  page.getByRole('main').getByRole('button', { name: new RegExp(`^${name}`) })
export const payment = (page: Page) => page.getByRole('dialog', { name: 'รับชำระเงิน' })
export const result = (page: Page) => page.getByRole('dialog', { name: 'บันทึกการขายแล้ว' })
export const record = (page: Page) => payment(page).getByRole('button', { name: /^บันทึกการขาย/ })

// Kept open: closing one also ends the "offline" of the page.
const scanners = new WeakMap<Page, CDPSession>()

/**
 * As a scanner does it: a key every 5 ms and Enter, wherever the focus is. The keys carry their
 * own times, as those of a device do. `keyboard.type` waits for the page after every key, and on
 * a busy machine that makes the pauses longer than any scanner's.
 */
export async function scan(page: Page, barcode: string) {
  const scanner = scanners.get(page) ?? (await page.context().newCDPSession(page))
  scanners.set(page, scanner)
  let timestamp = Date.now() / 1000
  const press = (key: string, keyCode: number, text: string) => {
    timestamp += 0.005
    const event = { key, text, windowsVirtualKeyCode: keyCode, timestamp }
    return [
      scanner.send('Input.dispatchKeyEvent', { type: 'keyDown', ...event }),
      scanner.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event, text: undefined }),
    ]
  }
  await Promise.all([
    ...[...barcode].flatMap((digit) => press(digit, digit.charCodeAt(0), digit)),
    ...press('Enter', 13, '\r'),
  ])
}

/** The amount to pay, in the cart. */
export const expectTotal = (page: Page, amount: string) =>
  expect(cart(page).locator('dl').last().getByText(amount, { exact: true })).toBeVisible()

export async function openPayment(page: Page) {
  await cart(page).getByRole('button', { name: 'ชำระเงิน' }).click()
  await expect(payment(page)).toBeVisible()
  await waitOutStrayTaps(page)
}

/** A step of the payment takes no tap on its buttons at first: it may belong to the step before. */
export const waitOutStrayTaps = (page: Page) => page.waitForTimeout(500)

/** Closes the result of a sale, which `dialog` shows. */
export async function startNextSale(dialog: Locator) {
  const button = dialog.getByRole('button', { name: 'ขายรายการใหม่' })
  await expect(button).toBeVisible()
  await waitOutStrayTaps(dialog.page())
  await button.click()
}
