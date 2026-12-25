import { expect, test, type Page } from '@playwright/test'
import type { Folder, Material, MoveRequest, OrganizationAction, Proposal } from '../src/api'
import { shot } from './helpers'

const subject = { id: 's1', name: 'ИСИТ' }
const otherSubject = { id: 's2', name: 'Дискретная математика' }
const lab = { id: 'f1', name: 'ЛР4', subject_id: subject.id, material_count: 1 }
const other = { id: 'f2', name: 'Семинары', subject_id: otherSubject.id, material_count: 1 }
const method = 'Методичка ЛР4'
const report = 'Отчёт лабораторная №4'
const note = 'Заметки к лабе 4'
const sample = 'Граничные условия'
const secret = 'Чужой материал'
const scope = 'scope_folder_id'

function material(
  id: string,
  title: string,
  subject_id = subject.id,
  folder_id: string | null = null,
): Material {
  return {
    id,
    title,
    subject_id,
    folder_id,
    tag_id: null,
    is_imported: false,
    file_type: 'note',
    author: null,
    status: 'ready',
    note_text: 'Синтетическая заметка: пример без реальных данных.',
    open_url: '/api/workspaces/w1/materials/' + id,
  }
}

async function fixture(
  page: Page,
  options: { proposals?: Proposal[]; guest?: boolean; conflict?: boolean } = {},
) {
  let folders: Folder[] = [
    { ...lab, name: options.proposals?.some((p) => !p.folder_id) ? 'ЛР2' : lab.name },
    { ...other },
  ]
  let rows = [
    material('m1', method),
    material('m2', report),
    material('m3', note),
    material('m4', sample, subject.id, lab.id),
    material('m5', secret, otherSubject.id, other.id),
  ]
  let proposals = options.proposals ?? []
  let counter = 2
  const seen: {
    moves: MoveRequest[]
    organization: OrganizationAction[]
    created: string[]
    patched: unknown[]
    imports: unknown[]
    scopes: Array<string | null>
    shares: string[]
  } = {
    moves: [],
    organization: [],
    created: [],
    patched: [],
    imports: [],
    scopes: [],
    shares: [],
  }
  const guest = !!options.guest
  function newFolder(subject_id: string, name: string) {
    const folder = { id: 'f' + ++counter, subject_id, name, material_count: 0 }
    folders.push(folder)
    return folder
  }
  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname
    const action = req.method()
    const json = (data: unknown, status = 200) => route.fulfill({ json: data, status })
    if (path === '/api/me')
      return json(guest ? { user_id: 'u2', workspace_id: 'w2' } : { user_id: 'u1', workspace_id: 'w1', email: 'demo@example.test' })
    if (path === '/api/share/test/accept') return json({ workspace_id: 'w1', folder_id: lab.id })
    if (path === '/api/workspaces/w2/imports') {
      const body = req.postDataJSON()
      seen.imports.push(body)
      const list = body.source_folder_id
        ? rows.filter((m) => m.folder_id === body.source_folder_id)
        : rows.filter((m) => body.items.some((i: { material_id: string }) => i.material_id === m.id))
      return json({
        items: list.map((m) => ({
          source_material_id: m.id,
          material_id: m.id,
          status: seen.imports.length === 1 ? 'imported' : 'already_exists',
        })),
      })
    }
    const routePath = path.replace('/api/workspaces/w1', '')
    if (routePath === '/assistant') return json({ folder: null, turns: [], revision: 0, pending: 0 })
    if (routePath === '/assistant/history') return json([])
    if (routePath === '/assistant/chatgpt') return json({ connected: false, email: '' })
    if (routePath === '/assistant/chatgpt/start')
      return json({ url: 'https://auth.openai.com/api/accounts/authorize?state=synthetic' })
    if (guest) seen.scopes.push(url.searchParams.get(scope))
    const relevant = guest ? rows.filter((m) => m.folder_id === lab.id) : rows
    const visibleFolders = () =>
      folders
        .filter((f) => !guest || f.id === lab.id)
        .map((f) => ({
          ...f,
          material_count: rows.filter((m) => m.folder_id === f.id).length,
        }))
    if (routePath === '')
      return json({
        id: 'w1',
        name: 'Учебная база',
        can_edit: !guest,
        ...(guest ? { folder_id: lab.id } : {}),
      })
    if (routePath === '/subjects') return json(guest ? [subject] : [subject, otherSubject])
    if (routePath === '/tags') return json([])
    if (routePath === '/folders' && action === 'GET') return json(visibleFolders())
    if (routePath === '/folders' && action === 'POST') {
      const body = req.postDataJSON()
      return json(newFolder(body.subject_id, body.name), 201)
    }
    if (routePath === '/folders/move') {
      const body: MoveRequest = req.postDataJSON()
      seen.moves.push(body)
      if (options.conflict)
        return json({ error: { message: 'Материалы уже перемещены. Обновите список' } }, 409)
      const destination = body.name
        ? newFolder(body.subject_id, body.name)
        : folders.find((f) => f.id === body.folder_id)
      rows = rows.map((row) =>
        body.material_ids.includes(row.id) ? { ...row, folder_id: destination?.id ?? null } : row,
      )
      return json({ folder: destination ?? null, material_ids: body.material_ids })
    }
    if (routePath.endsWith('/share-link')) {
      seen.shares.push(action + ' ' + routePath)
      return action === 'DELETE'
        ? route.fulfill({ status: 204 })
        : json({ url: 'https://example.invalid/share/test' })
    }
    if (/^\/folders\/f\d+$/.test(routePath)) {
      const id = routePath.split('/').pop()
      const current = folders.find((f) => f.id === id)!
      if (action === 'PATCH') {
        current.name = req.postDataJSON().name
        return json(current)
      }
      if (action === 'DELETE') {
        folders = folders.filter((f) => f.id !== id)
        rows = rows.map((row) => (row.folder_id === id ? { ...row, folder_id: null } : row))
        return route.fulfill({ status: 204 })
      }
    }
    if (routePath === '/materials' && action === 'GET') return json(relevant)
    if (routePath === '/materials' && action === 'DELETE') {
      const { material_ids } = req.postDataJSON()
      rows = rows.filter((m) => !material_ids.includes(m.id))
      return route.fulfill({ status: 204 })
    }
    if (routePath === '/materials' && action === 'POST') {
      const body = req.postData() ?? ''
      seen.created.push(body)
      const form = (field: string) => {
        const match = body.match(new RegExp('name="' + field + '"\\r\\n\\r\\n([^\\r\\n]+)'))
        return match?.[1]
      }
      const row = material(
        'm' + (rows.length + 1),
        form('title')!,
        form('subject_id'),
        form('folder_id') ?? null,
      )
      rows.push(row)
      if (row.title.includes('Схема') && !row.folder_id)
        proposals.push({
          id: 'later',
          folder_id: lab.id,
          name: lab.name,
          reason: 'Совпал номер работы',
          snoozed: false,
          material_ids: [row.id],
        })
      return json(row, 201)
    }
    if (routePath.startsWith('/materials/')) {
      const row = relevant.find((m) => routePath === '/materials/' + m.id)
      if (!row) return json({}, 404)
      if (action === 'DELETE') {
        rows = rows.filter((m) => m.id !== row.id)
        return route.fulfill({ status: 204 })
      }
      if (action === 'PATCH') {
        const patch = req.postDataJSON()
        seen.patched.push({ ...patch })
        if (patch.subject_id && patch.subject_id !== row.subject_id && !patch.folder_id)
          row.folder_id = null
        delete patch.expected_folder_id
        delete patch.expected_subject_id
        Object.assign(row, patch)
      }
      return json(row)
    }
    if (routePath === '/search') {
      const q = url.searchParams.get('q') ?? ''
      const found = visibleFolders().filter((f) => f.name.toLowerCase().includes(q.toLowerCase()))
      return json({
        folders: found.map((f) => ({
          ...f,
          subject: f.subject_id === subject.id ? subject.name : otherSubject.name,
        })),
        items: relevant
          .filter((r) => found.some((f) => f.id === r.folder_id))
          .map((r) => ({
            material_id: r.id,
            title: r.title,
            subject: subject.name,
            folder_id: r.folder_id,
            folder_name: found.find((f) => f.id === r.folder_id)?.name,
            open_url: r.open_url,
            file_type: r.file_type,
            page: null,
            snippet: null,
          })),
      })
    }
    if (/\/subjects\/[^/]+\/organization$/.test(routePath)) return json(proposals)
    if (routePath.includes('/organization/')) {
      const id = routePath.split('/').pop()
      const current = proposals.find((p) => p.id === id)!
      const body: OrganizationAction = req.postDataJSON()
      seen.organization.push(body)
      if (body.action === 'snooze') current.snoozed = true
      else proposals = proposals.filter((p) => p.id !== id)
      if (body.action === 'accept') {
        const destination = current.folder_id ? current.folder_id : newFolder(subject.id, body.name!).id
        rows = rows.map((row) =>
          body.material_ids?.includes(row.id) ? { ...row, folder_id: destination } : row,
        )
      }
      return json({ status: body.action })
    }
    return json({}, 404)
  })
  await page.goto(guest ? '/share/test' : '/')
  await expect(page.locator('h1')).toContainText(guest ? lab.name : 'Все материалы')
  return seen
}

