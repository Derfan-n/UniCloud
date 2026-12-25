import { expect, test, type Page } from '@playwright/test'
import { shot } from './helpers'

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' })

async function register(page: Page) {
  await button(page, 'Создать аккаунт').click()
  await page.getByLabel('Электронная почта').fill(crypto.randomUUID() + '@example.com')
  await page.locator('[name=password]').fill('browser-folders-test-1234')
  await button(page, 'Зарегистрироваться').click()
}
async function owner(page: Page) {
  await page.goto('/')
  await register(page)
  await button(page, 'Создать предмет').click()
  await page.getByLabel('Название', { exact: true }).fill('ИСИТ')
  await page.getByRole('dialog').getByRole('button', { name: 'Создать предмет' }).click()
  await expect(page.locator('h1')).toContainText('ИСИТ')
}
async function newFolder(page: Page, name: string) {
  await button(page, 'Новая папка').click()
  await page.getByLabel('Название папки').fill(name)
  await button(page, 'Создать папку').click()
  await expect(button(page, 'Открыть папку «' + name + '»')).toBeVisible()
}
async function add(page: Page, title: string) {
  await button(page, 'Добавить материал').click()
  await button(page, 'Заметка').click()
  await page.getByLabel('Название', { exact: true }).fill(title)
  await page.getByLabel('Текст заметки').fill('Синтетические материалы: ' + title)
  await button(page, 'Добавить').click()
  await expect(button(page, 'Открыть ' + title)).toBeVisible()
}
async function openFolder(page: Page, name: string) {
  await button(page, 'Открыть папку «' + name + '»').click()
  await expect(page.locator('h1')).toContainText(name)
}

