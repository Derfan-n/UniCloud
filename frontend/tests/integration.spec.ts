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
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Лабораторная работа по спектроскопии</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Длина волны</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>',
      ),
    }),
  )
}
const password = 'browser-test-1234'
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' })
async function shareWorkspace(page: Page) {
  await button(page, 'Дружественные ссылки').click()
  const panel = page.getByRole('dialog', { name: 'Дружественные ссылки' })
  await panel.getByRole('button', { name: 'Моя ссылка' }).click()
  await panel.getByRole('button', { name: 'Получить ссылку' }).click()
  return panel.getByLabel('Ссылка на базу').inputValue()
}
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
  await expect(form.locator('select[name=tag_id]')).toHaveValue('')
  await expect(form.locator('select[name=tag_id] option')).toHaveText(['Без тега', '＋ Новый тег'])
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
  await expect(page.locator('h1')).toHaveText('Войти в UniCloud')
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
  const autoDownloads: string[] = []
  page.on('download', (file) => autoDownloads.push(file.suggestedFilename()))
  await button(page, 'Открыть Таблица').click()
  const doc = page.getByRole('region', { name: 'Предпросмотр Word' })
  await expect(doc).toContainText('Лабораторная работа по спектроскопии')
  await expect(doc.getByRole('cell')).toHaveText('Длина волны')
  expect(autoDownloads).toEqual([])
  const downloaded = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Скачать DOCX' }).click()
  expect((await downloaded).suggestedFilename()).toBe('Таблица.docx')
  await page.keyboard.press('Escape')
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
  await page.keyboard.press('Escape')
  await expect(page.locator('header').getByRole('button', { name: 'Поделиться', exact: true })).toHaveCount(0)
  const searchWidth = await page.locator('header').evaluate((header) =>
    header.querySelector('.search')!.getBoundingClientRect().width / header.getBoundingClientRect().width,
  )
  expect(searchWidth).toBeGreaterThan(0.8)
  const link = await shareWorkspace(page)
  await friend.goto(link)
  await button(friend, 'Выбрать Лекция 5').click()
  await button(friend, 'Выбрать Дискретизация').click()
  await button(friend, 'Сохранить к себе (2)').click()
  await register(friend, email)
  await expect(friend.getByPlaceholder('Название предмета')).toHaveCount(0)
  await expect(friend.getByRole('link', { name: /Недавно скопированные/ })).toBeVisible()
  await shot(friend, 'import')
  await expect(friend.getByText('Сохранено', { exact: true })).toHaveCount(2)
  await button(friend, 'Готово').click()
  await button(friend, 'Сохранить ссылку').click()
  const bookmarks = friend.getByRole('dialog', { name: 'Дружественные ссылки' })
  await bookmarks.getByLabel('Название').fill('Лекции друга')
  await bookmarks.getByRole('button', { name: 'Сохранить ссылку' }).click()
  await expect(bookmarks.getByRole('link', { name: 'Лекции друга' })).toBeVisible()
  await friend.keyboard.press('Escape')
  await friend.getByRole('link', { name: 'Моя база' }).click()
  await button(friend, 'Дружественные ссылки').click()
  await bookmarks.getByRole('link', { name: 'Лекции друга' }).click()
  await expect(friend).toHaveURL(link)
  await button(friend, 'Выбрать Лекция 5').click()
  await button(friend, 'Сохранить к себе (1)').click()
  await expect(friend.getByText('Уже в вашей базе')).toBeVisible()
  await shot(friend, 'duplicate')
  await friend.getByText('Открыть в моей базе').click()
  await expect(friend.locator('canvas')).toBeVisible()
  await friend.keyboard.press('Escape')
  await expect(friend.locator('.card')).toHaveCount(2)
  await button(friend, /Недавно скопированные/).click()
  await expect(friend.locator('h1')).toContainText('Недавно скопированные')
  await expect(friend.locator('.card')).toHaveCount(2)
  await button(friend, 'Действия · Лекция 5').click()
  await button(friend, 'Изменить').click()
  const editor = friend.getByRole('dialog')
  await expect(editor.getByLabel('Название', { exact: true })).toHaveValue('Лекция 5')
  await expect(editor.locator('[name=author]')).toHaveValue('А. В. Лычков')
  await editor.locator('select[name=subject_id]').selectOption('new')
  await editor.getByPlaceholder('Название предмета').fill('Физика')
  await editor.locator('select[name=tag_id]').selectOption('new')
  await editor.getByLabel('Название тега').fill('Для зачёта')
  await editor.locator('[name=author]').fill('Новый автор')
  await editor.getByLabel('Название', { exact: true }).fill('Гармонический анализ')
  await button(friend, 'Сохранить').click()
  await expect(friend.getByText('Гармонический анализ')).toBeVisible()
  await expect(friend.locator('.pending')).toHaveCount(0, { timeout: 20000 })
  const copy = friend.locator('.card').filter({ hasText: 'Гармонический анализ' })
  for (const text of ['Физика', 'Для зачёта', 'Новый автор']) await expect(copy).toContainText(text)
  await friend.getByLabel('Поиск по базе').fill('Гармонический анализ')
  await expect(friend.getByText('Гармонический анализ', { exact: true })).toBeVisible()
  await button(friend, 'Очистить поиск').click()
  await button(friend, 'Аккаунт').click()
  await button(friend, 'Выйти из аккаунта').click()
  await expect(friend.locator('h1')).toHaveText('Войти в UniCloud')
  await friend.goto(link)
  await button(friend, 'Выбрать Таблица').click()
  await button(friend, 'Сохранить к себе (1)').click()
  await friend.getByLabel('Электронная почта').fill(email)
  await friend.locator('[name=password]').fill(password)
  await expect(
    friend.getByRole('dialog').getByRole('button', { name: 'Войти', exact: true }),
  ).toBeVisible()
  await button(page, 'Отозвать ссылку').click()
  await expect(page.getByRole('status')).toContainText('отозвана')
  await page.keyboard.press('Escape')
  await friend.getByRole('dialog').getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(friend.getByRole('heading', { name: /Доступ к базе закрыт/ })).toBeVisible()
  await friend.reload()
  await expect(friend.getByText('Доступ по ссылке закрыт')).toBeVisible()
  await friend.getByText('Перейти в свою базу').click()
  await expect(friend.locator('.card')).toHaveCount(2)
  await button(friend, 'Дружественные ссылки').click()
  await expect(bookmarks).toContainText('Доступ закрыт')
  await expect(bookmarks.getByRole('link', { name: 'Лекции друга' })).toHaveCount(0)
  await friend.keyboard.press('Escape')
  await button(friend, 'Открыть Гармонический анализ').click()
  await expect(friend.locator('canvas')).toBeVisible()
  await friend.keyboard.press('Escape')

  await button(page, 'Выбрать Лекция 5').click()
  const deleteSelected = page.locator('.selection').getByRole('button', { name: 'Удалить', exact: true })
  await deleteSelected.click()
  await expect(page.getByRole('dialog')).toContainText('Сохранённые друзьями копии останутся')
  await button(page, 'Отмена').click()
  await expect(page.getByRole('heading', { name: 'Лекция 5', exact: true })).toBeVisible()
  await deleteSelected.click()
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
    await expect(who.locator('select[name=tag_id] option')).toHaveCount(2)
    await button(who, 'Добавить').click()
    await expect(who.getByRole('heading', { name: title })).toBeVisible()
  }
  await friend.goto(await shareWorkspace(page))
  await button(friend, 'Действия · Исходный документ').click()
  await friend.getByRole('dialog').getByText('Сохранить к себе').click()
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
  const link = await shareWorkspace(page)
  const friend = await browser.newPage({ viewport: { width: 390, height: 850 } })
  await friend.goto(link)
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
    const result = button(page, new RegExp('Открыть Гармонический разбор, стр\\. ' + pageNum))
    await expect(result).toBeVisible()
    if (pageNum === 2) await shot(page, 'search-page')
    await result.click()
    await expect(page.locator('canvas')).toBeVisible()
    if (pageNum === 2) await shot(page, 'pdf')
    await page.keyboard.press('Escape')
  }
})

