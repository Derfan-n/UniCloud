const defaults = {
  lecture: 'лекция',
  seminar: 'семинар',
  notes: 'конспект',
  'lab-prep': 'подготовка к лабораторной',
  report: 'отчёт',
}
const mime = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}
const demoSubjects = [
  'Сигналы и системы',
  'Высшая математика',
  'Физика',
  'Алгоритмы',
  'История архитектуры',
  'Английский язык',
].map((name, i) => ({ name, id: 's' + i }))
const demo = [
  [
    'signals.pdf',
    0,
    'Из чего состоит звук?',
    'lecture',
    'А. В. Лычков',
    [
      'Микрофон превращает колебания воздуха в сигнал. Сложим две синусоиды с частотами 2 и 6 Гц.',
      'Преобразование Фурье показывает, какие частоты входят в сигнал. На спектре у каждой составляющей есть свой пик.',
    ],
  ],
  [
    'derivative.png',
    1,
    'Производная произведения',
    'seminar',
    null,
    ['Правило дифференцирования. Производная произведения равна сумме двух слагаемых.'],
  ],
  [
    'optics.jpg',
    2,
    'Геометрическая оптика',
    'lab-prep',
    null,
    ['Закон преломления света. Углы отсчитывают от нормали к границе сред.'],
  ],
  [
    'algorithms.docx',
    3,
    'Алгоритмы сортировки',
    'seminar',
    null,
    ['Сортировка вставками и сортировка слиянием. Сравните число сравнений и перестановок на массиве.'],
  ],
  [
    'arches.note',
    4,
    'Как устроена арка',
    'notes',
    null,
    [
      'Арка передаёт нагрузку на опоры. Каменные блоки работают преимущественно на сжатие. Центральный верхний блок называется замковым камнем.\n\nНа семинаре сравните полуциркульную и стрельчатую арки. При одинаковом пролёте у какой из них больше высота подъёма?',
    ],
  ],
  [
    'english.note',
    5,
    'Present perfect и past simple',
    'notes',
    null,
    [
      'I have lost my key. Сейчас у меня нет ключа. Время события не указано.\n\nI lost my key yesterday. Я потерял ключ вчера. Здесь уже известно, когда это случилось.\n\nДля практики придумайте по одной фразе со словами already и last week.',
    ],
  ],
  [
    'sampling.note',
    0,
    'Теорема отсчётов',
    'lecture',
    'А. В. Лычков',
    [
      'Частота дискретизации должна превышать удвоенную максимальную частоту сигнала с ограниченным спектром.\n\nПример. Для диапазона до 20 кГц выбирают частоту выше 40 кГц. При записи музыки часто используют 44,1 кГц.',
    ],
  ],
  [
    'gravity.note',
    2,
    'Период маятника',
    'report',
    null,
    [
      'При малых колебаниях период математического маятника равен 2π√(L/g).\n\nУвеличьте длину нити в четыре раза. Период удвоится. Для измерения засеките время десяти полных колебаний и разделите результат на десять.',
    ],
  ],
].map(([file, subject, title, tag_id, author, texts]) => {
  const file_type = file.split('.')[1],
    isNote = file_type === 'note'
  return {
    id: file.split('.')[0],
    subject_id: 's' + subject,
    title,
    tag_id,
    author,
    file_type,
    note_text: isNote ? texts[0] : null,
    pages: JSON.stringify(texts),
    object_key: isNote ? null : 'sample/' + file,
  }
})
const hash = async (input) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        typeof input === 'string' ? new TextEncoder().encode(input) : input,
      ),
    ),
    (v) => v.toString(16).padStart(2, '0'),
  ).join('')
const uid = () => crypto.randomUUID()
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const json = (v, status = 200) =>
  Response.json(v, { status, headers: { 'Cache-Control': 'private, no-store' } })
