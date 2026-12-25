import { expect, type Page, test } from '@playwright/test'
import { signIn } from './helpers'

// Pages at the widths they are made for: a phone, a tablet upright and on its side, a screen.

const WIDTHS = [390, 768, 1024, 1440]
/** What a support session finds in the menu: everything but the till. */
const PAGES = [
  'แดชบอร์ด',
  'ประวัติการขาย',
  'รายงาน',
  'สินค้าคงคลัง',
  'ลูกค้า',
  'ผู้ใช้งาน',
  'ประวัติการแก้ไข',
  'ตั้งค่าร้าน',
  'แพ็กเกจของร้าน',
]

/** What can be scrolled sideways, in words. Rows of chips are made for it. */
const sideways = (page: Page) =>
  page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll<HTMLElement>('body *')]
      .filter((element) => {
        const { overflowX } = getComputedStyle(element)
        const scrolls = element === document.documentElement || /auto|scroll/.test(overflowX)
        return scrolls && element.scrollWidth > element.clientWidth && element.clientWidth > 0
      })
      .filter((element) => !element.matches('[role="group"]'))
      .map((element) => `${element.tagName} ${element.className}`),
  )

async function openPage(page: Page, name: string) {
  const link = page.getByRole('link', { name, exact: true }).first()
  // On a phone the less used pages are behind the menu.
  if (!(await link.isVisible()))
    await page.getByRole('button', { name: 'เปิดเมนู', exact: true }).click()
  await link.click()
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
  await page.waitForLoadState('networkidle')
}

for (const width of WIDTHS) {
  test(`the support team sees every page at ${width} px, and none scrolls sideways`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width < 700 ? 844 : 900 })
    await page.goto('/auth/support#token=anything')
    await expect(page.getByRole('heading', { level: 1, name: PAGES[0] })).toBeVisible()
    for (const name of PAGES) {
      await openPage(page, name)
      // What a session of the provider must always say about itself.
      await expect(page.getByText(/จากผู้ให้บริการกำลังเข้าดูร้านนี้/).first()).toBeVisible()
      expect(await sideways(page), name).toEqual([])
    }
    await expect(page.getByRole('link', { name: 'ขายหน้าร้าน' })).toHaveCount(0)
  })

  test(`the dialogs of an owner fit at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 700 ? 844 : 900 })
    await signIn(page, 'owner')
    await page.getByRole('button', { name: 'เมนูผู้ใช้งาน' }).click()
    await page.getByRole('button', { name: 'ยอดขายของฉันวันนี้' }).click()
    const own = page.getByRole('dialog', { name: 'ยอดขายของฉันวันนี้' })
    await expect(own.getByText('ยอดตามบิลที่บันทึก')).toBeVisible()
    expect(await sideways(page)).toEqual([])
    await own.getByRole('button', { name: 'ปิด' }).last().click()

    await openPage(page, 'ประวัติการขาย')
    await page.getByRole('button', { name: 'บิลออฟไลน์ที่ทิ้ง' }).click()
    await expect(page.getByRole('dialog', { name: 'บิลออฟไลน์ที่ทิ้ง' })).toBeVisible()
    expect(await sideways(page)).toEqual([])
  })
}
