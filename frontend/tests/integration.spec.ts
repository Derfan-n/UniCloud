import { test, expect, type Page } from '@playwright/test'
import { PDFDocument, rgb } from 'pdf-lib'
import { strToU8, zipSync } from 'fflate'
import { shot } from './helpers'

async function pdfBytes() {
  const pdf = await PDFDocument.create()
  pdf.addPage().drawText('Lecture 5', { x: 40, y: 700 })
  const page = pdf.addPage([680, 470])
  page.drawText('05   /   SIGNALS AND SYSTEMS', { x: 47, y: 414, size: 12 })
  page.drawText('Fourier transform', { x: 45, y: 350, size: 38 })
  page.drawText('A periodic signal can be decomposed into a sum of sinusoids.', {
    x: 48,
    y: 306,
    size: 16,
  })
  for (let i = 0; i < 4; i++) {
    const y = (x: number) => 180 + Math.sin(x * 0.036) * 46 + Math.sin(x * 0.12) * 14 * (3 - i)
    for (let x = 0; x < 580; x++)
      page.drawLine({
        start: { x: x + 48, y: y(x) },
        end: { x: x + 49, y: y(x + 1) },
        color: rgb(0.9, 0.25 + i / 9, 0.1),
        thickness: 2,
      })
  }
  return Buffer.from(await pdf.save())
}
function docxBytes() {
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      '_rels/.rels': strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
      'word/document.xml': strToU8(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Лабораторная работа по спектроскопии</w:t></w:r></w:p></w:body></w:document>',
      ),
    }),
  )
}
const password = 'browser-test-1234'
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' })
async function register(page: Page, email: string) {
  await button(page, 'Создать аккаунт').click()
  await page.getByLabel('Электронная почта').fill(email)
  await page.locator('[name=password]').fill(password)
  await button(page, 'Зарегистрироваться').click()
}
async function add(
  page: Page,
  title: string,
  file?: { name: string; mimeType: string; buffer: Buffer },
) {
  await button(page, 'Добавить материал').click()
  const form = page.getByRole('dialog')
  if (file) await form.getByLabel('Выберите файл').setInputFiles(file)
  else {
    await button(page, 'Заметка').click()
    await form.getByLabel('Текст заметки').fill('Частота дискретизации сигнала')
  }
  await form.getByLabel('Название', { exact: true }).fill(title)
  await form.locator('select[name=tag_id]').selectOption('lecture')
  await form.locator('input[name=author]').fill('А. В. Лычков')
  if (file?.name === 'signal.pdf') await shot(page, 'add')
  await button(page, 'Добавить').click()
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
}
test('Две базы, загрузка, поиск, импорт, дубликаты, переименование и отзыв', async ({
  page,
  browser,
}) => {
  test.setTimeout(120000)
  const email = crypto.randomUUID() + '@example.com'
  const friend = await browser.newPage({ viewport: { width: 1280, height: 850 } })
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText('Войти в Полку')
  await shot(page, 'login')
  await register(page, crypto.randomUUID() + '@example.com')
  await expect(page.locator('.starter')).toBeVisible()
  await shot(page, 'empty')
  await button(page, 'Создать предмет').click()
  await page.getByPlaceholder('Например, высшая математика').fill('Сигналы и системы')
  await page.getByRole('dialog').getByRole('button', { name: 'Создать предмет' }).click()
  await expect(page.locator('h1')).toContainText('Сигналы и системы')
  const pdf = { name: 'signal.pdf', mimeType: 'application/pdf', buffer: await pdfBytes() }
  await add(page, 'Лекция 5', pdf)
  await add(page, 'Дискретизация')
  await add(page, 'Таблица', {
    name: 'report.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: docxBytes(),
  })
  const downloaded = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Скачать Таблица' }).click()
  expect((await downloaded).suggestedFilename()).toBe('Таблица.docx')
  for (const type of ['jpeg', 'png'] as const) {
    const buffer = await page.locator('.brand:visible').first().screenshot({ type })
    await add(page, type, {
      name: 'photo.' + (type === 'jpeg' ? 'jpg' : type),
      mimeType: 'image/' + type,
      buffer,
    })
    await button(page, 'Открыть ' + type).click()
    await expect(page.locator('.photo')).toBeVisible()
    await expect
      .poll(() => page.locator('.photo').evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0)
    await page.keyboard.press('Escape')
  }
  await expect(page.locator('.pending')).toHaveCount(0, { timeout: 35000 })
  await expect(page.locator('.failed')).toHaveCount(0)
  await page.getByLabel('Поиск по базе').fill('Fourier transform')
  await button(page, /Открыть Лекция 5, стр. 2/).click()
  await expect(page.locator('canvas')).toBeVisible()
  await shot(page, 'pdf')
  await page.keyboard.press('Escape')
  await button(page, 'Поделиться').click()
  await button(page, 'Получить ссылку').click()
  const link = await page.getByLabel('Ссылка на базу').inputValue()
  await friend.goto(link)
  await button(friend, 'Выбрать Лекция 5').click()
  await button(friend, 'Выбрать Дискретизация').click()
  await button(friend, 'Сохранить к себе (2)').click()
  await register(friend, email)
  await friend.getByPlaceholder('Название предмета').fill('Физика')
  await friend.getByLabel('Название копии 1').fill('Преобразование Фурье')
  await shot(friend, 'import')
  await friend.getByRole('dialog').getByRole('button', { name: 'Сохранить к себе (2)' }).click()
  await expect(friend.getByText('Сохранено', { exact: true })).toHaveCount(2)
  await button(friend, 'Готово').click()
  await button(friend, 'Выбрать Лекция 5').click()
  await button(friend, 'Сохранить к себе (1)').click()
  await friend.getByRole('dialog').getByRole('button', { name: 'Сохранить к себе (1)' }).click()
  await expect(friend.getByText('Уже в вашей базе')).toBeVisible()
  await shot(friend, 'duplicate')
  await friend.getByText('Открыть в моей базе').click()
  await expect(friend.locator('canvas')).toBeVisible()
  await friend.keyboard.press('Escape')
  await expect(friend.locator('.card')).toHaveCount(2)
  await button(friend, 'Действия · Преобразование Фурье').click()
  await button(friend, 'Переименовать').click()
  await friend.getByLabel('Название', { exact: true }).fill('Гармонический анализ')
  await button(friend, 'Сохранить').click()
  await expect(friend.getByText('Гармонический анализ')).toBeVisible()
  await expect(friend.locator('.pending')).toHaveCount(0)
  await friend.getByLabel('Поиск по базе').fill('Гармонический анализ')
  await expect(friend.getByText('Гармонический анализ', { exact: true })).toBeVisible()
  await button(friend, 'Очистить поиск').click()
  await button(friend, 'Аккаунт').click()
  await button(friend, 'Выйти из аккаунта').click()
  await expect(friend.locator('h1')).toHaveText('Войти в Полку')
  await friend.goto(link)
  await button(friend, 'Выбрать Таблица').click()
  await button(friend, 'Сохранить к себе (1)').click()
  await friend.getByLabel('Электронная почта').fill(email)
  await friend.locator('[name=password]').fill(password)
  await friend.getByRole('dialog').getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(friend.getByLabel('Название копии')).toHaveValue('Таблица')
  await button(page, 'Отозвать ссылку').click()
  await expect(page.getByRole('status')).toContainText('отозвана')
  await page.keyboard.press('Escape')
  await friend.getByRole('dialog').getByRole('button', { name: 'Сохранить к себе (1)' }).click()
  await expect(friend.getByRole('alert')).toBeVisible()
  await friend.reload()
  await expect(friend.getByText('Доступ по ссылке закрыт')).toBeVisible()
  await friend.getByText('Перейти в свою базу').click()
  await expect(friend.locator('.card')).toHaveCount(2)
  await button(friend, 'Открыть Гармонический анализ').click()
  await expect(friend.locator('canvas')).toBeVisible()
  await friend.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Действия · Лекция 5', exact: true }).click()
  await button(page, 'Удалить материал').click()
  await expect(page.getByRole('dialog')).toContainText('Сохранённые друзьями копии останутся')
  await button(page, 'Отмена').click()
  await expect(page.getByRole('heading', { name: 'Лекция 5', exact: true })).toBeVisible()
  await button(page, 'Действия · Лекция 5').click()
  await button(page, 'Удалить материал').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Лекция 5', exact: true })).toHaveCount(0)
  await friend.reload()
  await button(friend, 'Открыть Гармонический анализ').click()
  await expect(friend.locator('canvas')).toBeVisible()
  await friend.close()
})

