import { devices, expect, type Page, test } from '@playwright/test'
import { card, openPayment, openTill, signIn, WATER } from './helpers'

// The installed app on an iPhone, where the clock and the home bar lie over the page and a field
// with small letters makes the page zoom in when it is tapped.
const { userAgent, isMobile, hasTouch } = devices['iPhone 15']
const UPRIGHT = { width: 393, height: 852, top: 59, bottom: 34, side: 0 }
const ON_ITS_SIDE = { width: 852, height: 393, top: 0, bottom: 21, side: 59 }

test.use({ userAgent, isMobile, hasTouch })
test.describe.configure({ mode: 'parallel' })

/** Turns the page into one on such a phone. `inside`: the part that is open over the page, when it is not a dialog. */
async function hold(page: Page, { width, height, top, bottom, side }: typeof UPRIGHT) {
  await page.setViewportSize({ width, height })
  const cdp = await page.context().newCDPSession(page)
  const insets = { top, bottom, left: side, right: side }
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets })
  return async (inside = '') => {
    // What is still coming up is not where it will be.
    await page.evaluate(() =>
      Promise.allSettled(
        document
          .getAnimations()
          .filter((motion) => motion.effect?.getComputedTiming().endTime !== Infinity)
          .map((motion) => motion.finished),
      ),
    )
    return page.evaluate(findFaults, { ...insets, inside })
  }
}

/**
 * What cannot be pressed as it should: under the clock, the home bar, the camera or a bar of the app, or a
 * field that zooms. Every control is first brought to the middle of the screen, as far as a finger can.
 */
function findFaults(edge: {
  top: number
  bottom: number
  left: number
  right: number
  inside: string
}) {
  const faults: string[] = []
  const page = document.scrollingElement!
  // A dialog may stay in the page while it is closed.
  const open = [...document.querySelectorAll('[role="dialog"], dialog[open]')].filter((dialog) =>
    dialog.checkVisibility({ visibilityProperty: true }),
  )
  const root = (edge.inside ? document.querySelector(edge.inside) : open.at(-1)) ?? document
  let judged = 0
  for (const element of root.querySelectorAll<HTMLElement>(
    'a[href]:not([href^="#"]), button, input, select, textarea, summary, [role="button"]',
  )) {
    // Not drawn, or only for a screen reader.
    if (
      !element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
      getComputedStyle(element).clipPath !== 'none'
    )
      continue
    judged++
    const around: [Element, number, number][] = []
    for (let item = element.parentElement; item; item = item.parentElement)
      around.push([item, item.scrollLeft, item.scrollTop])
    const scroll = (item: Element, left: number, top: number) =>
      item.scrollTo({ left, top, behavior: 'instant' })
    element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    // A finger cannot scroll what is only cut off.
    for (const [item, left, top] of around) {
      const { overflowX, overflowY } = getComputedStyle(item)
      if (item !== page)
        scroll(
          item,
          /auto|scroll/.test(overflowX) ? item.scrollLeft : left,
          /auto|scroll/.test(overflowY) ? item.scrollTop : top,
        )
    }
    const box = element.getBoundingClientRect()
    const name = element.getAttribute('aria-label') ?? (element.textContent?.trim() || element.id)
    const shown = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    if (!shown) faults.push(`outside the screen: ${name}`)
    // The label of an empty field may lie over it, and leads to it.
    else if (
      !element.contains(shown) &&
      !shown.contains(element) &&
      shown.closest('label')?.control !== element
    )
      faults.push(`behind something else: ${name}`)
    else {
      const fits = box.height <= innerHeight - edge.top - edge.bottom
      if (fits && box.top < edge.top) faults.push(`under the clock: ${name}`)
      if (fits && box.bottom > innerHeight - edge.bottom) faults.push(`under the home bar: ${name}`)
      if (box.left < edge.left - 1) faults.push(`under the left edge: ${name}`)
      if (box.right > innerWidth - edge.right + 1) faults.push(`under the right edge: ${name}`)
    }
    if (element.matches('input:not([type=checkbox], [type=radio]), select, textarea')) {
      const letters = Number.parseFloat(getComputedStyle(element).fontSize)
      if (letters < 16) faults.push(`letters of ${letters}px make the page zoom in: ${name}`)
    }
    for (const [item, left, top] of around) scroll(item, left, top)
  }
  // A check that finds nothing to press has looked at the wrong part of the page.
  if (!judged) faults.push('nothing to press was found')
  if (page.scrollWidth > innerWidth + 1) faults.push(`the page is ${page.scrollWidth}px wide`)
  return faults
}

for (const [name, phone] of Object.entries({ UPRIGHT, ON_ITS_SIDE })) {
  test(`everything on the till can be pressed, ${name}`, async ({ page }) => {
    const faults = await hold(page, phone)
    await page.goto('/')
    await expect(page.getByLabel('อีเมล')).toBeVisible()
    expect.soft(await faults(), 'sign-in').toEqual([])
    await openTill(page, 'cashier')
    expect.soft(await faults(), 'till').toEqual([])
    await card(page, WATER.name).click()
    if (phone === UPRIGHT) await page.getByRole('button', { name: /^ตะกร้า/ }).click()
    expect.soft(await faults(), 'cart').toEqual([])
    await openPayment(page)
    expect.soft(await faults(), 'payment').toEqual([])
  })

  test(`everything on the other pages can be pressed, ${name}`, async ({ page }) => {
    const faults = await hold(page, phone)
    await signIn(page, 'owner')
    for (const path of ['dashboard', 'orders', 'inventory', 'customers', 'users', 'settings']) {
      await page.goto(`/${path}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(page.getByRole('status', { name: /กำลังโหลด/ })).toHaveCount(0)
      expect.soft(await faults(), path).toEqual([])
    }
    const user = page.getByRole('button', { name: 'เมนูผู้ใช้งาน' })
    await user.click()
    const menu = await user.getAttribute('aria-controls')
    expect.soft(await faults(`[id="${menu}"]`), 'the menu of the user').toEqual([])
  })
}
