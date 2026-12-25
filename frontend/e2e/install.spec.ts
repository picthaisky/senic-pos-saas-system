import { expect, test } from '@playwright/test'

// The whole Chrome: the small one for tests always answers that there is nothing wrong.
test.use({ channel: 'chromium' })

test('Chrome finds nothing that keeps the app from being installed', async ({ page }) => {
  await page.goto('/')
  const chrome = await page.context().newCDPSession(page)
  expect((await chrome.send('Page.getAppManifest')).errors).toEqual([])
  const { installabilityErrors } = await chrome.send('Page.getInstallabilityErrors')
  // In a private window, as every test has one, nothing can be installed. That it is said shows
  // that Chrome did look.
  expect(installabilityErrors.map(({ errorId }) => errorId)).toEqual(['in-incognito'])
})