test('Одинаковые байты под разными названиями в разных предметах', async ({ page, browser }) => {
  const friend = await browser.newPage()
  const file = { name: 'data.pdf', mimeType: 'application/pdf', buffer: await pdfBytes() }
  for (const [who, title, subject] of [
    [page, 'Исходный документ', 'Физика'],
    [friend, 'Мой конспект', 'Математика'],
  ] as const) {
    await who.goto('/')
    await register(who, crypto.randomUUID() + '@example.com')
    await button(who, 'Добавить первый материал').click()
    await who.getByLabel('Выберите файл').setInputFiles(file)
    await who.getByLabel('Название', { exact: true }).fill(title)
    await who.getByPlaceholder('Название предмета').fill(subject)
    await who.locator('select[name=tag_id]').selectOption('lecture')
    await button(who, 'Добавить').click()
    await expect(who.getByRole('heading', { name: title })).toBeVisible()
  }
  await button(page, 'Поделиться').click()
  await button(page, 'Получить ссылку').click()
  await friend.goto(await page.getByLabel('Ссылка на базу').inputValue())
  await button(friend, 'Действия · Исходный документ').click()
  await friend.getByRole('dialog').getByText('Сохранить к себе').click()
  await friend.locator('select[name=subject_id]').selectOption('new')
  await friend.getByPlaceholder('Название предмета').fill('Сигналы и системы')
  await friend.getByRole('dialog').getByRole('button', { name: 'Сохранить к себе (1)' }).click()
  await expect(friend.getByText('Уже в вашей базе')).toBeVisible()
  await friend.getByText('Открыть в моей базе').click()
  await expect(friend.getByRole('dialog')).toContainText('Мой конспект')
  await expect(friend.locator('canvas')).toBeVisible()
  await friend.keyboard.press('Escape')
  await expect(friend.locator('.card')).toHaveCount(1)
  await friend.close()
})

