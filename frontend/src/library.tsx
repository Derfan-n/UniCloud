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
  FolderInput,
  FolderPlus,
  History,
  Move,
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
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
  BookmarkPlus,
  ArrowLeft,
  GraduationCap,
} from 'lucide-react'
import {
  api,
  ApiError,
  formats,
  message,
  workspace,
  type Account,
  type Hit,
  type Folder as FolderData,
  type FolderHit,
  type Proposal,
  type OrganizationAction,
  type ImportResult,
  type Material,
  type Named,
  type StudySelection,
  type Workspace,
} from './api'
import { Alert, Brand, cap, Empty, Loading, Modal, nameOf, Picker, useTask } from './common'
import { Auth, MaterialForm, ImportStatus, NameForm, Share, type CopyItem } from './forms'
import { Card, type Entry, Status } from './cards'
import { Cat, color, Cover } from './art'
import { Viewer } from './viewer'
import { FriendLinks } from './friend-links'
import { Assistant, ChatGPTConnectionForm, ChatHistory, returnedFromChatGPT, useChatGPTPlan, useChatHistory } from './assistant'
import {
  FolderName,
  FolderTile,
  MoveDrop,
  MoveForm,
  Proposals,
  ProposalStrip,
  droppedMaterials,
  isFolderDrag,
  startFolderDrag,
} from './folders'

const pages = [
  ['all', 'Все материалы', LibraryBig],
  ['ai', 'Цифровой помощник', Sparkles],
  ['imported', 'Недавно скопированные', Copy],
  ['stars', 'Избранное', Star],
  ['recent', 'Недавние', Clock3],
] as const
const params = new URLSearchParams(location.search)
const deepLink = params.get('material')
const linkPage = Number(params.get('page')) || undefined
type Dialog =
  | 'auth'
  | 'saveAuth'
  | 'import'
  | 'add'
  | 'edit'
  | 'delete'
  | 'subject'
  | 'tag'
  | 'friends'
  | 'saveFriend'
  | 'actions'
  | 'profile'
  | 'help'
  | 'history'
  | 'view'
  | 'nav'
  | 'folderNew'
  | 'folderEdit'
  | 'folderActions'
  | 'folderDelete'
  | 'folderShare'
  | 'move'
  | 'drop'
  | 'proposals'
  | null
type Props = { user: Account | null; id: string; scope?: string; shareToken?: string; login: (u: Account) => void }
type Selection = CopyItem & { origin?: Pick<Material, 'subject_id' | 'folder_id'> }

function sameLocation(a: Pick<Material, 'subject_id' | 'folder_id'>, b: Material) {
  return a.subject_id === b.subject_id && (a.folder_id ?? null) === (b.folder_id ?? null)
}

type Data = {
  info: Workspace
  subjects: Named[]
  tags: Named[]
  materials: Material[]
  folders: FolderData[]
}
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

function Avatar() {
  return (
    <span className="accountAvatar" aria-hidden="true">
      <svg width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor"
        strokeWidth="2.1" strokeLinecap="round">
        <path d="M12 9v4m8-4v4M8 18q7 12 16 0" />
      </svg>
    </span>
  )
}

