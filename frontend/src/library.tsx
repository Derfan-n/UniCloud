import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownWideNarrow,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  Download,
  Eye,
  Files,
  Folder,
  Keyboard,
  LayoutGrid,
  LibraryBig,
  Link2,
  List,
  LogOut,
  Menu,
  Pencil,
  Plus,
  Search,
  Star,
  Tag,
  Trash2,
  X,
  BookmarkPlus,
  ArrowLeft,
} from 'lucide-react'
import {
  api,
  ApiError,
  formats,
  message,
  workspace,
  type Account,
  type Hit,
  type ImportResult,
  type Material,
  type Named,
  type Workspace,
} from './api'
import { Alert, Brand, cap, Empty, Loading, Modal, nameOf, Picker, useTask } from './common'
import { Auth, MaterialForm, ImportStatus, NameForm, Share, type CopyItem } from './forms'
import { Card, type Entry, Status } from './cards'
import { Cat, color, Cover } from './art'
import { Viewer } from './viewer'

const pages = [
  ['all', 'Все материалы', LibraryBig],
  ['imported', 'Недавно скопированные', Copy],
  ['stars', 'Избранное', Star],
  ['recent', 'Недавние', Clock3],
] as const
const params = new URLSearchParams(location.search)
const deepLink = params.get('material')
type Dialog =
  | 'auth'
  | 'saveAuth'
  | 'import'
  | 'add'
  | 'edit'
  | 'delete'
  | 'subject'
  | 'tag'
  | 'share'
  | 'actions'
  | 'profile'
  | 'help'
  | 'view'
  | 'nav'
  | null
type Props = { user: Account | null; id: string; login: (u: Account) => void }
type Data = { info: Workspace; subjects: Named[]; tags: Named[]; materials: Material[] }
function useIds(key: string) {
  const [ids, set] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || '[]')
      if (Array.isArray(parsed)) return parsed
    } catch {
      /* storage disabled */
    }
    return []
  })
  return [
    ids,
    (values: string[]) => {
      set(values)
      try {
        localStorage.setItem(key, JSON.stringify(values))
      } catch {
        /* in-memory fallback */
      }
    },
  ] as const
}

