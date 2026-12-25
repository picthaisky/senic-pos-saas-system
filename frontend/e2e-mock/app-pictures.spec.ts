import { devices, expect, type Page, test } from '@playwright/test'
import {
  card,
  COFFEE,
  openPayment,
  openTill,
  record,
  result,
  startNextSale,
  TEA,
  WATER,
} from './helpers'

// The pictures of the app that a browser shows when it asks whether to install it (the
// `screenshots` of the manifest, vite.config.ts), and the one of docs/mobile-guide.th.md. Made
// again when the pages have changed:
//   APP_PICTURES=1 npx playwright test -c playwright.mock.config.ts app-pictures
test.skip(!process.env.APP_PICTURES, 'only on request: it writes into public/ and docs/')

const save = (name: string) => ({ path: `public/screenshots/${name}.png` })

// By day: the sales are of today, whenever the pictures are made.
test.beforeEach(({ page }) => page.clock.install({ time: '2026-12-24T15:30:00+07:00' }))

/** The page with its figures. The mock answers late and without a request to wait for. */
async function filled(page: Page, name: string) {
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  await expect(page.getByRole('main').getByText('฿').first()).toBeVisible()
  await expect(page.getByRole('status', { name: /กำลังโหลด/ })).toHaveCount(0)
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 })

  test('the till', async ({ page }) => {
    await openTill(page, 'cashier')
    for (const item of [WATER, COFFEE, TEA, WATER]) await card(page, item.name).click()
    await page.screenshot(save('till-phone'))
  })

  test('the dashboard and the sales', async ({ page }) => {
    await openTill(page, 'owner')
    for (const item of [WATER, COFFEE, TEA, COFFEE, TEA, TEA]) await card(page, item.name).click()
    await page.getByRole('button', { name: /^ตะกร้า/ }).click()
    await openPayment(page)
    await record(page).click()
    await startNextSale(result(page))
    await page.getByRole('link', { name: 'แดชบอร์ด' }).first().click()
    await filled(page, 'แดชบอร์ด')
    await page.screenshot(save('dashboard-phone'))
    await page.getByRole('link', { name: 'ประวัติการขาย' }).first().click()
    await filled(page, 'ประวัติการขาย')
    await page.screenshot(save('orders-phone'))
  })
})

test.describe('for the guide of the shops', () => {
  const { userAgent, isMobile, hasTouch } = devices['iPhone 15']
  test.use({ userAgent, isMobile, hasTouch, viewport: { width: 390, height: 760 } })
  test.use({ deviceScaleFactor: 2 })

  test('installing it on an iPhone', async ({ page }) => {
    await page.goto('/')
    const install = page.getByRole('button', { name: 'ติดตั้งแอป' })
    await install.scrollIntoViewIfNeeded()
    await page.getByText(/^โหมดจำลอง/).evaluate((hint) => hint.remove())
    const pictures = [await page.screenshot()]
    await install.click()
    await expect(page.getByRole('dialog')).toBeVisible()
    pictures.push(await page.screenshot())

    const [button, steps] = pictures.map((png) => png.toString('base64'))
    await page.setViewportSize({ width: 860, height: 800 })
    await page.setContent(
      `<body style="margin:0;display:flex;gap:40px;padding:20px;background:#e7e2da">
        <img width="390" height="760" style="border-radius:28px" src="data:image/png;base64,${button}">
        <img width="390" height="760" style="border-radius:28px" src="data:image/png;base64,${steps}">`,
    )
    await page.screenshot({ path: '../docs/images/install-iphone.png' })
  })
})

test.describe('on a tablet', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('the till', async ({ page }) => {
    await openTill(page, 'cashier')
    for (const item of [WATER, COFFEE, TEA, WATER]) await card(page, item.name).click()
    await page.screenshot(save('till-wide'))
  })
})