test('На телефоне можно прочитать Word и сразу открыть сохранённую копию без заполнения формы', async ({
  page,
  browser,
}) => {
  const friend = await browser.newPage({ viewport: { width: 360, height: 800 } })
  await page.goto('/')
  await register(page, crypto.randomUUID() + '@example.com')
  await button(page, 'Добавить первый материал').click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Выберите файл').setInputFiles('../examples/algorithms.docx')
  await form.getByLabel('Название', { exact: true }).fill('Сортировки')
  await form.getByPlaceholder('Название предмета').fill('Алгоритмы')
  await form.locator('select[name=tag_id]').selectOption('new')
  await form.getByLabel('Название тега').fill('Повторить')
  await button(page, 'Добавить').click()
  await expect(page.locator('.card .tag')).toHaveText('Повторить', { timeout: 15000 })
  const link = await shareWorkspace(page)
  await friend.goto('/')
  await register(friend, crypto.randomUUID() + '@example.com')
  await expect(friend.locator('.starter')).toBeVisible()
  await friend.goto(link)
  await button(friend, 'Открыть Сортировки').click()
  await expect(friend.getByRole('cell', { name: 'Сортировка слиянием' })).toBeVisible()
  expect(await friend.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await friend.keyboard.press('Escape')
  await button(friend, 'Выбрать Сортировки').click()
  await button(friend, 'Сохранить к себе (1)').click()
  await friend.getByRole('link', { name: /Недавно скопированные/ }).click()
  await expect(friend.locator('h1')).toContainText('Недавно скопированные')
  await expect(friend.locator('.card .tag')).toHaveText('Повторить', { timeout: 15000 })
  await expect(friend.locator('.card .subject')).toHaveText('Алгоритмы')
  expect(await friend.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
  await button(friend, 'Действия · Сортировки').click()
  await button(friend, 'Изменить').click()
  await friend.locator('select[name=tag_id]').selectOption('')
  await button(friend, 'Сохранить').click()
  await expect(friend.getByRole('dialog')).toHaveCount(0)
  await friend.reload()
  await expect(friend.locator('h1')).toContainText('Недавно скопированные')
  await expect(friend.locator('.card')).toHaveCount(1)
  await expect(friend.locator('.card .tag')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.card .tag')).toHaveText('Повторить')
  await friend.close()
})
