import { defineConfig, devices } from '@playwright/test'

// The till and the main pages in a real browser, against the mock API of src/mocks. Nothing to
// start and nothing to sign up for: `npm run e2e:mock` starts its own dev server and stops it.
//
// These show what jsdom can not: the focus, a scanner's keys, sizes and scrolling. What the
// server does with a sale is in e2e/, against a real stack.
const PORT = 5198

export default defineConfig({
  testDir: './e2e-mock',
  outputDir: './test-results/mock',
  workers: process.env.CI ? 2 : 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx vite --host 127.0.0.1 --port ${PORT} --strictPort`,
    env: { VITE_USE_MOCKS: 'true' },
    url: `http://127.0.0.1:${PORT}`,
    timeout: 120_000,
    reuseExistingServer: false,
  },
})
