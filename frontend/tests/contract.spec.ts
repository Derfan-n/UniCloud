import { shot } from './helpers'
import { test, expect, type Page } from '@playwright/test'
import type { Material, Hit } from '../src/api'
import { PDFDocument } from 'pdf-lib'

const subjects = [
  'Сигналы и системы',
  'Высшая математика',
  'Физика',
  'Программирование',
  'История',
  'Английский язык',
].map((name, i) => ({ name, id: 's' + i }))
const tags = ['лекция', 'семинар', 'конспект', 'подготовка к лабораторной', 'отчёт'].map((name, i) => ({
  name,
  id: 't' + i,
}))
function make(
  i: number,
  title: string,
  file_type: Material['file_type'],
  author: string | null,
  tag: number,
): Material {
  const id = 'm' + (42 + i)
  return {
    id,
    title,
    subject_id: 's' + (i % 6),
    tag_id: 't' + tag,
    is_imported: false,
    file_type,
    author,
    status: 'ready',
    note_text: file_type === 'note' ? 'Основные понятия и определения' : null,
    open_url: '/api/workspaces/w1/materials/' + id + (file_type === 'note' ? '' : '/file'),
  }
}
const materials = [
  make(0, 'Лекция 5. Преобразование Фурье', 'pdf', 'А. В. Лычков', 0),
  make(1, 'Криволинейные интегралы', 'note', 'Е. А. Волкова', 2),
  make(2, 'Строение атома и квантовые числа', 'docx', 'И. П. Морозов', 4),
  make(3, 'Алгоритмы сортировки', 'png', 'Д. С. Ковалёв', 1),
  make(4, 'Античная Греция. Искусство и архитектура', 'pdf', 'О. М. Белова', 0),
  make(5, 'Времена группы Perfect', 'jpg', 'А. А. Соколова', 2),
  make(6, 'Дискретные сигналы', 'pdf', 'А. В. Лычков', 0),
  make(7, 'Ряды Тейлора', 'note', 'Е. А. Волкова', 2),
  make(8, 'Закон сохранения энергии', 'pdf', 'И. П. Морозов', 1),
]
const hit: Hit = {
  material_id: 'm42',
  title: materials[0].title,
  subject: subjects[0].name,
  file_type: 'pdf',
  page: 12,
  pages: [12, 4],
  snippet: 'Преобразование Фурье позволяет…',
  open_url: materials[0].open_url,
}
async function mock(page: Page, guest = false, rows = materials) {
  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname.replace('/api/workspaces/w1', '')
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data })
    if (path === '/api/me') return guest ? json({}, 401) : json({ workspace_id: 'w1', user_id: 'u1' })
    if (path === '/api/share/demo/accept') return json({ workspace_id: 'w1' })
    if (!path) return json({ name: 'Учебная база', can_edit: !guest })
    if (path === '/subjects') return json(subjects)
    if (path === '/tags') return json(tags)
    if (path === '/folders' || path.endsWith('/organization')) return json([])
    if (path === '/materials')
      return req.method() === 'POST'
        ? json({ error: { code: 'unsupported_file_type', message: 'Файл повреждён' } }, 415)
        : json(rows)
    if (path === '/search')
      return json({ items: url.searchParams.get('q')?.includes('Фурье') ? [hit] : [] })
    if (path === '/materials/m42/file') {
      const pdf = await PDFDocument.create()
      for (let n = 1; n <= 12; n++) pdf.addPage().drawText('Page ' + n, { x: 40, y: 700 })
      return route.fulfill({ contentType: 'application/pdf', body: Buffer.from(await pdf.save()) })
    }
    const item = rows.find((m) => path === '/materials/' + m.id)
    if (item) return json(item)
    return json({}, 404)
  })
  await page.goto(guest ? '/share/demo' : '/')
  await expect(page.getByRole('heading', { name: /Все материалы/ })).toBeVisible()
}
test('Библиотека, избранное, режим списка и заметка', async ({ page }) => {
  await mock(page)
  await page.getByLabel('В избранное Криволинейные').click()
  await page.getByLabel('В избранное Античная').click()
  await shot(page, 'library')
  await page.getByText('Избранное', { exact: true }).click()
  await expect(page.locator('.card')).toHaveCount(2)
  await page.getByLabel('Списком').click()
  await page.getByLabel('Открыть Криволинейные').click()
  await expect(page.getByText('Основные понятия и определения')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
for (const width of [1440, 390, 320])
  test('Гость ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1440 ? 940 : 844 })
    await mock(page, true)
    await expect(page.getByText('Добавить материал')).toHaveCount(0)
    await page.getByLabel('Выбрать Лекция').click()
    await page.getByLabel('Выбрать Криволинейные').click()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await shot(page, 'guest-' + width)
    await page.getByRole('button', { name: /Сохранить к себе/ }).click()
    await expect(page.getByText(/Ваш выбор/)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByText('Сохранить к себе (2)')).toBeVisible()
  })
test('Поиск и PDF.js на странице 12', async ({ page }) => {
  await mock(page)
  await page.keyboard.press('Control+k')
  await page.keyboard.insertText('пусто')
  await expect(page.getByText('Ничего не найдено')).toBeVisible()
  await page.getByLabel('Поиск по базе').fill('преобразование Фурье')
  await page.getByRole('button', { name: /Открыть Лекция.*стр. 12/ }).click()
  await expect(page.getByText('Стр. 12 из 12')).toBeVisible()
  await expect(page.locator('canvas')).toBeVisible()
  await page.getByLabel('Предыдущая страница').click()
  await expect(page.getByText('Стр. 11 из 12')).toBeVisible()
  await page.getByRole('button', { name: 'Стр. 4', exact: true }).click()
  await expect(page.getByText('Стр. 4 из 12')).toBeVisible()
})
test('Статусы, валидация и ошибка сервера', async ({ page }) => {
  await mock(page, false, [
    { ...materials[0], status: 'pending' },
    { ...materials[1], status: 'failed' },
  ])
  await expect(page.getByText('Индексируется')).toBeVisible()
  await expect(page.getByText('Ошибка индексации')).toBeVisible()
  await page.getByText('Добавить материал').click()
  await page
    .getByLabel('Выберите файл')
    .setInputFiles({ name: 'test.csv', mimeType: 'text/csv', buffer: Buffer.from('x') })
  await expect(page.getByRole('alert')).toContainText('Выберите PDF')
  await page
    .getByLabel('Выберите файл')
    .setInputFiles({ name: 'test.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') })
  await page.locator('select[name=subject_id]').selectOption('s0')
  await page.locator('select[name=tag_id]').selectOption('t0')
  await page.getByRole('button', { name: 'Добавить', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Файл повреждён')
})

test('Узкий экран владельца, фильтры, длинные названия и клавиатура', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await mock(page, false, [
    { ...materials[0], title: 'Я'.repeat(200), author: 'А'.repeat(200) },
    materials[1],
  ])
  await page.getByLabel('Формат', { exact: true }).selectOption('pdf')
  await expect(page.locator('.card')).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
  await page.getByRole('button', { name: 'Меню' }).click()
  await page.getByRole('button', { name: /Высшая математика/ }).click()
  await expect(page.getByText('Криволинейные интегралы')).toBeVisible()
  await page.getByLabel('Добавить материал').click()
  await page.getByRole('button', { name: 'Заметка' }).click()
  await page.getByLabel('Название', { exact: true }).fill('Пример')
  await page.locator('select[name=tag_id]').selectOption('t0')
  await page.getByRole('button', { name: 'Добавить', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveText('Введите текст заметки.')
  await page.keyboard.press('Escape')
  await page.keyboard.press('/')
  await expect(page.getByLabel('Поиск по базе')).toBeFocused()
})

test('Если предпросмотр Word недоступен, можно скачать оригинал вручную', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await mock(page, false, [materials[2]])
  await page.route('**/materials/m44/file', (route) => route.fulfill({ body: 'invalid' }))
  await page.getByRole('button', { name: 'Открыть Строение атома и квантовые числа' }).click()
  await expect(page.getByRole('alert')).toContainText('Скачайте оригинал')
  await expect(page.getByRole('link', { name: 'Скачать DOCX' })).toBeVisible()
})