function fail(status = 404, message = 'Материал или база недоступны') {
  throw json({ error: { code: 'library_' + status, message } }, status)
}
function field(s, n = 200) {
  if (typeof s !== 'string' || !s.trim() || s.length > n) fail(422, 'Проверьте заполнение полей')
  return s.trim()
}
function stems(s) {
  return (
    s
      .toLowerCase()
      .replaceAll('ё', 'е')
      .match(/[a-zа-я0-9]+/g) || []
  ).map((w) =>
    w.length > 4
      ? w.replace(/(иями|ами|ого|ями|ии|ия|ию|ие|ая|ый|ой|ам|ом|ах|овка|ы|а|я|у|е|и|о)$/, '')
      : w,
  )
}
// Sites only binds D1 and R2. Small symmetric teaching vocabularies handle
// useful paraphrases locally, without pretending to have the Docker E5 recall.
const concepts = [
  [
    /фурье|спектральн[а-я]* анализ|(разлож[а-я]*|из каких|какие|состав[а-я]*).*(сигнал|колебан|волн|синусоид|частот)|сигнал.*(разлож|гармоник)/u,
    /фурье|спектральн[а-я]* анализ|спектр[а-я]*.{0,60}(пик|составляющ|гармоник)/u,
  ],
  [
    /преломл|рефракц|(луч|свет).*(границ|из воды|из воздуха|переход[а-я]* между|отклоня)/u,
    /преломл|рефракц|закон[а-я]* снеллиус/u,
  ],
  [
    /математическ[а-я]* маятник|((качан|колебан).*(нить|нити|груз))|((длин[а-я]* нит|груз).*(качан|колебан))/u,
    /маятник|длин[а-я]* нит[а-я]*.{0,35}период/u,
  ],
  [
    /производн[а-я]* произведен|(дифференцир|найти производн).*(множител|произведен)|правило лейбниц/u,
    /производн[а-я]* произведен|правило лейбниц/u,
  ],
  [
    /сортиров[а-я]* слиян|merge sort|сортиров[а-я]*.*(объедин[а-я]*|сли[вя][а-я]*).*(част|массив|списк)/u,
    /сортиров[а-я]* слиян|merge sort/u,
  ],
  [
    /теорем[а-я]* отсч[её]т|котельников|найквист|(частот[а-я]*|сколько раз).*(оцифр|дискретиз|брать отсч[её]т)/u,
    /теорем[а-я]* отсч[её]т|котельников|найквист|частот[а-я]* дискретизац/u,
  ],
]
function normalizedText(text) {
  return text.toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ')
}
function preview(text, words) {
  const lower = normalizedText(text)
  const word = words.find((word) => lower.includes(word))
  const pos = word ? Math.max(0, lower.indexOf(word) - 44) : 0
  return (pos ? '…' : '') + text.slice(pos, pos + 190) + (pos + 190 < text.length ? '…' : '')
}
function lookup(rows, subjects, q, card, tags) {
  q = normalizedText(q.slice(0, 1000))
  const words = [...new Set(stems(q))]
  if (!words.length) return []
  const activeConcepts = concepts.filter(([query]) => query.test(q))
  const exact = [],
    related = []
  for (const m of rows) {
    const subject = subjects.find((s) => s.id === m.subject_id)?.name || ''
    const meta = new Set(stems([m.title, subject, tags[m.tag_id], m.author].join(' ')))
    const matches = (set) => words.filter((w) => set.has(w)).length
    const score = matches(meta)
    const candidates = []
    let best = 0,
      snippet = null,
      page = null
    const pagesText = JSON.parse(m.pages)
    for (const [i, t] of pagesText.entries()) {
      const terms = new Set(stems(t)),
        n = matches(terms)
      if (!n || !words.every((w) => meta.has(w) || terms.has(w))) continue
      if (m.file_type === 'pdf') candidates.push([i + 1, n])
      if (n > best) {
        best = n
        snippet = preview(t, words)
        page = m.file_type === 'pdf' ? i + 1 : null
      }
    }
    if (best || score === words.length) {
      const pages = candidates
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([num]) => num)
      exact.push({
        ...card(m),
        material_id: m.id,
        subject,
        page,
        snippet,
        score: score * 2 + best,
        ...(pages.length > 1 ? { pages } : {}),
      })
      continue
    }
    const semantic = (text) =>
      activeConcepts.reduce((n, [, match]) => n + Number(match.test(normalizedText(text))), 0)
    if (!activeConcepts.length) continue
    const alternatives = pagesText.flatMap((text, i) => {
      const covered = semantic(text)
      if (!covered) return []
      return [{
        page: m.file_type === 'pdf' ? i + 1 : null,
        snippet: preview(text, words),
        score: covered * 10 + Math.min(matches(new Set(stems(text))), 9),
      }]
    }).sort((a, b) => b.score - a.score)
    const pages = alternatives.map((hit) => hit.page).filter(Boolean).slice(0, 3)
    const match = alternatives[0] || (semantic(m.title) && { page: null, snippet: null, score: 1 })
    if (match) related.push({
      ...card(m),
      material_id: m.id,
      subject,
      ...match,
      ...(pages.length > 1 ? { pages } : {}),
    })
  }
  return (exact.length ? exact : related).sort((a, b) => b.score - a.score).slice(0, 30)
}
async function handle(req, env) {
  const url = new URL(req.url),
    path = url.pathname,
    method = req.method
  if (!path.startsWith('/api/')) {
    const file = files[path === '/' || /^\/share\/[\w-]+\/?$/.test(path) ? '/index.html' : path]
    if (!Array.isArray(file)) fail()
    return new Response(bytes(file[1]), {
      headers: {
        'Content-Type': file[0],
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': path.startsWith('/assets/') ? 'public,max-age=31536000,immutable' : 'no-store',
      },
    })
  }
  if (
    method !== 'GET' &&
    (req.headers.get('origin') !== url.origin || req.headers.get('sec-fetch-site') === 'cross-site')
  )
    fail(403, 'Недопустимый источник')
  const user = req.headers.get('oai-authenticated-user-id')
  const own = user ? await hash('polka:' + user) : null
  const stmt = (sql, ...args) => env.DB.prepare(sql).bind(...args)
  const first = (sql, ...args) => stmt(sql, ...args).first()
  const all = async (sql, ...args) => (await stmt(sql, ...args).all()).results
  // R2 is outside D1 transactions. Keep failed deletes for the next material
  // change and always process the current upload first.
  async function cleanUploads(current) {
    try {
      const pending = await all(
        'SELECT object_key FROM pending_file_deletes ORDER BY (object_key=?) DESC, rowid LIMIT 5',
        current,
      )
      for (const { object_key: key } of pending) {
        try {
          await env.BUCKET.delete(key)
          await stmt('DELETE FROM pending_file_deletes WHERE object_key=?', key).run()
        } catch {
          console.warn('File cleanup deferred')
        }
      }
    } catch {
      console.warn('File cleanup queue unavailable')
    }
  }
  const token = req.headers.get('x-polka-share') || url.searchParams.get('access') || ''
  const allowed = async (ws) =>
    ws === 'demo' ||
    (token.length === 64 &&
      (await first('SELECT 1 FROM shares WHERE workspace=? AND token_key=?', ws, token)))
  if (path === '/api/me') return own ? json({ user_id: own, workspace_id: own }) : json(null, 401)
  const accept = path.match(/^\/api\/share\/([\w-]+)\/accept$/)
  if (accept && method === 'POST') {
    if (accept[1] === 'demo') return json({ workspace_id: 'demo' })
    const share = await first('SELECT workspace FROM shares WHERE token_key=?', accept[1])
    if (!share) fail()
    return json({ workspace_id: share.workspace })
  }
  const route = path.match(/^\/api\/workspaces\/([\w-]+)(?:\/([\w-]+))?(?:\/([\w-]+))?(\/file)?$/)
  if (!route) fail()
  const [, ws, op, id, file] = route,
    owner = own === ws
  if (!owner && !(await allowed(ws))) fail()
  if (!owner && method !== 'GET') fail(403, 'Доступ только для чтения')
  const subjects = () =>
    ws === 'demo'
      ? demoSubjects
      : all('SELECT id,name FROM subjects WHERE workspace=? ORDER BY rowid', ws)
  const list = (key) =>
    key === 'demo' ? demo : all('SELECT * FROM materials WHERE workspace=? ORDER BY rowid DESC', key)
  const requireSubject = async (sid) => {
    if (!(await first('SELECT 1 FROM subjects WHERE workspace=? AND id=?', ws, field(sid)))) fail()
  }
  const card = (m) => {
    const { id, title, subject_id, tag_id, author, file_type, note_text } = m
    const suffix =
      file_type === 'note'
        ? ''
        : '/file' + (!owner && ws !== 'demo' ? '?access=' + encodeURIComponent(token) : '')
    return {
      id,
      title,
      subject_id,
      tag_id,
      author,
      file_type,
      note_text,
      status: 'ready',
      open_url: '/api/workspaces/' + ws + '/materials/' + id + suffix,
    }
  }
  if (!op)
    return json({ id: ws, name: ws === 'demo' ? 'Примеры материалов' : 'Учебная база', can_edit: owner })
  const tagMap = async (workspace) => {
    if (workspace === 'demo') return defaults
    const saved = await all(
      'SELECT id,name FROM workspace_tags WHERE workspace=? ORDER BY name',
      workspace,
    )
    return { ...defaults, ...Object.fromEntries(saved.map((t) => [t.id, t.name])) }
  }
  // Same spelling within a workspace always yields the same key, including simultaneous imports.
  const customId = (name) => hash(ws + '/tag/' + name.toLowerCase())
  if (op === 'tags' && method === 'GET')
    return json(Object.entries(await tagMap(ws)).map(([id, name]) => ({ id, name })))
  if (op === 'tags' && method === 'POST') {
    const raw = (await req.json())?.name
    const name = field(typeof raw === 'string' ? raw.trim() : raw, 50)
    if (/[\x00-\x1f]/.test(name)) fail(422, 'Проверьте название тега')
    const standard = Object.entries(defaults).find(([, label]) => label === name.toLowerCase())
    if (standard) return json({ id: standard[0], name: standard[1] })
    const id = await customId(name)
    const result = await stmt(
      'INSERT OR IGNORE INTO workspace_tags (workspace,id,name) VALUES (?,?,?)',
      ws,
      id,
      name,
    ).run()
    return json(
      await first('SELECT id,name FROM workspace_tags WHERE workspace=? AND id=?', ws, id),
      (result.meta?.changes ?? result.changes) ? 201 : 200,
    )
  }
  if (op === 'subjects' && method === 'GET') return json(await subjects())
  if (op === 'subjects' && method === 'POST') {
    const name = field((await req.json()).name),
      id = uid()
    await stmt('INSERT INTO subjects VALUES (?,?,?)', id, ws, name).run()
    return json({ id, name }, 201)
  }
  if (op === 'share-link') {
    if (method === 'DELETE') {
      await stmt('DELETE FROM shares WHERE workspace=?', ws).run()
      return new Response(null, { status: 204 })
    }
    if (method === 'POST') {
      const key = await hash(uid() + uid())
      await stmt('INSERT OR IGNORE INTO shares VALUES (?,?)', ws, key).run()
      return json({
        url:
          url.origin +
          '/share/' +
          (await first('SELECT token_key FROM shares WHERE workspace=?', ws)).token_key,
      })
    }
  }
  if (op === 'search')
    return json({
      items: lookup(
        await list(ws),
        await subjects(),
        url.searchParams.get('q') || '',
        card,
        await tagMap(ws),
      ),
    })
  if (op === 'materials' && method === 'GET' && !id) return json((await list(ws)).map(card))
  if (op === 'materials' && id) {
    const m =
      ws === 'demo'
        ? demo.find((m) => m.id === id)
        : await first('SELECT * FROM materials WHERE workspace=? AND id=?', ws, id)
    if (!m) fail()
    if (method === 'DELETE' && !file) {
      const remove = stmt('DELETE FROM materials WHERE workspace=? AND id=?', ws, id)
      const key = m.object_key
      if (key?.startsWith('uploads/')) {
        // Imports check their source in the same transaction as the copy. Once
        // the last reference is gone, no new copy can acquire this upload key.
        await env.DB.batch([
          remove,
          stmt(
            'INSERT OR IGNORE INTO pending_file_deletes(object_key) SELECT ? ' +
              'WHERE NOT EXISTS (SELECT 1 FROM materials WHERE object_key=?)',
            key,
            key,
          ),
        ])
      } else {
        await remove.run()
      }
      await cleanUploads(key)
      return new Response(null, { status: 204 })
    }
    if (method === 'PATCH' && !file) {
      m.title = field((await req.json()).title)
      await stmt('UPDATE materials SET title=? WHERE workspace=? AND id=?', m.title, ws, id).run()
    }
    if (!file) return json(card(m))
    if (!m.object_key) fail()
    const sample = samples[m.object_key]
    const body = sample ? bytes(sample[1]) : (await env.BUCKET.get(m.object_key))?.body
    if (!body) fail()
    return new Response(body, {
      headers: {
        'Content-Type': mime[m.file_type],
        'Content-Disposition':
          (m.file_type === 'docx' ? 'attachment' : 'inline') +
          "; filename*=UTF-8''" +
          encodeURIComponent(m.title + '.' + m.file_type),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    })
  }
  const insert = (m, source = null, condition = '1', params = []) =>
    stmt(
      'INSERT OR IGNORE INTO materials (id,workspace,subject_id,title,tag_id,author,file_type,note_text,pages,object_key,digest,source_id) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ' +
        condition,
      m.id,
      ws,
      m.subject_id,
      m.title,
      m.tag_id,
      m.author,
      m.file_type,
      m.note_text,
      m.pages,
      m.object_key,
      m.digest,
      source,
      ...params,
    )
  if (op === 'materials' && method === 'POST') {
    if (Number(req.headers.get('content-length')) > 13 * 1024 * 1024) fail(413, 'Файл слишком большой')
    const fd = await req.formData(),
      f = fd.get('file'),
      sid = fd.get('subject_id')
    await requireSubject(sid)
    const m = {
      id: uid(),
      title: field(fd.get('title')),
      author: fd.get('author') ? field(fd.get('author')) : null,
      subject_id: sid,
      tag_id: fd.get('tag_id'),
      file_type: 'note',
      object_key: null,
      note_text: null,
    }
    if (typeof m.tag_id !== 'string' || !Object.hasOwn(await tagMap(ws), m.tag_id))
      fail(422, 'Выберите тег')
    if (f && typeof f !== 'string' && f.size) {
      if (f.size > 12582912) fail(413, 'Максимальный размер файла — 12 МБ')
      const data = await f.arrayBuffer(),
        type = f.name.toLowerCase().split('.').pop().replace('jpeg', 'jpg')
      const sig = { pdf: '%PDF-', jpg: '\xff\xd8\xff', png: '\x89PNG\r\n\x1a\n', docx: 'PK\x03\x04' }
      if (
        !Object.hasOwn(sig, type) ||
        !String.fromCharCode(...new Uint8Array(data.slice(0, 8))).startsWith(sig[type])
      )
        fail(422, 'Проверьте формат файла')
      m.file_type = type
      const pages = JSON.parse(fd.get('pages') || '[]')
      if (
        !Array.isArray(pages) ||
        !pages.every((p) => typeof p === 'string') ||
        JSON.stringify(pages).length > 120000
      )
        fail(422, 'Проверьте текст документа')
      m.pages = JSON.stringify(pages)
      m.digest = await hash(data)
      m.object_key = 'uploads/' + uid()
      await env.BUCKET.put(m.object_key, data)
    } else {
      m.note_text = field(fd.get('note_text'), 40000).replace(/\r\n?/g, '\n')
      m.digest = 'note:' + (await hash(m.note_text))
      m.pages = JSON.stringify([m.note_text])
    }
    await insert(m).run()
    await cleanUploads(null)
    return json(card(m), 201)
  }
  if (op === 'imports' && method === 'POST') {
    const { source_workspace_id: src, subject_id, items } = await req.json()
    await requireSubject(subject_id)
    if (typeof src !== 'string' || src === ws || !(await allowed(src))) fail()
    if (!Array.isArray(items) || !items.length || items.length > 100)
      fail(422, 'Выберите от 1 до 100 материалов')
    const sourceTags = await tagMap(src)
    const resultIndices = []
    const rows = await list(src),
      batch = [],
      out = []
    for (const item of items) {
      const m = rows.find((m) => m.id === item.material_id)
      if (!m) fail()
      const digest =
        m.digest ?? (m.note_text ? 'note:' + (await hash(m.note_text)) : samples[m.object_key][0])
      const copy = { ...m, digest, subject_id, id: uid(), title: field(item.title ?? m.title) }
      let condition =
        'NOT EXISTS (SELECT 1 FROM materials WHERE workspace=? AND (digest=? OR source_id=?))'
      const params = [ws, digest, m.id]
      if (src !== 'demo') {
        condition += ' AND EXISTS (SELECT 1 FROM shares WHERE workspace=? AND token_key=?)'
        condition += ' AND EXISTS (SELECT 1 FROM materials WHERE workspace=? AND id=?)'
        params.push(src, token, src, m.id)
      }
      if (!Object.hasOwn(defaults, m.tag_id)) {
        const name = sourceTags[m.tag_id]
        if (!name) fail()
        copy.tag_id = await customId(name)
        batch.push(
          stmt(
            'INSERT OR IGNORE INTO workspace_tags(workspace,id,name) SELECT ?,?,? WHERE ' + condition,
            ws,
            copy.tag_id,
            name,
            ...params,
          ),
        )
      }
      batch.push(insert(copy, m.id, condition, params))
      resultIndices.push(batch.length)
      batch.push(
        stmt(
          'SELECT id FROM materials WHERE workspace=? AND (digest=? OR source_id=?) ORDER BY rowid LIMIT 1',
          ws,
          digest,
          m.id,
        ),
      )
      out.push({ source_material_id: m.id, material_id: copy.id, status: 'imported' })
    }
    const result = await env.DB.batch(batch)
    for (const [i, row] of out.entries()) {
      const id = result[resultIndices[i]].results[0]?.id
      if (!id) fail()
      if (id !== row.material_id) {
        row.status = 'already_exists'
        row.material_id = id
      }
    }
    return json({ items: out })
  }
  fail()
}
export default {
  async fetch(req, env) {
    try {
      return await handle(req, env)
    } catch (e) {
      if (e instanceof Response) return e
      if (e instanceof SyntaxError) return json({ error: { message: 'Некорректные данные' } }, 422)
      return json({ error: { message: 'Сервис временно недоступен. Повторите попытку.' } }, 500)
    }
  },
}
