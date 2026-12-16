import { defineConfig } from '@playwright/test'
const baseURL = process.env.TEST_URL || 'http://127.0.0.1:5173'
export default defineConfig({
  testDir: 'tests',
  timeout: 60000,
  expect: { timeout: 10000 },
  workers: 1,
  use: {
    baseURL,
    channel: process.env.CHROME_CHANNEL || 'chrome',
    viewport: { width: 1440, height: 940 },
    locale: 'ru-RU',
    screenshot: 'only-on-failure',
  },
  webServer: process.env.TEST_URL
    ? undefined
    : { command: 'npm run dev -- --host 127.0.0.1', url: baseURL, reuseExistingServer: false },
})
