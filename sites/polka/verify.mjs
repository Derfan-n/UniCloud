import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import worker from './dist/server/index.js'
const db = new DatabaseSync(':memory:')
db.exec(readFileSync('drizzle/0000_library.sql', 'utf8'))
db.exec(readFileSync('drizzle/0001_workspace_tags.sql', 'utf8'))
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
  BUCKET: { put: (k, v) => objects.set(k, v), get: (k) => ({ body: objects.get(k) }) },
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
  const demos = {
    subject_id: subjectB.id,
    source_workspace_id: 'demo',
    items: [{ material_id: 'signals' }, { material_id: 'gravity' }],
  }
  assert.deepEqual(
    (await call(b + 'imports', 'b', 'POST', demos)).items.map((m) => m.status),
    ['already_exists', 'imported'],
  )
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
