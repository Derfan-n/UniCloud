import type { Page } from '@playwright/test'
export async function shot(page: Page, name: string) {
  if (process.env.SHOTS) {
    await page.locator('.toast, .pending').first().waitFor({ state: 'detached', timeout: 15000 })
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: 'screenshots/' + name + '.png', animations: 'disabled' })
  }
}
