import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import worker from './dist/server/index.js'
const db = new DatabaseSync(':memory:')
db.exec(readFileSync('drizzle/0000_library.sql', 'utf8'))
db.exec(readFileSync('drizzle/0001_workspace_tags.sql', 'utf8'))
db.exec(readFileSync('drizzle/0002_file_cleanup.sql', 'utf8'))
const objects = new Map()
const env = {
  DB: {
    prepare(sql) {
      return {
        bind(...args) {
          const q = db.prepare(sql)
          return {
            first: () => q.get(...args),
            all: () => ({ results: q.all(...args) }),
            run: () => q.run(...args),
          }
        },
      }
    },
    batch(queries) {
      db.exec('begin')
      const results = queries.map((q) => q.all())
      db.exec('commit')
      return results
    },
  },
  BUCKET: {
    put: (k, v) => objects.set(k, v),
    get: (k) => ({ body: objects.get(k) }),
    delete: (k) => {
      assert.match(k, /^uploads\//)
      objects.delete(k)
    },
  },
}
const origin = 'https://example.test'
async function call(path, user, method = 'GET', body, token = '', status = 200) {
  const headers = { origin, 'x-polka-share': token }
  if (user) headers['oai-authenticated-user-id'] = user
  const res = await worker.fetch(
    new Request(origin + path, {
      method,
      headers,
      body: body instanceof FormData ? body : JSON.stringify(body),
    }),
    env,
  )
  assert.equal(res.status, status, path + ' ' + method + ' ' + res.status)
  if (res.headers.get('content-type')?.includes('application/json')) return res.json()
  return res
}
const base = '/api/workspaces/'
test('Гость открывает материалы и находит страницу без авторизации', async () => {
  const root = await call('/')
  assert.ok((await root.text()).includes('Полка'))
  const demo = base + 'demo/'
  assert.equal((await call(demo + 'materials')).length, 8)
  const { items } = await call(demo + 'search?q=преобразование%20Фурье')
  assert.equal(items[0].page, 2)
  assert.equal((await call(demo + 'search?q=лекции%20Лычкова')).items.length, 2)
  assert.ok((await (await call(items[0].open_url)).text()).startsWith('%PDF-'))
  await call(demo + 'subjects', 'a', 'POST', { name: 'X' }, '', 403)
})
test('Две базы, PDF, импорт, дубли, переименование и отзыв доступа', async () => {
  const [a, b] = await Promise.all(
    ['a', 'b'].map(async (u) => base + (await call('/api/me', u)).workspace_id + '/'),
  )
  const subj = (base, u) => call(base + 'subjects', u, 'POST', { name: 'Анализ' }, '', 201)
  const subjectA = await subj(a, 'a'),
    subjectB = await subj(b, 'b')
  const form = new FormData()
  form.set('title', 'Тестовая лекция')
  form.set('tag_id', 'lecture')
  form.set('subject_id', subjectA.id)
  form.set('file', new Blob([readFileSync('samples/signals.pdf')]), 'test.pdf')
  form.set('pages', JSON.stringify(['Вступление: сигналов', 'Анализ сигналов']))
  const m = await call(a + 'materials', 'a', 'POST', form, '', 201)
  await call(m.open_url, 'b', 'GET', undefined, '', 404)
  const share = await call(a + 'share-link', 'a', 'POST')
  assert.equal((await call(a + 'share-link', 'a', 'POST')).url, share.url)
  const token = share.url.split('/').pop()
  const src = (await call('/api/share/' + token + '/accept', null, 'POST')).workspace_id
  const found = await call(a + 'search?q=сигналов', null, 'GET', undefined, token)
  assert.equal(found.items[0].page, 1)
  assert.deepEqual(found.items[0].pages, [1, 2])
  await call(found.items[0].open_url)
  const data = { subject_id: subjectB.id, source_workspace_id: src, items: [{ material_id: m.id }] }
  const save = async () => (await call(b + 'imports', 'b', 'POST', data, token)).items[0]
  const copy = await save()
  await call(a + 'materials/' + m.id, 'b', 'DELETE', undefined, token, 403)
  assert.equal(copy.status, 'imported')
  assert.equal((await save()).status, 'already_exists')
  const target = b + 'materials/' + copy.material_id
  await call(target, 'b', 'PATCH', { title: 'Спектр' })
  assert.equal((await call(b + 'search?q=спектр', 'b')).items[0].material_id, copy.material_id)
  await call(a + 'share-link', 'a', 'DELETE', undefined, '', 204)
  await call(found.items[0].open_url, null, 'GET', undefined, '', 404)
  await call(b + 'imports', 'b', 'POST', data, token, 404)
  await call(a + 'materials/' + m.id, 'a', 'DELETE', undefined, '', 204)
  await call(a + 'materials/' + m.id, 'a', 'GET', undefined, '', 404)
  assert.deepEqual(
    Buffer.from(await (await call(target + '/file', 'b')).arrayBuffer()),
    readFileSync('samples/signals.pdf'),
  )
  const key = db.prepare('SELECT object_key FROM materials WHERE id=?').get(copy.material_id).object_key
  assert.ok(objects.has(key))
  const demos = {
    subject_id: subjectB.id,
    source_workspace_id: 'demo',
    items: [{ material_id: 'signals' }, { material_id: 'gravity' }],
  }
  assert.deepEqual(
    (await call(b + 'imports', 'b', 'POST', demos)).items.map((m) => m.status),
    ['already_exists', 'imported'],
  )
  await call(target, 'b', 'DELETE', undefined, '', 204)
  assert.equal(objects.has(key), false, 'Последняя копия должна удалять файл из R2')
  await call(target + '/file', 'b', 'GET', undefined, '', 404)
})

test('Сбой R2 сохраняет задание до следующей записи, примеры и заметки не удаляют файлы', async () => {
  const user = 'retry'
  const own = base + (await call('/api/me', user)).workspace_id + '/'
  const { id } = await call(own + 'subjects', user, 'POST', { name: 'Физика' }, '', 201)
  const form = new FormData()
  form.set('title', 'Файл')
  form.set('tag_id', 'lecture')
  form.set('subject_id', id)
  form.set('file', new Blob([readFileSync('samples/signals.pdf')]), 'test.pdf')
  const m = await call(own + 'materials', user, 'POST', form, '', 201)
  const key = db.prepare('SELECT object_key FROM materials WHERE id=?').get(m.id).object_key
  const queue = () => db.prepare('SELECT object_key FROM pending_file_deletes').all().map(r => r.object_key)
  const remove = env.BUCKET.delete
  const attempts = []
  try {
    env.BUCKET.delete = (k) => {
      attempts.push(k)
      if (attempts.length === 1) throw Error('R2 offline')
      remove(k)
    }
    await call(own + 'materials/' + m.id, user, 'DELETE', undefined, '', 204)
    assert.deepEqual(queue(), [key])
    assert.ok(objects.has(key))
    form.delete('file')
    form.set('note_text', 'Конспект')
    const note = await call(own + 'materials', user, 'POST', form, '', 201)
    assert.deepEqual(queue(), [])
    assert.equal(objects.has(key), false)
    await call(own + 'materials/' + note.id, user, 'DELETE', undefined, '', 204)
    const demo = await call(own + 'imports', user, 'POST', {
      subject_id: id, source_workspace_id: 'demo', items: [{ material_id: 'signals' }],
    })
    await call(own + 'materials/' + demo.items[0].material_id, user, 'DELETE', undefined, '', 204)
    await call(base + 'demo/materials/signals/file')
    assert.deepEqual(attempts, [key, key])
    assert.deepEqual(queue(), [])
  } finally {
    env.BUCKET.delete = remove
  }
})

test('Личные теги доступны по ссылке только для чтения и переносятся при импорте', async () => {
  const [a, b] = await Promise.all(
    ['alice', 'bob'].map(async (u) => base + (await call('/api/me', u)).workspace_id + '/'),
  )
  const tag = await call(a + 'tags', 'alice', 'POST', { name: '  Билеты  ' }, '', 201)
  assert.equal(tag.name, 'Билеты')
  assert.deepEqual(await call(a + 'tags', 'alice', 'POST', { name: 'БИЛЕТЫ' }), tag)
  assert.equal((await call(a + 'tags', 'alice', 'POST', { name: 'Лекция' })).id, 'lecture')
  await call(a + 'tags', 'alice', 'POST', { name: '   ' }, '', 422)
  assert.equal((await call(b + 'tags', 'bob')).length, 5)
  const sid = async (path, u) =>
    (await call(path + 'subjects', u, 'POST', { name: 'Физика' }, '', 201)).id
  const form = new FormData()
  form.set('title', 'Атомы')
  form.set('tag_id', tag.id)
  form.set('note_text', 'Строение атома')
  const dest = await sid(b, 'bob')
  form.set('subject_id', dest)
  await call(b + 'materials', 'bob', 'POST', form, '', 422)
  form.set('subject_id', await sid(a, 'alice'))
  const m = await call(a + 'materials', 'alice', 'POST', form, '', 201)
  const token = (await call(a + 'share-link', 'alice', 'POST')).url.split('/').pop()
  await call(a + 'tags', 'bob', 'POST', { name: 'Другой' }, token, 403)
  assert.equal((await call(a + 'tags', null, 'GET', undefined, token)).length, 6)
  const data = { subject_id: dest, source_workspace_id: a.split('/')[3], items: [{ material_id: m.id }] }
  const saved = (await call(b + 'imports', 'bob', 'POST', data, token)).items[0]
  assert.equal(saved.status, 'imported')
  assert.equal((await call(b + 'imports', 'bob', 'POST', data, token)).items[0].status, 'already_exists')
  await call(a + 'share-link', 'alice', 'DELETE', undefined, '', 204)
  const ownTags = await call(b + 'tags', 'bob')
  assert.equal(ownTags.length, 6)
  assert.notEqual(ownTags.find((t) => t.name === 'Билеты').id, tag.id)
  assert.equal((await call(b + 'search?q=билеты', 'bob')).items[0].material_id, saved.material_id)
})

test('Словарь понятий открывает нужное место для перефразированного вопроса', async () => {
  const demo = base + 'demo/'
  const search = async (q) => (await call(demo + 'search?q=' + encodeURIComponent(q))).items
  const [signal] = await search('Как узнать, из каких колебаний складывается сигнал?')
  assert.equal(signal.material_id, 'signals')
  assert.equal(signal.page, 2)
  const [optic] = await search('Почему луч меняет направление при переходе из воды в воздух?')
  assert.equal(optic.material_id, 'optics')
  assert.equal(optic.page, null)
  const [pendulum] = await search('От чего зависят качания груза на нити?')
  assert.equal(pendulum.material_id, 'gravity')
})

test('Поиск понятий не заменяет точные ответы и не видит закрытую базу', async () => {
  const demo = base + 'demo/'
  const search = (path, q) => path + 'search?q=' + encodeURIComponent(q)
  assert.deepEqual((await call(search(demo, 'Период маятника'))).items.map((m) => m.id), ['gravity'])
  assert.deepEqual((await call(search(demo, 'фотометрия гуся с картоном'))).items, [])
  const { workspace_id } = await call('/api/me', 'concept-owner')
  const own = base + workspace_id + '/'
  const subject = await call(own + 'subjects', 'concept-owner', 'POST', { name: 'Физика' }, '', 201)
  const form = new FormData()
  form.set('title', 'Моя рефракция')
  form.set('tag_id', 'lecture')
  form.set('subject_id', subject.id)
  form.set('note_text', 'Закон Снеллиуса связывает углы на границе сред.')
  const privateCard = await call(own + 'materials', 'concept-owner', 'POST', form, '', 201)
  assert.deepEqual((await call(search(own, 'Почему луч отклоняется?'), 'concept-owner')).items.map((m) => m.id), [privateCard.id])
  await call(search(own, 'Почему луч отклоняется?'), 'concept-stranger', 'GET', undefined, '', 404)
  const token = (await call(own + 'share-link', 'concept-owner', 'POST')).url.split('/').pop()
  assert.equal((await call(search(own, 'Почему луч отклоняется?'), null, 'GET', undefined, token)).items[0].id, privateCard.id)
  await call(own + 'share-link', 'concept-owner', 'DELETE', undefined, '', 204)
  await call(search(own, 'Почему луч отклоняется?'), null, 'GET', undefined, token, 404)
})

async function localBrowser(run) {
  const { createServer } = await import('node:http')
  const { chromium, expect } = await import('@playwright/test')
  const server = createServer(async (req, res) => {
    try {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = Buffer.concat(chunks)
      const headers = new Headers(req.headers)
      headers.delete('oai-authenticated-user-id')
      // Only this loopback test process injects a synthetic Sites account.
      const session = headers.get('x-polka-test-session')
      if (session === 'ocr-ok' || session === 'ocr-offline') {
        headers.set('oai-authenticated-user-id', 'playwright-fixture-' + session)
      }
      headers.delete('x-polka-test-session')
      const result = await worker.fetch(new Request('http://' + req.headers.host + req.url, {
        method: req.method,
        headers,
        ...(body.length ? { body } : {}),
      }), env)
      res.writeHead(result.status, Object.fromEntries(result.headers))
      res.end(Buffer.from(await result.arrayBuffer()))
    } catch (error) {
      res.writeHead(500).end(String(error))
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
    await run(browser, 'http://127.0.0.1:' + server.address().port, expect)
  } finally {
    await browser?.close()
    await new Promise((resolve) => server.close(resolve))
  }
}

const skipBrowser = process.env.POLKA_SITES_BROWSER !== '1'
test('В браузере гость находит страницу по смыслу, посторонний запрос ничего не показывает',
  { skip: skipBrowser, timeout: 50000 }, async () => {
    await localBrowser(async (browser, url, expect) => {
      const page = await browser.newPage()
      await page.goto(url + '/share/demo')
      const search = page.getByLabel('Поиск по базе')
      await search.fill('Как узнать, из каких колебаний складывается сигнал?')
      await page.getByRole('button', { name: 'Открыть Из чего состоит звук?, стр. 2' }).click()
      await expect(page.getByLabel('Страница 2')).toBeVisible()
      await page.keyboard.press('Escape')
      await search.fill('история выращивания секвойи')
      await expect(page.locator('.card')).toHaveCount(0)
    })
  })

async function addBrowserSample(page, title, expect) {
  await page.getByRole('button', { name: 'Добавить материал', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Выберите файл').setInputFiles('samples/derivative.png')
  await dialog.getByLabel('Название', { exact: true }).fill(title)
  await dialog.getByPlaceholder('Название предмета').fill('Математика')
  await dialog.locator('select[name=tag_id]').selectOption('lecture')
  await dialog.getByRole('button', { name: 'Добавить', exact: true }).click()
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible({ timeout: 70000 })
}

test('Браузерный OCR индексирует надпись с фото и не отправляет файл наружу',
  { skip: skipBrowser, timeout: 85000 }, async () => {
    await localBrowser(async (browser, url, expect) => {
      const context = await browser.newContext()
      const outbound = []
      context.on('request', (req) => {
        if (!req.url().startsWith(url + '/') && /^https?:/.test(req.url()))
          outbound.push([req.method(), req.postData()])
      })
      // Attach the fixture session only to the loopback origin, never CDN assets.
      await context.route(url + '/api/**', (route) => route.continue({
        headers: { ...route.request().headers(), 'x-polka-test-session': 'ocr-ok' },
      }))
      const page = await context.newPage()
      await page.goto(url)
      await addBrowserSample(page, 'Первый снимок', expect)
      await page.getByLabel('Поиск по базе').fill('производная произведения')
      await expect(page.getByRole('heading', { name: 'Первый снимок', exact: true })).toBeVisible()
      assert.ok(outbound.every(([verb, payload]) => verb === 'GET' && payload === null))
    })
  })

test('При недоступном браузерном OCR файл остаётся доступен по метаданным',
  { skip: skipBrowser, timeout: 85000 }, async () => {
    await localBrowser(async (browser, url, expect) => {
      const context = await browser.newContext()
      await context.route(url + '/api/**', (route) => route.continue({
        headers: { ...route.request().headers(), 'x-polka-test-session': 'ocr-offline' },
      }))
      const page = await context.newPage()
      // Block the OCR worker before any program/language needs to be loaded.
      await page.route(/worker\.min-[^/]+\.js$/, (route) => route.abort())
      await page.goto(url)
      await addBrowserSample(page, 'Резервный снимок', expect)
      const search = page.getByLabel('Поиск по базе')
      await search.fill('резервный снимок')
      await expect(page.getByRole('heading', { name: 'Резервный снимок', exact: true })).toBeVisible()
      await search.fill('производная произведения')
      await expect(page.getByText('Ничего не найдено')).toBeVisible()
    })
  })