test('Docker: после фильтрации удаляются только видимые выбранные материалы', async ({ page }) => {
  await owner(page)
  await add(page, 'Теория')
  await button(page, 'Добавить материал').click()
  await button(page, 'Заметка').click()
  await page.getByLabel('Название', { exact: true }).fill('Конспект')
  await page.getByLabel('Текст заметки').fill('Отдельный материал')
  await page.locator('select[name=tag_id]').selectOption('new')
  await page.getByLabel('Название тега').fill('Разбор')
  await button(page, 'Добавить').click()
  await button(page, 'Выбрать Теория').click()
  await button(page, 'Выбрать Конспект').click()
  await page.getByLabel('Тег', { exact: true }).selectOption({ label: 'Разбор' })
  await expect(page.locator('.card')).toHaveCount(1)
  await expect(button(page, 'Переместить выбранные (1)')).toBeVisible()
  await expect(button(page, 'Подготовиться с помощником (1)')).toBeVisible()
  await button(page, 'Удалить').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Конспект')
  await dialog.getByRole('button', { name: 'Удалить', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.reload()
  await expect(button(page, 'Открыть Теория')).toBeVisible()
  await expect(page.locator('.card')).toHaveCount(1)
})

test('Docker: создание из подсказки, позднее добавление, перенос и поиск по текущей папке', async ({
  page,
}) => {
  test.setTimeout(120000)
  await owner(page)
  for (const name of ['Методичка ЛР4', 'Отчёт лабораторная №4', 'Заметки к лабе 4'])
    await add(page, name)
  await expect(page.getByText('Есть 1 предложение по организации')).toBeVisible()
  await shot(page, 'smart-folder-docker-subject')
  await button(page, 'Посмотреть').click()
  await page.getByLabel('Название папки').fill('ЛР4 — Проектирование')
  await page.getByRole('checkbox', { name: 'Заметки к лабе 4', exact: true }).uncheck()
  await button(page, 'Создать и переместить').click()
  await expect(page.getByText('Нет новых предложений.')).toBeVisible()
  await button(page, 'Закрыть').click()
  await expect(button(page, 'Открыть Заметки к лабе 4')).toBeVisible()
  const createdFolder = page.locator('.folderTile').filter({ hasText: 'ЛР4 — Проектирование' })
  await expect(createdFolder).toContainText('2 материала')
  await shot(page, 'smart-folder-docker-accepted')
  await add(page, 'Схема ЛР4')
  await expect(page.getByText(/Возможно, этот материал относится к/)).toBeVisible()
  await button(page, 'Добавить в ЛР4 — Проектирование').click()
  await openFolder(page, 'ЛР4 — Проектирование')
  await expect(button(page, 'Открыть Схема ЛР4')).toBeVisible()
  await add(page, 'Граничные условия')
  await page.getByLabel('Поиск по базе').fill('ЛР4')
  await expect(page.locator('.card').filter({ hasText: 'Граничные условия' })).toContainText(
    'ИСИТ / ЛР4 — Проектирование',
  )
  await openFolder(page, 'ЛР4 — Проектирование')
  await button(page, 'Действия · Граничные условия').click()
  await button(page, 'Переместить в папку').click()
  await button(page, 'Переместить').click()
  await expect(button(page, 'Открыть Граничные условия')).toHaveCount(0)
  await button(page, 'ИСИТ').click()
  await expect(button(page, 'Открыть Граничные условия')).toBeVisible()
  await expect(button(page, 'Открыть Заметки к лабе 4')).toBeVisible()
})

test('Docker: принятая подсказка исключает скрытые карточки из следующего переноса', async ({
  page,
}) => {
  await owner(page)
  await newFolder(page, 'Черновики')
  for (const name of ['Методичка ЛР4', 'Отчёт ЛР4', 'Отдельная заметка']) await add(page, name)
  await page.getByLabel('Папка', { exact: true }).selectOption('unfiled')
  await button(page, 'Выбрать Методичка ЛР4').click()
  await button(page, 'Посмотреть').click()
  await button(page, 'Создать и переместить').click()
  await expect(page.getByText('Нет новых предложений.')).toBeVisible()
  await button(page, 'Закрыть').click()
  await expect(button(page, 'Открыть Методичка ЛР4')).toHaveCount(0)
  await expect(button(page, /Переместить выбранные/)).toHaveCount(0)

  await button(page, 'Выбрать Отдельная заметка').click()
  await button(page, 'Переместить выбранные (1)').click()
  await page.getByLabel('Куда переместить').selectOption('new')
  await page.getByLabel('Название папки').fill('Архив')
  await button(page, 'Переместить').click()
  await openFolder(page, 'Архив')
  await expect(button(page, 'Открыть Отдельная заметка')).toBeVisible()
  await expect(button(page, 'Открыть Методичка ЛР4')).toHaveCount(0)
})

test('Docker: ссылка только на папку, частичный импорт, повтор, отзыв и независимая копия', async ({
  page,
  browser,
}) => {
  test.setTimeout(120000)
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await owner(page)
  await add(page, 'Закрытая заметка')
  await newFolder(page, 'Открытая папка')
  await openFolder(page, 'Открытая папка')
  await add(page, 'Материал один')
  await add(page, 'Материал два')
  await button(page, 'Действия папки').click()
  await button(page, 'Поделиться папкой').click()
  await button(page, 'Получить ссылку').click()
  const link = await page.getByLabel('Ссылка на папку').inputValue()
  await guest.goto(link)
  await expect(guest.locator('h1')).toContainText('Открытая папка')
  await expect(button(guest, 'Открыть Закрытая заметка')).toHaveCount(0)
  await expect(button(guest, 'Добавить материал')).toHaveCount(0)
  expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await shot(guest, 'smart-folder-docker-shared-mobile')
  await button(guest, 'Выбрать Материал один').click()
  await button(guest, 'Сохранить к себе (1)').click()
  await register(guest)
  await expect(guest.getByText('Сохранено', { exact: true })).toHaveCount(1)
  await button(guest, 'Готово').click()
  for (const copied of [1, 0]) {
    await button(guest, 'Сохранить папку').click()
    await expect(guest.getByText('Сохранено', { exact: true })).toHaveCount(copied)
    await expect(guest.getByText('Уже в вашей базе', { exact: true })).toHaveCount(2 - copied)
    await button(guest, 'Готово').click()
  }
  await button(page, 'Отозвать ссылку').click()
  await expect(page.getByRole('dialog')).toContainText('Ссылка отозвана')
  await guest.reload()
  await expect(guest.locator('h2')).toContainText('Доступ по ссылке закрыт')
  await guest.goto('/?view=imported')
  await expect(guest.locator('.card')).toHaveCount(2)
  await button(guest, 'Меню').click()
  await guest.getByRole('dialog').getByRole('button', { name: /^ИСИТ/ }).click()
  await openFolder(guest, 'Открытая папка')
  await expect(button(guest, 'Открыть Материал один')).toBeVisible()
  await expect(button(guest, 'Открыть Материал два')).toBeVisible()
  await guest.close()
})