export function Library({ user, id, login }: Props) {
  const client = useMemo(() => workspace(id), [id])
  const [data, setData] = useState<Data>()
  const [fatal, setFatal] = useState('')
  const [dialog, show] = useState<Dialog>(deepLink ? 'view' : null)
  const [current, focus] = useState<Entry>()
  const [editing, setEditing] = useState<Material>()
  const [tab, setTab] = useState<string>(
    user?.workspace_id === id && params.get('view') === 'imported' ? 'imported' : 'all',
  )
  const [tag, setTag] = useState('')
  const [format, setFormat] = useState('')
  const [sort, setSort] = useState('')
  const [list, setList] = useState(false)
  const [input, type] = useState('')
  const q = input.trim()
  const search = useRef<HTMLInputElement>(null)
  const [found, setFound] = useState<{ query: string; items: Hit[]; error?: string }>()
  const [selected, select] = useState<CopyItem[]>([])
  const [batch, setBatch] = useState<CopyItem[]>([])
  const [results, setResults] = useState<ImportResult[]>()
  const [stars, setStars] = useIds('polka/stars/' + id)
  const [recent, setRecent] = useIds('polka/recent/' + id)
  const [notice, notify] = useState('')
  const [revision, reload] = useState(0)
  const { busy, run, error, setError } = useTask()
  const guest = !data?.info.can_edit
  const materials = data?.materials || []
  const pending = materials.some((m) => m.status === 'pending')
  function close() {
    if (dialog === 'view' && deepLink) history.replaceState(null, '', location.pathname)
    if (dialog === 'edit') setEditing(undefined)
    show(null)
    setError('')
  }
  function reset(next = 'all') {
    if (!guest && (next === 'imported' || tab === 'imported')) {
      history.replaceState(null, '', next === 'imported' ? '/?view=imported' : location.pathname)
    }
    setTab(next)
    type('')
    setTag('')
    setFormat('')
    setSort('')
    close()
  }
  function refresh() {
    reload((v) => v + 1)
  }
  function fail(e: unknown) {
    if (e instanceof ApiError && [401, 403, 404].includes(e.status))
      setFatal('Доступ к базе закрыт. Войдите снова или попросите новую ссылку.')
    else setFatal(message(e))
  }
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    Promise.all([
      client.info(signal),
      client.subjects(signal),
      client.tags(signal),
      client.materials(signal),
    ])
      .then(([info, subjects, tags, materials]) => {
        if (!signal.aborted) setData({ info, subjects, tags, materials })
      })
      .catch((e) => {
        if (!signal.aborted) fail(e)
      })
    return () => controller.abort()
  }, [client, revision, user])
  useEffect(() => {
    if (!data) return
    const timer = setTimeout(
      () => {
        if (!document.hidden) refresh()
        else document.addEventListener('visibilitychange', refresh, { once: true })
      },
      pending ? 2500 : guest ? 15000 : 60000,
    )
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [data, pending, guest])
  useEffect(() => {
    if (!q) {
      setFound(undefined)
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(
      () =>
        client
          .search(q, controller.signal)
          .then((result) => {
            if (!controller.signal.aborted) setFound({ query: q, items: result.items })
          })
          .catch((e) => {
            if (!controller.signal.aborted) {
              if (e instanceof ApiError && [401, 403, 404].includes(e.status)) fail(e)
              else setFound({ query: q, items: [], error: message(e) })
            }
          }),
      260,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [q, client, revision])
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (dialog) return
      const writing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement
      if ((e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey)) || (!writing && e.key === '/')) {
        e.preventDefault()
        search.current?.focus()
        search.current?.select()
      } else if (e.key === 'Escape') {
        if (input) type('')
        else select([])
      } else if (!writing && e.key === '?') show('help')
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [dialog, input])
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => notify(''), 3600)
      return () => clearTimeout(timer)
    }
  }, [notice])
  if (fatal)
    return (
      <main className="center">
        <Brand />
        <Empty title={fatal}>
          <button className="primary" onClick={() => location.reload()}>
            Повторить
          </button>
          <a href="/">Перейти в свою базу</a>
        </Empty>
      </main>
    )
  if (!data) return <Loading />
  const { subjects, tags, info } = data
  const subject = nameOf(subjects, tab)
  const title = q ? 'Результаты поиска' : subject || pages.find((p) => p[0] === tab)?.[1] || ''
  const all = materials.map((m) => ({
    ...m,
    subject: nameOf(subjects, m.subject_id),
    tag: m.tag_id ? nameOf(tags, m.tag_id) : '',
  }))
  const byId = new Map(all.map((m) => [m.id, m]))
  const matches: Entry[] = q
    ? (found?.items || []).map((h) => ({ tag: '', ...byId.get(h.material_id), ...h, id: h.material_id }))
    : all.filter((m) => {
        if (tab === 'imported') return m.is_imported
        if (tab === 'stars') return stars.includes(m.id)
        if (tab === 'recent') return recent.includes(m.id)
        return !subject || m.subject_id === tab
      })
  const items = matches.filter((m) => {
    const tagId = byId.get(m.id)?.tag_id
    return (!format || format === m.file_type) && (!tag || (tag === 'untagged' ? !tagId : tagId === tag))
  })
  if (sort === 'title') items.sort((a, b) => a.title.localeCompare(b.title, 'ru', { numeric: true }))
  else if (!q && tab === 'recent') items.sort((a, b) => recent.indexOf(a.id) - recent.indexOf(b.id))
  const waiting = q && found?.query !== q
  function toggle(item: Entry) {
    if (guest) {
      if (selected.some((c) => c.id === item.id)) select(selected.filter((c) => c.id !== item.id))
      else if (selected.length >= 100) notify('За раз можно сохранить до 100 материалов.')
      else select([...selected, { id: item.id, title: item.title }])
    } else setStars(stars.includes(item.id) ? stars.filter((id) => id !== item.id) : [item.id, ...stars])
  }
  function open(item: Entry) {
    if (!guest) setRecent([item.id, ...recent.filter((id) => id !== item.id)].slice(0, 50))
    focus(item)
    show('view')
  }

  // Start the POST from the user's action (or the login callback), never from a render effect.
  function save(copies: CopyItem[], account = user) {
    if (!copies.length || busy) return
    setBatch(copies)
    setResults(undefined)
    if (!account) {
      show('saveAuth')
      return
    }
    show('import')
    void run(async () => {
      try {
        const ids = copies.map((item) => item.id)
        const response = await workspace(account.workspace_id).save(id, ids)
        setResults(response.items)
        const saved = new Set(response.items.map((row) => row.source_material_id))
        select((previous) => previous.filter((item) => !saved.has(item.id)))
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) show('saveAuth')
        else if (e instanceof ApiError && e.status === 404)
          setError('Материал недоступен. Возможно, владелец отозвал ссылку.')
        else throw e
      }
    })
  }
  function authenticated(account: Account) {
    login(account)
    if (account.workspace_id === id) {
      select([])
      close()
    } else if (dialog === 'saveAuth') save(batch, account)
    else close()
  }
  function edit(item: Entry) {
    void run(async () => {
      const material = byId.get(item.id) ?? (await client.material(item.id))
      setEditing(material)
      show('edit')
    })
  }
  function addTag(item: Named) {
    setData((d) => (d && !d.tags.some((t) => t.id === item.id) ? { ...d, tags: [...d.tags, item] } : d))
  }
  function addSubject(s: Named) {
    setData((d) =>
      d && !d.subjects.some((old) => old.id === s.id) ? { ...d, subjects: [...d.subjects, s] } : d,
    )
  }
  // Saving an unselected card leaves the other checkmarks intact.
  const menuBatch =
    current && !selected.some((c) => c.id === current.id)
      ? [{ id: current.id, title: current.title }]
      : selected
  const sidebar = (
    <>
      <nav aria-label="Библиотека">
        {pages
          .filter((p) => !guest || p[0] === 'all')
          .map(([key, label, Icon]) => (
            <button
              key={key}
              className={key === 'imported' ? 'copiesNav' : undefined}
              aria-current={tab === key && !q ? 'page' : undefined}
              onClick={() => reset(key)}
            >
              <Icon />
              {label}
            </button>
          ))}
        <div className="subHead">
          Предметы
          {!guest && (
            <button className="icon" aria-label="Создать предмет" onClick={() => show('subject')}>
              <Plus />
            </button>
          )}
        </div>
        {subjects.map((s) => (
          <button
            key={s.id}
            aria-current={tab === s.id && !q ? 'page' : undefined}
            onClick={() => reset(s.id)}
            title={s.name}
          >
            <Folder fill={color(s.name)} color={color(s.name)} />
            <span>{s.name}</span>
            <small>{materials.filter((m) => m.subject_id === s.id).length}</small>
          </button>
        ))}
        {!subjects.length && !guest && (
          <button onClick={() => show('subject')}>
            <Plus />
            Новый предмет
          </button>
        )}
      </nav>
      <div className="sideEnd">
        <Cat />
        <button onClick={() => show('help')}>
          <Keyboard />
          Быстрые клавиши
        </button>
      </div>
    </>
  )
  const create = (
    <button aria-label="Добавить материал" className="primary add" onClick={() => show('add')}>
      <Plus />
      <span>
        Добавить<span className="long"> материал</span>
      </span>
    </button>
  )
  const saveBtn = (
    <button className="primary" disabled={!selected.length || busy} onClick={() => save(selected)}>
      <BookmarkPlus />
      Сохранить к себе{selected.length ? ' (' + selected.length + ')' : ''}
    </button>
  )
  const view = (mode: boolean) => (
    <button
      className="icon"
      aria-pressed={list === mode}
      aria-label={mode ? 'Списком' : 'Сеткой'}
      onClick={() => setList(mode)}
    >
      {mode ? <List /> : <LayoutGrid />}
    </button>
  )
  return (
    <div className="shell">
      <aside>
        <Brand />
        {sidebar}
      </aside>
      <main className="workspace">
        <header>
          <button className="icon mobile" aria-label="Меню" onClick={() => show('nav')}>
            <Menu />
          </button>
          <div className="mobile">
            <Brand />
          </div>
          <div className="search">
            <Search />
            <input
              ref={search}
              type="text"
              aria-label="Поиск по базе"
              placeholder="Поиск по материалам, предметам, авторам…"
              maxLength={1000}
              value={input}
              onChange={(e) => {
                type(e.target.value)
                setTag('')
                setFormat('')
                setSort('')
              }}
            />
            {input ? (
              <button
                className="icon"
                aria-label="Очистить поиск"
                onClick={() => {
                  type('')
                  search.current?.focus()
                }}
              >
                <X />
              </button>
            ) : (
              <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd>
            )}
          </div>
          {!guest ? (
            <button className="outline share" aria-label="Поделиться" onClick={() => show('share')}>
              <Link2 />
              <span>Поделиться</span>
            </button>
          ) : user ? (
            <a className="outline" href="/">
              <ArrowLeft />
              Моя база
            </a>
          ) : (
            <button className="outline" onClick={() => show('auth')}>
              Войти
            </button>
          )}
          {user && (
            <button className="profile" aria-label="Аккаунт" onClick={() => show('profile')}>
              <span>
                <svg
                  width="32"
                  height="32"
                  viewBox="0 0 32 32"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                >
                  <path d="M12 9v4m8-4v4M8 18q7 12 16 0" />
                </svg>
              </span>
              <ChevronDown size={16} />
            </button>
          )}
        </header>
        <section className="content">
          {guest && (
            <div className="guest">
              <Eye />
              {info.name} · Только чтение
            </div>
          )}
          <div className="heading">
            <h1>
              {title} {!waiting && !found?.error && <small>{items.length}</small>}
            </h1>
            {guest ? saveBtn : create}
          </div>
          {guest && (
            <div className="selection">
              {selected.length ? (
                <button className="link" onClick={() => select([])}>
                  <X />
                  Снять выбор ({selected.length})
                </button>
              ) : (
                'Выберите материалы, которые хотите сохранить в свою базу.'
              )}
            </div>
          )}
          <div className="tools">
            <Picker
              icon={<Tag />}
              label="Тег"
              value={tag}
              options={{
                '': 'Все теги',
                untagged: 'Без тега',
                ...Object.fromEntries(tags.map((t) => [t.id, cap(t.name)])),
                ...(!guest ? { new: '＋ Новый тег' } : {}),
              }}
              change={(value) => (value === 'new' ? show('tag') : setTag(value))}
            />
            <Picker
              icon={<Files />}
              label="Формат"
              value={format}
              options={{ '': 'Все форматы', ...formats }}
              change={setFormat}
            />
            <div className="sort">
              <Picker
                label="Сортировка"
                value={sort}
                options={{
                  '': q ? 'По релевантности' : tab === 'recent' ? 'По просмотрам' : 'Сначала новые',
                  title: 'По названию',
                }}
                change={setSort}
                icon={<ArrowDownWideNarrow />}
              />
            </div>
            <div className="modes">
              {view(false)}
              {view(true)}
            </div>
          </div>
          {waiting ? (
            <Loading label="Ищем по всей базе…" />
          ) : q && found?.error ? (
            <Empty title={found.error}>
              <button className="outline" onClick={refresh}>
                Повторить поиск
              </button>
            </Empty>
          ) : items.length ? (
            <div className={'cards ' + (list ? 'list ' : '') + (q ? 'hits' : '')}>
              {items.map((item, i) => (
                <Card
                  key={item.id + '-' + i}
                  item={item}
                  guest={guest}
                  favorite={stars.includes(item.id)}
                  selected={selected.some((c) => c.id === item.id)}
                  toggle={() => toggle(item)}
                  open={() => open(item)}
                  more={() => {
                    focus(item)
                    show('actions')
                  }}
                />
              ))}
            </div>
          ) : q || tag || format ? (
            <Empty title="Ничего не найдено">
              <p>Попробуйте другие слова или измените фильтры.</p>
              <button className="outline" onClick={() => reset(tab)}>
                Сбросить поиск и фильтры
              </button>
            </Empty>
          ) : tab === 'imported' ? (
            <Empty title="Здесь пока нет копий">
              <p>Откройте ссылку на чужую базу, выберите материалы и нажмите «Сохранить к себе».</p>
            </Empty>
          ) : tab === 'stars' ? (
            <Empty title="В избранном пока пусто">
              <p>Нажмите звёздочку на карточке материала.</p>
            </Empty>
          ) : tab === 'recent' ? (
            <Empty title="Нет недавних материалов">
              <p>Здесь появятся материалы, которые вы открывали в этом браузере.</p>
            </Empty>
          ) : !guest && !materials.length ? (
            <section className="starter">
              <div className="fan">
                <Cover name="Физика" />
                <Cover name="История" />
                <Cover name="Математика" />
              </div>
              <h2>Поставьте на полку первый материал</h2>
              <p>
                Загрузите лекцию, фото конспекта или создайте заметку. Поиск найдёт нужный фрагмент
                внутри.
              </p>
              <button className="outline" onClick={() => show('add')}>
                <Plus />
                Добавить первый материал
              </button>
            </section>
          ) : (
            <Empty title={subject ? 'В этом предмете пока пусто' : 'Здесь пока нет материалов'}>
              {!guest && (
                <p>Добавьте файл или напишите заметку. Предмет можно создать при добавлении.</p>
              )}
            </Empty>
          )}
        </section>
      </main>
      {notice && (
        <div className="toast" role="status">
          <Check />
          {notice}
        </div>
      )}
      {dialog === 'nav' && (
        <Modal title="Полка" kind="drawer" close={close}>
          {sidebar}
        </Modal>
      )}
      {dialog === 'help' && (
        <Modal title="Быстрые клавиши" close={close}>
          <div className="shortcuts">
            <p>
              Поиск по базе <kbd>⌘ / Ctrl + K</kbd>
            </p>
            <p>
              Перейти к поиску <kbd>/</kbd>
            </p>
            <p>
              Закрыть окно или сбросить выбор <kbd>Esc</kbd>
            </p>
            <p>
              Быстрые клавиши <kbd>?</kbd>
            </p>
          </div>
        </Modal>
      )}
      {dialog === 'profile' && (
        <Modal title="Аккаунт" busy={busy} close={close}>
          <div className="stack">
            {guest && <a href="/">Моя база</a>}
            <p>Избранное и недавние материалы хранятся в этом браузере.</p>
            <Alert>{error}</Alert>
            <button
              disabled={busy}
              className="outline"
              onClick={() =>
                run(async () => {
                  await api.logout()
                  location.assign('/')
                })
              }
            >
              <LogOut />
              Выйти из аккаунта
            </button>
          </div>
        </Modal>
      )}
      {(dialog === 'auth' || dialog === 'saveAuth') && (
        <Auth done={authenticated} saving={dialog === 'saveAuth'} close={close} />
      )}
      {dialog === 'view' && (
        <Viewer
          id={current?.id || deepLink!}
          title={current?.title || 'Материал'}
          page={current?.page}
          pages={current?.pages}
          client={client}
          close={close}
        />
      )}
      {dialog === 'actions' && current && (
        <Modal title={current.title} close={close} busy={busy}>
          <div className="actions">
            <p>{[current.subject, cap(current.tag), current.author].filter(Boolean).join(' · ')}</p>
            <Status item={current} />
            <Alert>{error}</Alert>
            <button disabled={busy} onClick={() => open(current)}>
              <Eye />
              Открыть
            </button>
            {current.file_type !== 'note' && (
              <a href={current.open_url} download>
                <Download />
                Скачать {formats[current.file_type]}
              </a>
            )}
            {guest ? (
              <button onClick={() => save(menuBatch)}>
                <BookmarkPlus />
                Сохранить к себе{menuBatch.length > 1 ? ' (' + menuBatch.length + ')' : ''}
              </button>
            ) : (
              <>
                <button disabled={busy} onClick={() => edit(current)}>
                  <Pencil />
                  Изменить
                </button>
                <button disabled={busy} onClick={() => show('delete')}>
                  <Trash2 />
                  Удалить материал
                </button>
              </>
            )}
          </div>
        </Modal>
      )}
      {guest && dialog === 'import' && (
        <ImportStatus
          items={batch}
          results={results}
          busy={busy}
          error={error}
          retry={() => save(batch)}
          close={close}
        />
      )}
      {!guest && (
        <>
          {dialog === 'tag' && (
            <NameForm
              title="Новый тег"
              tag
              close={close}
              save={async (name) => {
                const item = await client.createTag(name)
                addTag(item)
                notify(
                  tags.some((t) => t.id === item.id)
                    ? 'Такой тег уже есть'
                    : 'Тег «' + item.name + '» создан',
                )
              }}
            />
          )}
          {dialog === 'subject' && (
            <NameForm
              title="Новый предмет"
              close={close}
              save={async (name) => {
                const s = await client.createSubject(name)
                addSubject(s)
                reset(s.id)
                refresh()
              }}
            />
          )}
          {dialog === 'share' && <Share client={client} close={close} />}
          {(dialog === 'add' || (dialog === 'edit' && editing)) && (
            <MaterialForm
              material={dialog === 'edit' ? editing : undefined}
              client={client}
              subjects={subjects}
              tags={tags}
              initialTag={tag === 'untagged' ? '' : tag}
              onTag={addTag}
              initial={subject ? tab : ''}
              onSubject={addSubject}
              close={close}
              done={(item) => {
                if (dialog === 'edit') {
                  setData((d) =>
                    d && {
                      ...d,
                      materials: d.materials.map((m) => (m.id === item.id ? item : m)),
                    },
                  )
                  close()
                  notify('Изменения сохранены')
                } else {
                  reset(subject ? item.subject_id : 'all')
                  notify('Материал добавлен')
                }
                refresh()
              }}
            />
          )}
          {dialog === 'delete' && current && (
            <Modal title="Удалить материал?" close={close} busy={busy}>
              <p>«{current.title}» исчезнет из вашей базы. Сохранённые друзьями копии останутся.</p>
              <Alert>{error}</Alert>
              <div className="actions">
                <button disabled={busy} onClick={close}>
                  Отмена
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await client.remove(current.id)
                      close()
                      refresh()
                      notify('Материал удалён')
                    })
                  }
                >
                  Удалить
                </button>
              </div>
            </Modal>
          )}
        </>
      )}
    </div>
  )
}