const proposal = () => ({
  id: 'p1',
  folder_id: null,
  name: 'ЛР4',
  reason: 'Совпал номер работы',
  material_ids: ['m1', 'm2', 'm3'],
  snoozed: false,
})
const fileFolder = (page: Page, name: string) =>
  page.getByRole('button', { name: 'Открыть папку «' + name + '»', exact: true })
const materialButton = (page: Page, name: string) =>
  page.getByRole('button', { name: 'Открыть ' + name, exact: true })
const actions = (page: Page, name: string) =>
  page.getByRole('button', { name: 'Действия папки «' + name + '»', exact: true })
async function openSubject(page: Page, name = subject.name) {
  await page.getByRole('button', { name: new RegExp('^' + name + '(?: |$)') }).click()
}
async function addNote(page: Page, name: string) {
  await page.getByRole('button', { name: 'Добавить материал', exact: true }).click()
  await page.getByRole('button', { name: 'Заметка', exact: true }).click()
  await page.getByLabel('Текст заметки').fill('Материалы синтетической лабораторной.')
  await page.getByLabel('Название', { exact: true }).fill(name)
}

test('Папка создаётся, переименовывается и открывается в сетке и списке', async ({ page }) => {
  await fixture(page)
  await openSubject(page)
  await expect(fileFolder(page, lab.name)).toBeVisible()
  await expect(fileFolder(page, other.name)).toHaveCount(0)
  await expect(materialButton(page, sample)).toBeVisible()
  await page.getByRole('button', { name: 'Новая папка' }).click()
  await page.getByLabel('Название папки').fill('Практика')
  await page.getByRole('button', { name: 'Создать папку', exact: true }).click()
  await actions(page, 'Практика').click()
  await page.getByRole('button', { name: 'Переименовать папку' }).click()
  await page.getByLabel('Название папки').fill('ПР2')
  await page.getByRole('button', { name: 'Сохранить название' }).click()
  await page.getByLabel('Списком', { exact: true }).click()
  await fileFolder(page, 'ПР2').click()
  await expect(page.getByText('В этой папке пока пусто')).toBeVisible()
  await page.getByRole('button', { name: subject.name, exact: true }).click()
  await fileFolder(page, lab.name).click()
  await expect(materialButton(page, sample)).toBeVisible()
})