test('Владелец создаёт тег через фильтр или при добавлении, гость только фильтрует', async ({
  page,
  browser,
}) => {
  await page.goto('/')
  await register(page, crypto.randomUUID() + '@example.com')
  const filter = page.locator('select[aria-label="Тег"]')
  await filter.selectOption('new')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Название', { exact: true }).fill('  Практикум  ')
  await button(page, 'Создать тег').click()
  await expect(filter.locator('option', { hasText: 'Практикум' })).toHaveCount(1)
  await button(page, 'Добавить первый материал').click()
  await button(page, 'Заметка').click()
  await dialog.getByLabel('Текст заметки').fill('Сила трения')
  await dialog.getByLabel('Название', { exact: true }).fill('Работа номер один')
  await dialog.getByPlaceholder('Название предмета').fill('Механика')
  const picker = dialog.locator('select[name=tag_id]')
  await expect(picker.locator('option', { hasText: 'Практикум' })).toHaveCount(1)
  await picker.selectOption('new')
  await dialog.getByLabel('Название тега').fill('Билеты')
  await button(page, 'Добавить').click()
  await expect(page.locator('.card .tag')).toHaveText('Билеты', { timeout: 15000 })
  await page.reload()
  await filter.selectOption({ label: 'Практикум' })
  await expect(page.locator('.card')).toHaveCount(0)
  await filter.selectOption({ label: 'Билеты' })
  await expect(page.locator('.card')).toHaveCount(1)
  await page.getByLabel('Поиск по базе').fill('Билеты')
  await expect(page.getByRole('heading', { name: /Результаты поиска 1/ })).toBeVisible()
  await button(page, 'Поделиться').click()
  await button(page, 'Получить ссылку').click()
  const friend = await browser.newPage({ viewport: { width: 390, height: 850 } })
  await friend.goto(await page.getByLabel('Ссылка на базу').inputValue())
  const guestFilter = friend.locator('select[aria-label="Тег"]')
  await guestFilter.selectOption({ label: 'Билеты' })
  await expect(guestFilter.locator('option[value="new"]')).toHaveCount(0)
  await expect(friend.locator('.card .tag')).toHaveText('Билеты')
  await friend.close()
})

test('Смысловой поиск открывает разные страницы одного PDF', async ({ page }) => {
  const { readFile } = await import('node:fs/promises')
  await page.goto('/')
  await register(page, crypto.randomUUID() + '@example.com')
  await button(page, 'Создать предмет').click()
  await page.getByPlaceholder('Например, высшая математика').fill('Сигналы и системы')
  await page.getByRole('dialog').getByRole('button', { name: 'Создать предмет' }).click()
  await add(page, 'Гармонический разбор', {
    name: 'signals.pdf',
    mimeType: 'application/pdf',
    buffer: await readFile(new URL('../../examples/signals.pdf', import.meta.url)),
  })
  await expect(page.locator('.pending')).toHaveCount(0, { timeout: 35000 })
  const input = page.getByLabel('Поиск по базе')
  for (const [q, pageNum] of [
    ['Как узнать, из каких колебаний складывается сигнал?', 2],
    ['Как микрофон записывает звуки?', 1],
  ] as const) {
    await input.fill(q)
    await button(page, new RegExp('Открыть Гармонический разбор, стр\\. ' + pageNum)).click()
    await expect(page.locator('canvas')).toBeVisible()
    await page.keyboard.press('Escape')
  }
})