export function Library({ user, id, scope, shareToken, login }: Props) {
  const client = useMemo(() => workspace(id, scope), [id, scope])
  const [data, setData] = useState<Data>()
  const [fatal, setFatal] = useState('')
  const chatgpt = useChatGPTPlan(id, user?.workspace_id === id && !scope)
  const [studyKey, setStudyKey] = useState<StudySelection>()
  const [dialog, show] = useState<Dialog>(deepLink ? 'view' : returnedFromChatGPT ? 'profile' : null)
  const [current, focus] = useState<Entry>()
  const [editing, setEditing] = useState<Material>()
  const [tab, setTab] = useState<string>(
    user?.workspace_id === id && (returnedFromChatGPT || params.get('view') === 'ai')
      ? 'ai' : user?.workspace_id === id && params.get('view') === 'imported' ? 'imported' : 'all',
  )
  const [folder, setFolder] = useState('')
  const [folderFilter, setFolderFilter] = useState('')
  const [activeActionFolder, setActiveActionFolder] = useState<FolderData>()
  const [toMove, setToMove] = useState<Material[]>([])
  const [dropTarget, setDropTarget] = useState<FolderData | null>(null)
  const [dragging, setDragging] = useState(false)
  const [latest, setLatest] = useState<string>()
  const [recommendations, setRecommendations] = useState<{ subject: string; items: Proposal[] }>()
  const [tag, setTag] = useState('')
  const [format, setFormat] = useState('')
  const [sort, setSort] = useState('')
  const [list, setList] = useState(false)
  const [input, type] = useState('')
  const q = input.trim()
  const search = useRef<HTMLInputElement>(null)
  const [found, setFound] = useState<{
    query: string
    items: Hit[]
    folders?: FolderHit[]
    error?: string
  }>()
  const [selection, select] = useState<Selection[]>([])
  const [toDelete, setToDelete] = useState<CopyItem[]>([])
  const [batch, setBatch] = useState<CopyItem[]>([])
  const [batchFolder, setBatchFolder] = useState<string>()
  const [results, setResults] = useState<ImportResult[]>()
  const [stars, setStars] = useIds('polka/stars/' + id)
  const [recent, setRecent] = useIds('polka/recent/' + id)
  const [notice, notify] = useState('')
  const [revision, reload] = useState(0)
  const [historyVersion, setHistoryVersion] = useState(0)
  const { busy, run, error, setError } = useTask()
  const pinned = scope || data?.info.folder_id
  const guest = !!pinned || !data?.info.can_edit
  const studyMode = tab === 'ai' && !guest
  const chatHistory = useChatHistory(id, studyMode, historyVersion)
  const activeFolder = data?.folders.find((f) => f.id === (pinned || folder))
  const subjectID = activeFolder?.subject_id || tab
  const currentSubject = data?.subjects.find((s) => s.id === subjectID)
  const proposalSubject = !guest && !q && !activeFolder ? currentSubject?.id : undefined
  const proposals = recommendations?.subject === proposalSubject ? (recommendations?.items ?? []) : []
  const materials = data?.materials || []
  const pending = materials.some((m) => m.status === 'pending')
  function close() {
    if (dialog === 'view' && deepLink) history.replaceState(null, '', location.pathname)
    if (dialog === 'edit') setEditing(undefined)
    if (dialog === 'delete') setToDelete([])
    show(null)
    setError('')
  }
  function reset(next = 'all') {
    if (!guest && ([next, tab].some((item) => item === 'imported' || item === 'ai'))) {
      history.replaceState(null, '', next === 'imported' || next === 'ai' ? '/?view=' + next : location.pathname)
    }
    setTab(next)
    setFolder('')
    setFolderFilter('')
    select([])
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
      client.folders(signal),
    ])
      .then(([info, subjects, tags, materials, folders]) => {
        if (signal.aborted) return
        setData({ info, subjects, tags, materials, folders })
        // A refresh may also pick up moves or deletions from another tab.
        if (info.can_edit && !scope && !info.folder_id) {
          const rows = new Map(materials.map((m) => [m.id, m]))
          select((previous) =>
            previous.filter(({ id, origin }) => {
              const row = rows.get(id)
              return row && origin && sameLocation(origin, row)
            }),
          )
        }
      })
      .catch((e) => {
        if (!signal.aborted) fail(e)
      })
    return () => controller.abort()
  }, [client, revision, user, scope])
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
    if (!proposalSubject) return
    const controller = new AbortController()
    void client
      .proposals(proposalSubject, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setRecommendations({ subject: proposalSubject, items })
      })
      .catch(() => {
        /* Manual organization remains available. */
      })
    return () => controller.abort()
  }, [proposalSubject, client, revision])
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
            if (!controller.signal.aborted)
              setFound({ query: q, items: result.items, folders: result.folders })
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
      const writing =
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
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
  const { subjects, tags, info, folders } = data
  const subject = currentSubject?.name || ''
  const title = q
    ? 'Результаты поиска'
    : activeFolder?.name || subject || pages.find((p) => p[0] === tab)?.[1] || ''
  const titleParts = title.match(/^(.*?)(\S+)\s*$/s)
  const folderById = new Map(folders.map((f) => [f.id, f]))
  const subjectFolders = currentSubject ? folders.filter((f) => f.subject_id === currentSubject.id) : []
  const subjectOverview = Boolean(currentSubject && !activeFolder && !q)
  const selectedFolder = subjectFolders.find((item) => item.id === folderFilter)
  const appliedFolderFilter = subjectOverview ? selectedFolder?.id ?? (folderFilter === 'unfiled' ? 'unfiled' : '') : ''
  const visibleFolders: FolderHit[] = q
    ? found?.query === q
      ? (found.folders ?? [])
      : []
    : !pinned && (!activeFolder || dragging)
      ? subjectFolders.filter((f) => f.id !== activeFolder?.id).map((f) => ({ ...f, subject: '' }))
      : []
  const all = materials.map((m) => ({
    ...m,
    subject: nameOf(subjects, m.subject_id),
    folder_name: m.folder_id ? folderById.get(m.folder_id)?.name : undefined,
    tag: m.tag_id ? nameOf(tags, m.tag_id) : '',
  }))
  const studySources = tab === 'ai' ? [
    ...all.map((item) => ({
      kind: 'material' as const, id: item.id, label: item.title,
      subject: [item.subject, item.folder_name].filter(Boolean).join(' / '),
      format: formats[item.file_type],
    })),
    ...folders.map((item) => ({
      kind: 'folder' as const, id: item.id, label: item.name, subject: nameOf(subjects, item.subject_id),
      empty: item.material_count === 0,
    })),
  ] : []
  const studyFiles = studyKey?.kind === 'materials' ? studyKey.ids.flatMap((id) => {
    const file = studySources.find((item) => item.kind === 'material' && item.id === id)
    return file ? [file] : []
  }) : []
  const studySource = studyKey?.kind === 'materials'
    ? studyFiles.length === studyKey.ids.length ? { kind: 'materials' as const, files: studyFiles } : undefined
    : studySources.find((item) => item.kind === studyKey?.kind && item.id === studyKey.id)
  function openAI(kind?: 'material' | 'folder', sourceId?: string) {
    setStudyKey(kind && sourceId ? { kind, id: sourceId } : undefined)
    reset('ai')
  }
  const byId = new Map(all.map((m) => [m.id, m]))
  const matches: Entry[] = q
    ? (found?.items || []).map((h) => ({ tag: '', ...byId.get(h.material_id), ...h, id: h.material_id }))
    : all.filter((m) => {
        if (activeFolder) return m.folder_id === activeFolder.id
        if (tab === 'imported') return m.is_imported
        if (tab === 'stars') return stars.includes(m.id)
        if (tab === 'recent') return recent.includes(m.id)
        return !currentSubject || m.subject_id === currentSubject.id
      })
  const items = matches.filter((m) => {
    const tagId = byId.get(m.id)?.tag_id
    const folderId = byId.get(m.id)?.folder_id
    const inFolder = !appliedFolderFilter ||
      (appliedFolderFilter === 'unfiled' ? !folderId : folderId === appliedFolderFilter)
    return inFolder && (!format || format === m.file_type) &&
      (!tag || (tag === 'untagged' ? !tagId : tagId === tag))
  })
  if (sort === 'title') items.sort((a, b) => a.title.localeCompare(b.title, 'ru', { numeric: true }))
  else if (!q && tab === 'recent') items.sort((a, b) => recent.indexOf(a.id) - recent.indexOf(b.id))
  const headingCount = items.length + (q ? visibleFolders.length : 0)
  const waiting = q && found?.query !== q
  // Drop hidden cards before rendering any bulk action, including while a new search loads.
  const visibleIds = new Set(waiting ? [] : items.map((item) => item.id))
  const selected = selection.filter((item) => visibleIds.has(item.id))
  if (selected.length !== selection.length) select(selected)
  const hasStudySelection = selected.length > 0
  const emptyStudyFolder = !hasStudySelection && activeFolder?.material_count === 0
  const canMove = selected.every((item) => item.origin?.subject_id === selected[0].origin?.subject_id)
  const deletionChanged = toDelete.some((item) => !selected.some((entry) => entry.id === item.id))
  function goFolder(item: FolderData) {
    reset(item.subject_id)
    setFolder(item.id)
  }
  function handleFolder(item: FolderData) {
    setActiveActionFolder(item)
    show('folderActions')
  }
  function chooseOwner(item: Entry) {
    const row = byId.get(item.id)
    if (!row) return
    if (selected.some((c) => c.id === item.id)) {
      select(selected.filter((c) => c.id !== item.id))
    } else if (selected.length >= 100) notify('За раз можно выбрать до 100 материалов.')
    else {
      const origin = { subject_id: row.subject_id, folder_id: row.folder_id }
      select([...selected, { id: item.id, title: item.title, origin }])
    }
  }
  function unselect(ids: string[]) {
    const changed = new Set(ids)
    select((previous) => previous.filter((item) => !changed.has(item.id)))
  }
  function chosenRows(copies: CopyItem[]) {
    return copies.flatMap((c) => {
      const item = byId.get(c.id)
      return item ? [item] : []
    })
  }
  function beginMove(copies: CopyItem[]) {
    const rows = chosenRows(copies)
    if (!rows.length) return
    if (rows.some((row) => row.subject_id !== rows[0].subject_id)) {
      notify('Для переноса выберите материалы из одного предмета.')
      return
    }
    setToMove(rows)
    show('move')
  }
  function beginDrop(ids: string[], destination: FolderData | null) {
    setDragging(false)
    if (guest || !ids.length) return
    const rows = ids.flatMap((id) => {
      const item = byId.get(id)
      return item ? [item] : []
    })
    const targetSubject = destination?.subject_id || currentSubject?.id
    if (
      rows.length !== ids.length ||
      !targetSubject ||
      rows.some((row) => row.subject_id !== targetSubject)
    ) {
      notify('Перемещать можно только внутри одного предмета.')
      return
    }
    const different = rows.filter((m) => (m.folder_id ?? null) !== (destination?.id ?? null))
    if (different.length) {
      setToMove(different)
      setDropTarget(destination)
      show('drop')
    }
  }
  function finishMove() {
    select([])
    close()
    notify('Материалы перемещены')
    refresh()
  }
  async function organize(proposalId: string, action: OrganizationAction) {
    if (!proposalSubject) return
    await client.organize(proposalSubject, proposalId, action)
    setRecommendations((previous) =>
      previous
        ? {
            ...previous,
            items:
              action.action === 'snooze'
                ? previous.items.map((p) => (p.id === proposalId ? { ...p, snoozed: true } : p))
                : previous.items.filter((p) => p.id !== proposalId),
          }
        : previous,
    )
    if (action.action !== 'snooze') setLatest(undefined)
    if (action.action === 'accept') {
      unselect(action.material_ids ?? proposals.find((p) => p.id === proposalId)?.material_ids ?? [])
      notify('Материалы перемещены')
    }
    refresh()
  }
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
  function studySelected() {
    if (selected.length === 1) openAI('material', selected[0].id)
    else {
      setStudyKey({ kind: 'materials', ids: selected.map((item) => item.id) })
      reset('ai')
    }
  }

  async function deleteSelected() {
    const ids = toDelete.map((item) => item.id)
    if (ids.length === 1) await client.remove(ids[0])
    else await client.removeMaterials(ids)
    const removed = new Set(ids)
    setData((previous) => previous && {
      ...previous,
      materials: previous.materials.filter((item) => !removed.has(item.id)),
    })
    setFound((previous) => previous && {
      ...previous,
      items: previous.items.filter((item) => !removed.has(item.material_id)),
    })
    unselect(ids)
    close()
    refresh()
    notify(ids.length === 1 ? 'Материал удалён' : 'Материалы удалены')
  }

  // Start the POST from the user's action (or the login callback), never from a render effect.
  function save(copies: CopyItem[], account = user, folderId?: string) {
    if ((!copies.length && !folderId) || busy) return
    setBatch(copies)
    setBatchFolder(folderId)
    setResults(undefined)
    if (!account) {
      show('saveAuth')
      return
    }
    show('import')
    void run(async () => {
      try {
        const ids = copies.map((item) => item.id)
        const destination = workspace(account.workspace_id)
        const response = folderId
          ? await destination.saveFolder(id, folderId, pinned ?? undefined)
          : await destination.save(id, ids, pinned ?? undefined)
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
    } else if (dialog === 'saveAuth') save(batch, account, batchFolder)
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
  function addFolder(item: FolderData) {
    setData((d) => d && { ...d, folders: [...d.folders.filter((f) => f.id !== item.id), item] })
  }
  function saveFullFolder(item: FolderData) {
    save(
      materials.filter((m) => m.folder_id === item.id).map((m) => ({ id: m.id, title: m.title })),
      user,
      item.id,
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
        {!pinned &&
          pages
            .filter((p) => !guest || p[0] === 'all')
            .map(([key, label, Icon]) => (
              <button
                key={key}
                className={key === 'imported' ? 'copiesNav' : undefined}
                aria-current={tab === key && !q ? 'page' : undefined}
                onClick={() => key === 'ai' ? openAI() : reset(key)}
              >
                <Icon />
                {label}
              </button>
            ))}
        {user && (
          <button onClick={() => show('friends')}>
            <Link2 /> Дружественные ссылки
          </button>
        )}
        {!studyMode && !pinned && (
          <div className="subHead">
            Предметы
            {!guest && (
              <button className="icon" aria-label="Создать предмет" onClick={() => show('subject')}>
                <Plus />
              </button>
            )}
          </div>
        )}
        {!studyMode && !pinned &&
          subjects.map((s) => (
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
        {!studyMode && !subjects.length && !guest && !pinned && (
          <button onClick={() => show('subject')}>
            <Plus />
            Новый предмет
          </button>
        )}
      </nav>
      <div className="sideEnd">
        {!studyMode && <Cat />}
        <button onClick={() => show('help')}>
          <Keyboard />
          Быстрые клавиши
        </button>
      </div>
    </>
  )
  const folderSection = visibleFolders.length > 0 && (
    <section className={'folderSection' + (subjectOverview && !dragging ? ' subjectFolderSection' : '')} aria-label="Папки">
      <h2>{dragging && activeFolder ? 'Другие папки предмета' : 'Папки'}</h2>
      <div className={'folderGrid ' + (list ? 'folderList' : '')}>
        {visibleFolders.map((item) => (
          <FolderTile
            key={item.id}
            folder={item}
            subject={item.subject}
            open={() => goFolder(item)}
            actions={() => handleFolder(item)}
            drop={!guest && !q ? (ids) => beginDrop(ids, item) : undefined}
          />
        ))}
      </div>
    </section>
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
  const historyProps = {
    chats: chatHistory?.chats,
    error: chatHistory?.error,
    sources: studySources,
    selected: studyKey,
    choose: (item: StudySelection) => { setStudyKey(item); close() },
  }
  return (
    <div className={studyMode ? 'shell studyShell' : 'shell'}>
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
          {studyMode ? <div className="studyHeaderSpace" /> : <div className="search">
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
          </div>}
          {studyMode && (
            <button type="button" className="icon mobile" aria-label="История чатов" onClick={() => show('history')}>
              <History />
            </button>
          )}
          {guest && (user ? (
            <a className="outline" href="/">
              <ArrowLeft />
              Моя база
            </a>
          ) : (
            <button className="outline" onClick={() => show('auth')}>
              Войти
            </button>
          ))}
          {user && (
            <button className="profile" aria-label="Аккаунт" onClick={() => show('profile')}>
              <Avatar />
              <ChevronDown size={16} />
            </button>
          )}
        </header>
        {studyMode ? (
          <div className="studyLayout">
            <div className="studyHistoryPane">
              <ChatHistory {...historyProps} />
            </div>
            <Assistant workspaceId={id} source={studySource} sources={studySources}
              onSource={setStudyKey} chatgpt={chatgpt} onAccount={() => show('profile')}
              onHistoryChange={() => setHistoryVersion((version) => version + 1)} />
          </div>
        ) : <section className="content">
          {guest && (
            <div className="guest">
              <Eye />
              {info.name} · Только чтение
            </div>
          )}
          {activeFolder && !pinned && !q && (
            <div className="folderTrail">
              <button className="link" onClick={() => reset(activeFolder.subject_id)}>
                <ArrowLeft />
                {subject}
              </button>
              <span aria-hidden="true">/</span>
              <span>{activeFolder.name}</span>
            </div>
          )}
          <div className="heading">
            <h1>
              {!waiting && (!q || !found?.error) && titleParts ? (
                <>
                  {titleParts[1]}
                  <span className="headingTitleEnd">
                    <span className="headingTitleWord">{titleParts[2]}</span>{' '}<small>{headingCount}</small>
                  </span>
                </>
              ) : title}
            </h1>
            <div className="folderButtons">
              {!guest && (!q || hasStudySelection) && (
                <button
                  className="outline"
                  disabled={emptyStudyFolder}
                  title={emptyStudyFolder ? 'В папке пока нет материалов' : undefined}
                  onClick={() => {
                    if (hasStudySelection) studySelected()
                    else if (activeFolder) openAI('folder', activeFolder.id)
                    else openAI()
                  }}
                >
                  <GraduationCap /> Подготовиться с помощником{hasStudySelection ? ' (' + selected.length + ')' : ''}
                </button>
              )}
              {guest && user && shareToken && user.workspace_id !== id && (
                <button className="outline" onClick={() => show('saveFriend')}>
                  <Link2 /> Сохранить ссылку
                </button>
              )}
              {!q &&
                (activeFolder ? (
                  guest ? (
                    <button
                      className="outline"
                      disabled={!activeFolder.material_count || busy}
                      onClick={() => saveFullFolder(activeFolder)}
                    >
                      <BookmarkPlus />
                      Сохранить папку
                    </button>
                  ) : (
                    <button className="outline" onClick={() => handleFolder(activeFolder)}>
                      <Folder />
                      Действия папки
                    </button>
                  )
                ) : (
                  !guest &&
                  currentSubject && (
                    <button className="outline" onClick={() => show('folderNew')}>
                      <FolderPlus />
                      Новая папка
                    </button>
                  )
                ))}
              {guest ? saveBtn : create}
            </div>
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
          {!guest && selected.length > 0 && (
            <div className="selection folderButtons">
              {canMove && (
                <button className="outline" onClick={() => beginMove(selected)}>
                  <FolderInput />
                  Переместить выбранные ({selected.length})
                </button>
              )}
              <div className="selectionActions">
                <button className="link" onClick={() => select([])}>
                  <X />
                  Снять выбор
                </button>
                <button className="link danger" onClick={() => { setToDelete(selected); show('delete') }}>
                  <Trash2 />
                  Удалить
                </button>
              </div>
            </div>
          )}
          {proposalSubject && (
            <ProposalStrip
              proposals={proposals}
              latestMaterial={latest}
              submit={organize}
              open={() => show('proposals')}
            />
          )}
          <div className={subjectOverview ? "tools subjectTools" : "tools"}>
            {subjectOverview && subjectFolders.length > 0 && (
              <Picker
                icon={<Folder />}
                label="Папка"
                value={appliedFolderFilter}
                options={{
                  '': 'Все папки',
                  unfiled: 'Без папки',
                  ...Object.fromEntries(subjectFolders.map((item) => [item.id, item.name])),
                }}
                change={(value) => { setFolderFilter(value); select([]) }}
              />
            )}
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
          {(!subjectOverview || dragging) && folderSection}
          {!guest && dragging && currentSubject && (
            <div
              className="folderDrop"
              onDragOver={(event) => {
                if (isFolderDrag(event)) {
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                }
              }}
              onDrop={(event) => {
                if (isFolderDrag(event)) {
                  event.preventDefault()
                  beginDrop(droppedMaterials(event), null)
                }
              }}
            >
              <Move />В предмет, без папки
            </div>
          )}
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
                  withinSubject={subjectOverview}
                  guest={guest}
                  favorite={stars.includes(item.id)}
                  selected={selected.some((c) => c.id === item.id)}
                  toggle={() => toggle(item)}
                  open={() => open(item)}
                  ownerSelection={guest ? undefined : () => chooseOwner(item)}
                  dragStart={
                    !guest && currentSubject && !q
                      ? (event) => {
                          startFolderDrag(
                            event,
                            canMove && selected.some((c) => c.id === item.id)
                              ? selected.map((c) => c.id)
                              : [item.id],
                          )
                          setDragging(true)
                        }
                      : undefined
                  }
                  dragEnd={() => setDragging(false)}
                  more={() => {
                    focus(item)
                    show('actions')
                  }}
                />
              ))}
            </div>
          ) : q && visibleFolders.length ? null : q || tag || format || appliedFolderFilter ? (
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
          ) : !guest && !materials.length && !currentSubject ? (
            <section className="starter">
              <div className="fan">
                <Cover name="Физика" />
                <Cover name="История" />
                <Cover name="Математика" />
              </div>
              <h2>Добавьте первый учебный материал</h2>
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
            <Empty
              title={
                activeFolder
                  ? 'В этой папке пока пусто'
                  : subject
                    ? 'В этом предмете пока нет материалов'
                    : 'Здесь пока нет материалов'
              }
            >
              {!guest && (
                <p>Добавьте файл или напишите заметку. Предмет можно создать при добавлении.</p>
              )}
            </Empty>
          )}
          {subjectOverview && !dragging && folderSection}
        </section>}
      </main>
      {notice && (
        <div className="toast" role="status">
          <Check />
          {notice}
        </div>
      )}
      {dialog === 'nav' && (
        <Modal title="UniCloud" kind="drawer" close={close}>
          {sidebar}
        </Modal>
      )}
      {studyMode && dialog === 'history' && (
        <Modal title="История чатов" kind="studyHistoryDialog" close={close}>
          <ChatHistory {...historyProps} showHeading={false} />
        </Modal>
      )}
      {user && (dialog === 'friends' || dialog === 'saveFriend') && (
        <FriendLinks token={dialog === 'saveFriend' ? shareToken : undefined}
          close={close} ownClient={guest ? workspace(user.workspace_id) : client} />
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
            <div className="accountIdentity">
              <Avatar />
              <strong>{user?.email || 'Аккаунт UniCloud'}</strong>
            </div>
            {!guest && <ChatGPTConnectionForm workspaceId={id} chatgpt={chatgpt} />}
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
          page={current?.page || linkPage}
          pages={current?.pages}
          client={client}
          close={close}
        />
      )}
      {dialog === 'actions' && current && (
        <Modal title={current.title} close={close} busy={busy}>
          <div className="actions">
            <p>
              {[current.subject, current.folder_name, cap(current.tag), current.author]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <Status item={current} />
            <Alert>{error}</Alert>
            {current.file_type !== 'note' && (
              <a href={client.scoped(current.open_url)} download>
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
                <button disabled={busy} onClick={() => openAI('material', current.id)}>
                  <GraduationCap />
                  Подготовиться с помощником
                </button>
                <button disabled={busy} onClick={() => edit(current)}>
                  <Pencil />
                  Изменить
                </button>
                <button disabled={busy} onClick={() => beginMove(menuBatch)}>
                  <FolderInput />
                  Переместить в папку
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
          retry={() => save(batch, user, batchFolder)}
          close={close}
        />
      )}
      {dialog === 'folderActions' && activeActionFolder && (
        <Modal title={activeActionFolder.name} close={close} busy={busy}>
          <div className="actions">
            <button onClick={() => goFolder(activeActionFolder)}>
              <Folder />
              Открыть папку
            </button>
            {guest ? (
              <button
                disabled={busy || !activeActionFolder.material_count}
                onClick={() => saveFullFolder(activeActionFolder)}
              >
                <BookmarkPlus />
                Сохранить папку
              </button>
            ) : (
              <>
                <button onClick={() => show('folderEdit')}>
                  <Pencil />
                  Переименовать папку
                </button>
                <button onClick={() => show('folderShare')}>
                  <Link2 />
                  Поделиться папкой
                </button>
                <button onClick={() => show('folderDelete')}>
                  <Trash2 />
                  Удалить папку
                </button>
              </>
            )}
          </div>
        </Modal>
      )}
      {!guest && (
        <>
          {dialog === 'folderNew' && currentSubject && (
            <FolderName
              close={close}
              save={async (name) => {
                addFolder(await client.createFolder(currentSubject.id, name))
                refresh()
              }}
            />
          )}
          {dialog === 'folderEdit' && activeActionFolder && (
            <FolderName
              folder={activeActionFolder}
              close={close}
              save={async (name) => {
                addFolder(await client.renameFolder(activeActionFolder.id, name))
                refresh()
              }}
            />
          )}
          {dialog === 'folderDelete' && activeActionFolder && (
            <Modal title="Удалить папку?" close={close} busy={busy}>
              <p>
                Папка «{activeActionFolder.name}» исчезнет. Все материалы останутся в предмете, а ссылка
                на папку перестанет действовать.
              </p>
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
                      await client.removeFolder(activeActionFolder.id)
                      if (folderFilter === activeActionFolder.id) setFolderFilter('')
                      if (activeFolder?.id === activeActionFolder.id)
                        reset(activeActionFolder.subject_id)
                      else close()
                      refresh()
                      notify('Папка удалена, материалы сохранены')
                    })
                  }
                >
                  Удалить папку
                </button>
              </div>
            </Modal>
          )}
          {dialog === 'folderShare' && activeActionFolder && (
            <Share client={client} folder={activeActionFolder} close={close} />
          )}
          {dialog === 'move' && toMove.length > 0 && (
            <MoveForm
              client={client}
              materials={toMove}
              folders={folders.filter((f) => f.subject_id === toMove[0].subject_id)}
              close={close}
              done={finishMove}
            />
          )}
          {dialog === 'drop' && toMove.length > 0 && (
            <MoveDrop
              client={client}
              items={toMove}
              destination={dropTarget}
              close={close}
              done={finishMove}
            />
          )}
          {dialog === 'proposals' && proposalSubject && (
            <Proposals proposals={proposals} materials={materials} submit={organize} close={close} />
          )}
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
          {(dialog === 'add' || (dialog === 'edit' && editing)) && (
            <MaterialForm
              material={dialog === 'edit' ? editing : undefined}
              client={client}
              subjects={subjects}
              tags={tags}
              initialTag={tag === 'untagged' ? '' : tag}
              onTag={addTag}
              initial={currentSubject?.id ?? ''}
              initialFolder={activeFolder?.id}
              folders={folders}
              onFolder={addFolder}
              onSubject={addSubject}
              close={close}
              done={(item) => {
                if (dialog === 'edit') {
                  if (editing && !sameLocation(editing, item)) unselect([item.id])
                  setData(
                    (d) =>
                      d && {
                        ...d,
                        materials: d.materials.map((m) => (m.id === item.id ? item : m)),
                      },
                  )
                  close()
                  notify('Изменения сохранены')
                } else {
                  const justAddedFolder = item.folder_id ? folderById.get(item.folder_id) : undefined
                  if (justAddedFolder) goFolder(justAddedFolder)
                  else reset(item.subject_id)
                  setLatest(item.folder_id ? undefined : item.id)
                  notify('Материал добавлен')
                }
                refresh()
              }}
            />
          )}
          {dialog === 'delete' && toDelete.length > 0 && (
            <Modal title={toDelete.length === 1 ? 'Удалить материал?' : 'Удалить выбранные материалы?'} close={close} busy={busy}>
              <p>
                {toDelete.length === 1 ? `«${toDelete[0].title}» исчезнет из вашей базы.`
                  : `Из вашей базы исчезнут выбранные материалы (${toDelete.length}).`}{' '}
                Сохранённые друзьями копии останутся.
              </p>
              <Alert>{deletionChanged ? 'Список изменился. Закройте окно и выберите материалы заново.' : error}</Alert>
              <div className="actions">
                <button disabled={busy} onClick={close}>
                  Отмена
                </button>
                <button
                  className="primary"
                  disabled={busy || deletionChanged}
                  onClick={() => void run(deleteSelected)}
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