test('Удаление возвращает материал в предмет, а отмена ничего не меняет', async ({ page }) => {
  await fixture(page)
  await openSubject(page)
  for (const action of ['Отмена', 'Удалить папку']) {
    await actions(page, lab.name).click()
    await page.getByRole('button', { name: 'Удалить папку', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: action, exact: true }).click()
  }
  await expect(fileFolder(page, lab.name)).toHaveCount(0)
  await materialButton(page, sample).click()
  await expect(page.getByRole('dialog')).toContainText('Синтетическая заметка')
})

test('Из открытой папки добавляется заметка с предзаполненными предметом и папкой', async ({ page }) => {
  const calls = await fixture(page)
  await openSubject(page)
  await fileFolder(page, lab.name).click()
  await addNote(page, 'Дополнение')
  await expect(page.locator('select[name=subject_id]')).toHaveValue(subject.id)
  await expect(page.locator('select[name=folder_id]')).toHaveValue(lab.id)
  await page.getByRole('button', { name: 'Добавить', exact: true }).click()
  await expect(materialButton(page, 'Дополнение')).toBeVisible()
  expect(calls.created[0]).toMatch(/name="folder_id"\r\n\r\nf1/)
})

test('Форма исключает несовместимую папку после смены предмета и создаёт папку на месте', async ({
  page,
}) => {
  const calls = await fixture(page)
  await openSubject(page)
  await fileFolder(page, lab.name).click()
  await page.getByRole('button', { name: 'Действия · ' + sample }).click()
  await page.getByRole('button', { name: 'Изменить' }).click()
  const folder = page.locator('select[name=folder_id]')
  await expect(folder).toHaveValue(lab.id)
  await page.locator('select[name=subject_id]').selectOption(otherSubject.id)
  await expect(folder).toHaveValue('')
  await expect(folder.locator('option[value=f1]')).toHaveCount(0)
  await folder.selectOption('new')
  await page.getByLabel('Название папки').fill('ПР7')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(calls.patched[0]).toEqual({
    subject_id: otherSubject.id,
    folder_id: 'f3',
    expected_subject_id: subject.id,
    expected_folder_id: lab.id,
  })
})

test('Правка папки и удаление снимают выделение только затронутых карточек', async ({ page }) => {
  const calls = await fixture(page)
  await openSubject(page)
  for (const name of [method, report])
    await page.getByRole('button', { name: 'Выбрать ' + name }).click()

  await page.getByRole('button', { name: 'Действия · ' + method }).click()
  await page.getByRole('button', { name: 'Изменить' }).click()
  await page.locator('select[name=folder_id]').selectOption(lab.id)
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.locator('.card').filter({ hasText: method }).locator('.subject')).toHaveText(lab.name)
  expect(calls.patched[0]).toEqual({
    folder_id: lab.id,
    expected_folder_id: null,
    expected_subject_id: subject.id,
  })
  await expect(page.getByRole('button', { name: 'Переместить выбранные (1)' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Выбрать ' + report })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  await page.locator('.selection').getByRole('button', { name: 'Удалить', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click()
  await expect(materialButton(page, report)).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Переместить выбранные/ })).toHaveCount(0)
})

