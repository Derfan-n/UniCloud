import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownWideNarrow,
  Check,
  ChevronDown,
  Clock3,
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
  ApiError,
  formats,
  message,
  workspace,
  type Account,
  type Hit,
  type Material,
  type Named,
  type Workspace,
} from './api'
import { Alert, Brand, cap, Empty, Loading, Modal, nameOf, Picker, useTask } from './common'
import { Add, Import, NameForm, Share } from './forms'
import { Card, type Entry, Status } from './cards'
import { Cat, color, Cover } from './art'
import { Viewer } from './viewer'

const pages = [
  ['all', 'Все материалы', LibraryBig],
  ['stars', 'Избранное', Star],
  ['recent', 'Недавние', Clock3],
] as const
const deepLink = new URLSearchParams(location.search).get('material')
type Dialog =
  | 'auth'
  | 'saveAuth'
  | 'import'
  | 'add'
  | 'rename'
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
type Props = { user: Account | null; id: string }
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

export function Library({ user, id }: Props) {
  const client = useMemo(() => workspace(id), [id])
  const [data, setData] = useState<Data>()
  const [fatal, setFatal] = useState('')
  const [dialog, show] = useState<Dialog>(deepLink ? 'view' : null)
  const [current, focus] = useState<Entry>()
  const [tab, setTab] = useState('all')
  const [tag, setTag] = useState('')
  const [format, setFormat] = useState('')
  const [sort, setSort] = useState('')
  const [list, setList] = useState(false)
  const [input, type] = useState('')
  const q = input.trim()
  const search = useRef<HTMLInputElement>(null)
  const [found, setFound] = useState<{ query: string; items: Hit[]; error?: string }>()
  const [selected, select] = useState<{ id: string; title: string }[]>([])
  const resume = useRef(new URLSearchParams(location.search).get('save'))
  useEffect(() => {
    if (!data || !resume.current || !user || data.info.can_edit) return
    const ids = resume.current.split(',')
    const items = data.materials
      .filter((m) => ids.includes(m.id))
      .map(({ id, title }) => ({ id, title }))
    if (items.length) {
      select(items)
      show('import')
    }
    resume.current = null
    history.replaceState(null, '', location.pathname)
  }, [user, data])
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
    show(null)
    setError('')
  }
  function reset(next = 'all') {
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
    tag: nameOf(tags, m.tag_id),
  }))
  const byId = new Map(all.map((m) => [m.id, m]))
  const matches: Entry[] = q
    ? (found?.items || []).map((h) => ({ tag: '', ...byId.get(h.material_id), ...h, id: h.material_id }))
    : all.filter((m) =>
        tab === 'stars'
          ? stars.includes(m.id)
          : tab === 'recent'
            ? recent.includes(m.id)
            : !subject || m.subject_id === tab,
      )
  const items = matches.filter(
    (m) => (!format || format === m.file_type) && (!tag || byId.get(m.id)?.tag_id === tag),
  )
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
    if (item.file_type !== 'docx') {
      focus(item)
      show('view')
    }
  }
  function save() {
    show(user ? 'import' : 'saveAuth')
  }
  function addTag(item: Named) {
    setData((d) => (d && !d.tags.some((t) => t.id === item.id) ? { ...d, tags: [...d.tags, item] } : d))
  }
  function addSubject(s: Named) {
    setData((d) => d && { ...d, subjects: [...d.subjects, s] })
  }
  const dest = id === 'demo' ? '/share/demo' : location.pathname
  const returning =
    dialog === 'saveAuth'
      ? dest + '?save=' + selected.map((m) => m.id).join(',')
      : id === 'demo'
        ? '/'
        : dest
  const sidebar = (
    <>
      <nav aria-label="Библиотека">
        {pages
          .filter((p) => !guest || p[0] === 'all')
          .map(([key, label, Icon]) => (
            <button
              key={key}
              aria-current={tab === key && !q ? 'page' : undefined}
              onClick={() => reset(key)}
            >
              <Icon />
              {label}
            </button>
          ))}
        {!guest && (
          <a className="examples" href="/share/demo">
            Примеры материалов
          </a>
        )}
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
    <button className="primary" disabled={!selected.length} onClick={save}>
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
              ) : id === 'demo' ? (
                <>
                  Найдите{' '}
                  <button
                    className="link"
                    onClick={() => {
                      reset()
                      type('преобразование Фурье')
                    }}
                  >
                    «преобразование Фурье»
                  </button>{' '}
                  или выберите материалы для своей базы.
                </>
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
            <a className="outline" target="_top" href="/signout-with-chatgpt?return_to=%2F">
              <LogOut />
              Выйти из аккаунта
            </a>
          </div>
        </Modal>
      )}
      {(dialog === 'auth' || dialog === 'saveAuth') && (
        <Modal title="Войти в Полку" close={close}>
          <div className="stack">
            <p>
              {dialog === 'saveAuth'
                ? 'Войдите, чтобы сохранить выбранные материалы в свою базу.'
                : 'Войдите, чтобы добавлять материалы и делиться своей библиотекой.'}
            </p>
            <a
              className="primary"
              target="_top"
              href={'/signin-with-chatgpt?return_to=' + encodeURIComponent(returning)}
            >
              Войти через ChatGPT
            </a>
          </div>
        </Modal>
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
        <Modal title={current.title} close={close}>
          <div className="actions">
            <p>{[current.subject, cap(current.tag), current.author].filter(Boolean).join(' · ')}</p>
            <Status item={current} />
            {current.file_type !== 'docx' && (
              <button onClick={() => open(current)}>
                <Eye />
                Открыть
              </button>
            )}
            {current.file_type !== 'note' && (
              <a href={current.open_url} download>
                <Download />
                Скачать {formats[current.file_type]}
              </a>
            )}
            {guest ? (
              <button
                onClick={() => {
                  select([{ id: current.id, title: current.title }])
                  save()
                }}
              >
                <BookmarkPlus />
                Сохранить к себе
              </button>
            ) : (
              <>
                <button onClick={() => show('rename')}>
                  <Pencil />
                  Переименовать
                </button>
                <button onClick={() => show('delete')}>
                  <Trash2 />
                  Удалить материал
                </button>
              </>
            )}
          </div>
        </Modal>
      )}
      {guest && dialog === 'import' && user && (
        <Import
          own={user.workspace_id}
          source={id}
          items={selected}
          close={close}
          finished={() => select([])}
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
          {dialog === 'add' && (
            <Add
              client={client}
              subjects={subjects}
              tags={tags}
              initialTag={tag}
              onTag={addTag}
              initial={subject ? tab : ''}
              onSubject={addSubject}
              close={close}
              done={(item) => {
                reset(subject ? item.subject_id : 'all')
                refresh()
                notify('Материал добавлен')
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
          {dialog === 'rename' && current && (
            <NameForm
              title="Переименовать"
              value={current.title}
              close={close}
              save={async (name) => {
                await client.rename(current.id, name)
                refresh()
                notify('Название изменено')
              }}
            />
          )}
        </>
      )}
    </div>
  )
}