test('Карточка открывается по клику, выбранные материалы можно разобрать или удалить', async ({ page }) => {
  await fixture(page)
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: method, exact: true }) })
  await card.click({ position: { x: 30, y: 60 } })
  await expect(page.getByRole('dialog')).toContainText(method)
  await page.keyboard.press('Escape')
  await card.getByRole('button', { name: 'Действия · ' + method }).click()
  const menu = page.getByRole('dialog')
  await expect(menu.getByRole('button', { name: 'Открыть', exact: true })).toHaveCount(0)
  await expect(menu.getByRole('button', { name: /Удалить/ })).toHaveCount(0)
  await page.keyboard.press('Escape')

  const study = page.getByRole('button', { name: /^Подготовиться с помощником/ })
  await expect(study).toHaveText('Подготовиться с помощником')
  for (const name of [method, secret])
    await page.getByRole('button', { name: 'Выбрать ' + name }).click()
  await expect(study).toHaveText('Подготовиться с помощником (2)')
  await expect(study).toHaveClass('outline')
  await expect(page.getByRole('button', { name: /^Разобрать файлы/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Переместить выбранные/ })).toHaveCount(0)
  const request = page.waitForRequest((req) => new URL(req.url()).searchParams.has('material_ids'))
  await study.click()
  expect(new URL((await request).url()).searchParams.getAll('material_ids')).toEqual(['m1', 'm5'])
  await expect(page.getByRole('heading', { name: 'Цифровой помощник', exact: true })).toBeVisible()
  await expect(page.locator('.studySelectedFiles li')).toHaveText([method, secret])
  await expect(page.getByRole('textbox', { name: 'Сообщение помощнику' })).toBeVisible()

  await page.getByRole('button', { name: 'Все материалы', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  for (const name of [method, secret])
    await page.getByRole('button', { name: 'Выбрать ' + name }).click()
  const selection = page.getByRole('button', { name: 'Снять выбор', exact: true })
  const remove = page.locator('.selection').getByRole('button', { name: 'Удалить', exact: true })
  const clearBox = (await selection.boundingBox())!
  const deleteBox = (await remove.boundingBox())!
  expect(deleteBox.x).toBeGreaterThan(clearBox.x)
  expect(deleteBox.y).toBe(clearBox.y)
  await remove.click()
  const confirmation = page.getByRole('dialog', { name: 'Удалить выбранные материалы?' })
  await confirmation.getByRole('button', { name: 'Отмена' }).click()
  await expect(study).toBeVisible()
  await remove.click()
  const deletion = page.waitForRequest((req) => req.method() === 'DELETE' && req.url().endsWith('/materials'))
  await confirmation.getByRole('button', { name: 'Удалить', exact: true }).click()
  expect((await deletion).postDataJSON()).toEqual({ material_ids: ['m1', 'm5'] })
  await expect(materialButton(page, method)).toHaveCount(0)
  await expect(materialButton(page, secret)).toHaveCount(0)
  await expect(materialButton(page, report)).toBeVisible()
  await expect(study).toHaveText('Подготовиться с помощником')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('Помощник получает выбранные карточки предмета и отдельный файл внутри папки', async ({ page }) => {
  await fixture(page)
  await openSubject(page)
  const study = page.getByRole('button', { name: /^Подготовиться с помощником/ })
  for (const name of [sample, method])
    await page.getByRole('button', { name: 'Выбрать ' + name }).click()
  await study.click()
  await expect(page.locator('.studySelectedFiles li')).toHaveText([sample, method])

  await page.getByRole('button', { name: 'Все материалы', exact: true }).click()
  await openSubject(page)
  await fileFolder(page, lab.name).click()
  await page.getByRole('button', { name: 'Выбрать ' + sample }).click()
  const request = page.waitForRequest('**/assistant?material_id=m4')
  await study.click()
  await request
  await expect(page.locator('.studyContextTitle strong')).toHaveText(sample)
})

test('Фильтр формата и поиск снимают скрытое выделение перед разбором', async ({ page }) => {
  await fixture(page)
  const selectMethod = page.getByRole('button', { name: 'Выбрать ' + method })
  await selectMethod.click()
  const format = page.getByLabel('Формат', { exact: true })
  await format.selectOption('pdf')
  await expect(page.locator('.selection')).toHaveCount(0)
  await format.selectOption('')
  await expect(selectMethod).toHaveAttribute('aria-pressed', 'false')
  await selectMethod.click()
  await page.getByLabel('Поиск по базе').fill(lab.name)
  await page.getByRole('button', { name: 'Выбрать ' + sample }).click()
  await page.getByRole('button', { name: 'Подготовиться с помощником (1)' }).click()
  await expect(page.locator('.studyContextTitle strong')).toHaveText(sample)
})

test('Пустую папку нельзя выбрать для чата, в опустевшую нельзя отправить вопрос', async ({ page }) => {
  await fixture(page)
  await page.route('**/assistant/chatgpt', route => route.fulfill({ json: { connected: true, email: '' } }))
  await page.route('**/assistant/chatgpt/models', route => route.fulfill({ json: [{ id: 'm', name: 'GPT' }] }))
  await page.route('**/assistant?folder_id=f1', route => route.fulfill({
    json: { folder: lab.name, materials: 0, pending: 0, revision: 0, turns: [] },
  }))
  await page.reload()
  await openSubject(page)
  await page.getByRole('button', { name: 'Новая папка' }).click()
  await page.getByLabel('Название папки').fill('Архив')
  await page.getByRole('button', { name: 'Создать папку', exact: true }).click()
  await fileFolder(page, 'Архив').click()
  await expect(page.getByRole('button', { name: /^Подготовиться с помощником/ })).toBeDisabled()
  await page.getByRole('button', { name: 'Цифровой помощник', exact: true }).click()
  await page.getByRole('button', { name: 'Выбрать папку' }).click()
  const picker = page.getByRole('dialog')
  await expect(picker.getByRole('button', { name: /Архив/ })).toBeDisabled()
  await picker.getByRole('button', { name: /ЛР4/ }).click()
  await expect(page.getByText(/В папке пока нет материалов/)).toBeVisible()
  await expect(page.getByLabel('Сообщение помощнику')).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Отправить' })).toBeDisabled()
})

test('Выбранная модель восстанавливается после перезагрузки, если доступна', async ({ page }) => {
  await fixture(page)
  const models = [{ id: 'first', name: 'Первая' }, { id: 'second', name: 'Вторая' }]
  await page.route('**/assistant/chatgpt', route => route.fulfill({ json: { connected: true, email: '' } }))
  await page.route('**/assistant/chatgpt/models', route => route.fulfill({ json: models }))
  const model = page.getByLabel('Модель ChatGPT')
  async function reloadProfile() {
    await page.reload()
    await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  }
  await reloadProfile()
  await model.selectOption('second')
  await reloadProfile()
  await expect(model).toHaveValue('second')
  models.pop()
  await reloadProfile()
  await expect(model).toHaveValue('first')
})

test('История находится между меню и чатом и открывает диалог с несколькими файлами', async ({ page }) => {
  await fixture(page)
  await page.route('**/assistant/chatgpt', route => route.fulfill({ json: { connected: true, email: '' } }))
  await page.route('**/assistant/chatgpt/models', route => route.fulfill({ json: [{ id: 'm', name: 'GPT' }] }))
  let historyLoads = 0
  await page.route('**/assistant/history', route => {
    historyLoads++
    return route.fulfill({ json: [{
      source: { kind: 'materials', ids: ['m1', 'm5'] },
      title: 'Как связаны эти материалы и что нужно повторить перед защитой лабораторной работы?',
      updated_at: '2026-10-12T12:00:00Z',
    }] })
  })
  await page.route('**/assistant?material_ids=*', route => route.request().method() === 'GET'
    ? route.fulfill({ json: {
        folder: null, pending: 0, revision: 1,
        turns: [{ role: 'user', content: 'Как связаны эти материалы?' },
          { role: 'assistant', content: 'Прошлый ответ' }],
      } })
    : route.fulfill({ json: { revision: 2, reply: 'Ответ на продолжение', sources: [] } }),
  )

  await page.setViewportSize({ width: 1738, height: 970 })
  await page.goto('/?view=ai')
  const menu = page.locator('aside')
  const history = page.locator('main').getByRole('region', { name: 'История чатов' })
  const assistant = page.getByRole('region', { name: 'Цифровой помощник' })
  await expect(menu.getByRole('region', { name: 'История чатов' })).toHaveCount(0)
  const savedChat = history.getByRole('button', { name: /Как связаны эти материалы/ })
  await expect(savedChat).toBeVisible()
  const label = savedChat.locator('.chatHistoryLabel')
  await expect(label).toHaveCSS('text-overflow', 'ellipsis')
  expect(await label.evaluate((item) => item.scrollWidth > item.clientWidth)).toBe(true)
  expect(await history.locator('.chatHistoryList').evaluate((list) => list.scrollWidth <= list.clientWidth)).toBe(true)
  const menuBox = (await menu.boundingBox())!
  const historyBox = (await history.boundingBox())!
  const assistantBox = (await assistant.boundingBox())!
  expect(historyBox.x).toBeGreaterThanOrEqual(menuBox.x + menuBox.width)
  expect(historyBox.x - menuBox.x - menuBox.width).toBeLessThanOrEqual(10)
  expect(historyBox.x + historyBox.width).toBeLessThan(assistantBox.x)
  expect(assistantBox.x - historyBox.x - historyBox.width).toBeLessThanOrEqual(14)
  const historyTitle = (await history.getByRole('heading', { name: 'История чатов' }).boundingBox())!
  const assistantTitle = (await assistant.getByRole('heading', { name: 'Цифровой помощник' }).boundingBox())!
  expect(historyTitle.y).toBeCloseTo(assistantTitle.y)
  expect(historyTitle.height).toBeCloseTo(assistantTitle.height)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Меню', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('region', { name: 'История чатов' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  const openHistory = page.getByRole('button', { name: 'История чатов', exact: true })
  const historyDialog = page.getByRole('dialog', { name: 'История чатов' })
  await openHistory.click()
  await historyDialog.getByRole('button', { name: /Как связаны эти материалы/ }).click()
  await expect(historyDialog).toHaveCount(0)
  await expect(page.locator('.studySelectedFiles li')).toHaveText([method, secret])
  await expect(page.getByText('Прошлый ответ', { exact: true })).toBeVisible()
  await page.getByRole('textbox', { name: 'Сообщение помощнику' }).fill('Продолжим')
  const request = page.waitForRequest((req) => req.method() === 'POST' && req.url().includes('material_ids='))
  await page.getByRole('button', { name: 'Отправить' }).click()
  expect((await request).postDataJSON()).toMatchObject({ revision: 1, message: 'Продолжим' })
  await expect(page.getByText('Ответ на продолжение', { exact: true })).toBeVisible()
  await expect.poll(() => historyLoads).toBe(2)
  await openHistory.click()
  await expect(historyDialog.getByRole('button', { name: /Как связаны эти материалы/ })).toHaveAttribute('aria-current', 'true')
})

test('Множественный перенос в новую папку доступен на телефоне без мыши', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const calls = await fixture(page)
  await page.getByRole('button', { name: 'Меню', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: /^ИСИТ/ }).click()
  for (const name of [method, report]) {
    await page.getByRole('button', { name: 'Выбрать ' + name }).focus()
    await page.keyboard.press('Space')
  }
  await page.getByRole('button', { name: 'Переместить выбранные (2)', exact: true }).click()
  await page.getByLabel('Куда переместить').selectOption('new')
  await page.getByLabel('Название папки').fill('ЛР4 — Проектирование')
  await page.getByRole('button', { name: 'Переместить', exact: true }).click()
  await fileFolder(page, 'ЛР4 — Проектирование').click()
  await expect(materialButton(page, method)).toBeVisible()
  await expect(materialButton(page, report)).toBeVisible()
  await expect(materialButton(page, note)).toHaveCount(0)
  expect(calls.moves[0]).toMatchObject({
    material_ids: ['m1', 'm2'],
    expected_folders: { m1: null, m2: null },
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await shot(page, 'smart-folder-mobile')
})

test('Перетаскивание подтверждается и материал можно вернуть в предмет через меню', async ({ page }) => {
  const calls = await fixture(page)
  await openSubject(page)
  const data = await page.evaluateHandle(() => new DataTransfer())
  const card = page.locator('.card').filter({ hasText: method })
  const tile = page.locator('.folderTile').filter({ hasText: lab.name })
  await card.dispatchEvent('dragstart', { dataTransfer: data })
  await tile.dispatchEvent('dragover', { dataTransfer: data })
  await tile.dispatchEvent('drop', { dataTransfer: data })
  await page.getByRole('dialog').getByRole('button', { name: 'Переместить', exact: true }).click()
  await fileFolder(page, lab.name).click()
  await page.getByRole('button', { name: 'Действия · ' + method }).click()
  await page.getByRole('button', { name: 'Переместить в папку' }).click()
  await page.getByRole('button', { name: 'Переместить', exact: true }).click()
  await expect(materialButton(page, method)).toHaveCount(0)
  expect(calls.moves.map((call) => call.folder_id)).toEqual([lab.id, null])
})

test('Неудачный перенос оставляет исходные материалы и повтор использует тот же запрос', async ({
  page,
}) => {
  const calls = await fixture(page, { conflict: true })
  await openSubject(page)
  await page.getByRole('button', { name: 'Действия · ' + report }).click()
  await page.getByRole('button', { name: 'Переместить в папку' }).click()
  await page.getByLabel('Куда переместить').selectOption(lab.id)
  await page.getByRole('button', { name: 'Переместить', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Материалы уже перемещены')
  await page.getByRole('button', { name: 'Переместить', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Материалы уже перемещены')
  expect(calls.moves[0].request_id).toBe(calls.moves[1].request_id)
  await page.getByRole('button', { name: 'Отмена', exact: true }).click()
  await expect(materialButton(page, report)).toBeVisible()
})

test('Предложенная папка создаётся с новым названием и без снятой заметки', async ({ page }) => {
  const calls = await fixture(page, { proposals: [proposal()] })
  await openSubject(page)
  await expect(page.getByText('Есть 1 предложение по организации')).toBeVisible()
  await shot(page, 'smart-folders-desktop')
  await page.getByRole('button', { name: 'Посмотреть', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('Совпал номер работы')
  await page.getByLabel('Название папки').fill('ЛР4 — Проектирование')
  for (const name of [method, report, note])
    await page.getByRole('checkbox', { name, exact: true }).uncheck()
  await expect(page.getByRole('button', { name: 'Создать и переместить' })).toBeDisabled()
  for (const name of [method, report]) await page.getByRole('checkbox', { name, exact: true }).check()
  await shot(page, 'smart-folders-proposal')
  await page.getByRole('button', { name: 'Создать и переместить' }).click()
  await expect(page.getByText('Нет новых предложений.')).toBeVisible()
  await page.getByRole('button', { name: 'Закрыть' }).click()
  await expect(materialButton(page, note)).toBeVisible()
  expect(calls.organization[0]).toEqual({
    action: 'accept',
    name: 'ЛР4 — Проектирование',
    material_ids: ['m1', 'm2'],
  })
})

test('Отложенная подсказка доступна в списке, отклонённая больше не показывается', async ({ page }) => {
  const calls = await fixture(page, { proposals: [proposal()] })
  await openSubject(page)
  await page.getByRole('button', { name: 'Посмотреть', exact: true }).click()
  await page.getByRole('button', { name: 'Не сейчас' }).click()
  await expect(page.getByText(/Отложено/)).toBeVisible()
  await page.getByRole('button', { name: 'Больше не предлагать' }).click()
  await expect(page.getByText('Нет новых предложений.')).toBeVisible()
  await page.getByRole('button', { name: 'Закрыть' }).click()
  await expect(page.getByLabel('Умные подсказки')).toHaveCount(0)
  expect(calls.organization.map((call) => call.action)).toEqual(['snooze', 'dismiss'])
})

test('После добавления предлагается существующая папка без модального окна', async ({ page }) => {
  const calls = await fixture(page)
  await openSubject(page)
  await addNote(page, 'Схема ЛР4')
  await page.getByRole('button', { name: 'Добавить', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText(/Возможно, этот материал относится к/)).toBeVisible()
  await page.getByRole('button', { name: 'Добавить в ЛР4', exact: true }).click()
  await fileFolder(page, lab.name).click()
  await expect(materialButton(page, 'Схема ЛР4')).toBeVisible()
  expect(calls.organization[0]).toEqual({ action: 'accept', material_ids: ['m6'] })
})

test('Пропуск подсказки для новой загрузки не перемещает материал и сохраняет отказ', async ({
  page,
}) => {
  const calls = await fixture(page)
  await openSubject(page)
  await addNote(page, 'Схема ЛР4')
  await page.getByRole('button', { name: 'Добавить', exact: true }).click()
  await page.getByRole('button', { name: 'Пропустить', exact: true }).click()
  await expect(page.getByLabel('Умные подсказки')).toHaveCount(0)
  await expect(materialButton(page, 'Схема ЛР4')).toBeVisible()
  expect(calls.organization[0]).toEqual({ action: 'dismiss' })
  await page.reload()
  await openSubject(page)
  await expect(page.getByLabel('Умные подсказки')).toHaveCount(0)
  await expect(materialButton(page, 'Схема ЛР4')).toBeVisible()
})

test('Явный выбор без папки отличается от загрузки с выбором по умолчанию', async ({ page }) => {
  const calls = await fixture(page)
  await openSubject(page)
  await addNote(page, 'Без подсказок')
  await page.locator('select[name=folder_id]').selectOption('unfiled')
  await page.getByRole('button', { name: 'Добавить', exact: true }).click()
  await expect(materialButton(page, 'Без подсказок')).toBeVisible()
  await addNote(page, 'Обычная заметка')
  await page.getByRole('button', { name: 'Добавить', exact: true }).click()
  await expect(materialButton(page, 'Обычная заметка')).toBeVisible()
  expect(calls.created[0]).toMatch(/name="keep_unfiled"\r\n\r\ntrue/)
  expect(calls.created[1]).not.toContain('keep_unfiled')
  await page.getByRole('button', { name: 'Действия · Обычная заметка' }).click()
  await page.getByRole('button', { name: 'Изменить' }).click()
  await page.locator('select[name=folder_id]').selectOption('unfiled')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(calls.patched[0]).toEqual({
    folder_id: null,
    expected_folder_id: null,
    expected_subject_id: subject.id,
  })
})

test('Обычная смена предмета автоматически сбрасывает старую папку без явного отказа', async ({
  page,
}) => {
  const calls = await fixture(page)
  await openSubject(page)
  await fileFolder(page, lab.name).click()
  await page.getByRole('button', { name: 'Действия · ' + sample }).click()
  await page.getByRole('button', { name: 'Изменить' }).click()
  await page.locator('select[name=subject_id]').selectOption(otherSubject.id)
  await expect(page.locator('select[name=folder_id]')).toHaveValue('')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(calls.patched[0]).toEqual({
    subject_id: otherSubject.id,
    expected_subject_id: subject.id,
    expected_folder_id: lab.id,
  })
})

test('Поиск показывает папку и материал с путём, старый запрос исчезает после переименования', async ({
  page,
}) => {
  await fixture(page)
  await page.getByLabel('Поиск по базе').fill(lab.name)
  await expect(fileFolder(page, lab.name)).toBeVisible()
  await expect(page.locator('.card .subject')).toHaveText('ИСИТ / ЛР4')
  await actions(page, lab.name).click()
  await page.getByRole('button', { name: 'Переименовать папку' }).click()
  await page.getByLabel('Название папки').fill('Практикум')
  await page.getByRole('button', { name: 'Сохранить название' }).click()
  await expect(page.getByText('Ничего не найдено')).toBeVisible()
  await page.getByLabel('Поиск по базе').fill('Практикум')
  await fileFolder(page, 'Практикум').click()
  await expect(materialButton(page, sample)).toBeVisible()
})

test('Ссылка на папку копируется и отзывается независимо от ссылки на базу', async ({ page }) => {
  const calls = await fixture(page)
  await openSubject(page)
  await actions(page, lab.name).click()
  await page.getByRole('button', { name: 'Поделиться папкой' }).click()
  await expect(page.getByRole('dialog')).toContainText('текущее содержимое этой папки')
  await page.getByRole('button', { name: 'Получить ссылку' }).click()
  await expect(page.getByLabel('Ссылка на папку')).toHaveValue('https://example.invalid/share/test')
  await page.getByRole('button', { name: 'Отозвать ссылку' }).click()
  await expect(page.getByRole('dialog')).toContainText('Ссылка отозвана')
  expect(calls.shares).toEqual(['POST /folders/f1/share-link', 'DELETE /folders/f1/share-link'])
})

test('Просмотр по ссылке ограничен папкой, её можно скопировать и увидеть повторное совпадение', async ({
  page,
}) => {
  const calls = await fixture(page, { guest: true })
  await expect(page.getByRole('button', { name: /Добавить материал|Новая папка/ })).toHaveCount(0)
  await expect(page.getByText(secret)).toHaveCount(0)
  await materialButton(page, sample).click()
  await expect(page.getByRole('dialog')).toContainText('Синтетическая заметка')
  await page.getByRole('button', { name: 'Закрыть' }).click()
  for (const status of ['Сохранено', 'Уже в вашей базе']) {
    await page.getByRole('button', { name: 'Сохранить папку', exact: true }).click()
    await expect(page.getByText(status, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Готово' }).click()
  }
  expect(calls.scopes.length).toBeGreaterThanOrEqual(6)
  expect(new Set(calls.scopes)).toEqual(new Set([lab.id]))
  expect(calls.imports).toEqual(
    Array(2).fill({ source_workspace_id: 'w1', source_folder_id: lab.id, scope_folder_id: lab.id }),
  )
})


test('Цифровой помощник предлагает выбрать файл или папку перед открытием чата на мобильном', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await fixture(page)
  await page.route('https://auth.openai.com/**', (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>Проверка перехода к ChatGPT</h1>' }),
  )
  const entry = page.getByRole('button', { name: 'Подготовиться с помощником', exact: true })
  await expect(entry).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
  await entry.click()
  await expect(page.getByRole('heading', { name: 'Цифровой помощник', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Выбери материал для разбора' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Сообщение помощнику' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Подключение ChatGPT' })).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Выбрать файл', exact: true }).click()
  const picker = page.getByRole('dialog')
  await picker.getByLabel('Поиск по файлам').fill(secret)
  const infoRequest = page.waitForRequest((req) => req.url().includes('/assistant?material_id=m5'))
  await picker.getByRole('button', { name: new RegExp(secret) }).click()
  await infoRequest
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText(secret, { exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Сообщение помощнику' })).toBeDisabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  await expect(page.getByRole('dialog').getByText('demo@example.test')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Открыть настройки аккаунта' }).click()
  const signIn = page.getByRole('dialog').getByRole('button', { name: 'Войти через ChatGPT' })
  await expect(signIn).toBeVisible()
  await signIn.click()
  await expect(page.getByRole('heading', { name: 'Проверка перехода к ChatGPT' })).toBeVisible()
})


test('Поиск файла находит текст и длинный диалог помещается в рабочую область', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await fixture(page)
  await page.route('**/assistant/chatgpt', route => route.fulfill({ json: { connected: true, email: '' } }))
  await page.route('**/assistant/chatgpt/models', route => route.fulfill({ json: [{ id: 'm', name: 'GPT' }] }))
  await page.route('**/search?*', route => {
    const query = new URL(route.request().url()).searchParams.get('q')
    return query === 'термин из текста'
      ? route.fulfill({ json: { items: [{ material_id: 'm5' }], folders: [] } })
      : route.fallback()
  })
  await page.route('**/assistant?material_id=m5', route => route.fulfill({ json: {
    folder: secret, pending: 0, revision: 1,
    turns: [{ role: 'user', content: 'Вопрос' }, { role: 'assistant', content: 'Длинный ответ.\n'.repeat(90) }],
  } }))
  await page.goto('/?view=ai')
  await page.getByRole('button', { name: 'Выбрать файл' }).click()
  const picker = page.getByRole('dialog')
  await picker.getByLabel('Поиск по файлам').fill('термин из текста')
  await picker.getByRole('button', { name: new RegExp(secret) }).click()
  await expect(page.getByText('Длинный ответ.', { exact: true }).first()).toBeVisible()
  expect(await page.evaluate(() => {
    const pane = document.querySelector('.assistantMessages')!
    const form = document.querySelector('.assistantInput')!.getBoundingClientRect()
    return pane.scrollHeight > pane.clientHeight &&
      document.documentElement.scrollHeight === innerHeight &&
      document.documentElement.scrollWidth === innerWidth &&
      form.top >= 0 && form.bottom <= innerHeight
  })).toBe(true)
})

test('Счётчик остаётся рядом с последним словом при переносе заголовка', async ({ page }) => {
  await fixture(page)
  for (const subjectName of [subject.name, otherSubject.name]) {
    await page.setViewportSize({ width: 1470, height: 800 })
    await openSubject(page, subjectName)
    const heading = page.getByRole('heading', { name: new RegExp(subjectName + ' \\d+') })
    await expect(heading).toBeVisible()
    await page.evaluate(() => document.fonts.ready)

    for (const width of [1470, 1440, 1200, 1120, 980, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await expect.poll(() => heading.evaluate((element) => {
        const ending = element.querySelector('.headingTitleEnd')!
        const text = ending.querySelector('.headingTitleWord')!.firstChild!
        const range = document.createRange()
        range.setStart(text, text.textContent!.length - 1)
        range.setEnd(text, text.textContent!.length)
        const word = range.getBoundingClientRect()
        const count = ending.querySelector('small')!.getBoundingClientRect()
        return count.left >= word.right - 1 &&
          count.top < word.bottom && count.bottom > word.top &&
          document.documentElement.scrollWidth <= innerWidth
      }), { message: 'Счётчик должен остаться на строке последнего слова при ширине ' + width }).toBe(true)
    }
  }
})


test('Предмет показывает файлы из всех папок и фильтрует их без перехода', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await fixture(page)
  await page.getByRole('button', { name: 'Меню', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: /^ИСИТ/ }).click()
  const folderPicker = page.getByLabel('Папка', { exact: true })
  await expect(folderPicker).toHaveValue('')
  await expect(page.locator('.card')).toHaveCount(4)
  await expect(page.locator('.card').filter({ hasText: sample }).locator('.subject')).toHaveText(lab.name)
  await expect(page.locator('.card').filter({ hasText: method }).locator('.subject')).toHaveText('Без папки')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)

  await folderPicker.selectOption(lab.id)
  await expect(page.locator('.card')).toHaveCount(1)
  await expect(materialButton(page, sample)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'ИСИТ 1', exact: true })).toBeVisible()
  await folderPicker.selectOption('unfiled')
  await expect(page.locator('.card')).toHaveCount(3)
  await expect(materialButton(page, sample)).toHaveCount(0)
  await folderPicker.selectOption('')
  await expect(page.locator('.card')).toHaveCount(4)

  await fileFolder(page, lab.name).click()
  await expect(page.getByRole('heading', { name: 'ЛР4 1', exact: true })).toBeVisible()
  await expect(folderPicker).toHaveCount(0)
})
