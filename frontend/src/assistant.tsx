import { useEffect, useRef, useState, type FormEvent } from 'react'
import { BookOpen, ClipboardCheck, ChevronDown, FileText, FolderOpen, GraduationCap, KeyRound, Search, Send, Sparkles, Trash2, X } from 'lucide-react'
import { assistantApi, message, workspace, type AssistantMode, type ChartData, type StudyConversation, type StudySelection, type StudySource, type StudyTarget, type StudyTurn } from './api'
import { Alert, Modal } from './common'
import './assistant.css'

export type ChatGPTPlan = { email: string; model: string }
export type PlanModel = { id: string; name: string }

export function useChatGPTPlan(workspaceId: string, editable: boolean) {
  const modelKey = 'polka/chatgpt-model/' + workspaceId
  const [plan, setPlan] = useState<ChatGPTPlan>()
  const [models, setModels] = useState<PlanModel[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(editable)
  useEffect(() => {
    if (!editable) { setLoading(false); return }
    let disposed = false
    const client = assistantApi(workspaceId)
    setLoading(true)
    void (async () => {
      try {
        const status = await client.chatgptStatus()
        if (disposed || !status.connected) return
        setPlan({ email: status.email, model: '' })
        const available = await client.chatgptModels()
        if (disposed) return
        setModels(available)
        let preferred: string | null = null
        try {
          preferred = localStorage.getItem(modelKey)
        } catch { /* Browser storage is optional. */ }
        const model = available.find((item) => item.id === preferred) ?? available[0]
        setPlan({ email: status.email, model: model?.id ?? '' })
        if (!available.length) setError('Для этого аккаунта не нашлось доступных моделей.')
      } catch (e) {
        if (!disposed) setError(message(e))
      } finally {
        if (!disposed) setLoading(false)
      }
    })()
    return () => { disposed = true }
  }, [workspaceId, editable, modelKey])

  function chooseModel(model: string) {
    setPlan(previous => previous && { ...previous, model })
    try {
      localStorage.setItem(modelKey, model)
    } catch { /* Keep the choice in memory when storage is disabled. */ }
  }
  return { plan, setPlan, chooseModel, models, error, loading }
}

type ChatGPTConnection = ReturnType<typeof useChatGPTPlan>
const signInResult = new URLSearchParams(location.search).get('chatgpt')
if (signInResult) {
  const clean = new URL(location.href)
  clean.searchParams.delete('chatgpt')
  history.replaceState(null, '', clean)
}
export const returnedFromChatGPT = Boolean(signInResult)

export function ChatGPTConnectionForm({ workspaceId, chatgpt }: {
  workspaceId: string; chatgpt: ChatGPTConnection
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(
    signInResult === 'denied' ? 'Разреши использование тарифа ChatGPT, чтобы подключить цифрового помощника.' :
    signInResult === 'expired' ? 'Сессия входа истекла. Начни вход заново.' :
    signInResult === 'error' ? 'Не удалось завершить вход. Попробуй подключиться снова.' : '',
  )
  const client = assistantApi(workspaceId)
  async function connect() {
    setBusy(true); setError(''); setNotice('')
    try {
      const { url } = await client.chatgptStart()
      location.assign(url)
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }
  async function disconnect() {
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await client.chatgptDisconnect()
      chatgpt.setPlan(undefined)
      if (!result.revoked) setNotice('ChatGPT отключён. Доступ со стороны ChatGPT можно проверить в настройках использования.')
    } catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }
  return <section className="aiConnection stack">
    <div><h3>Подключение ChatGPT</h3>
      <p>Помощник использует лимиты твоего тарифа. Для ответов ChatGPT получает сообщения диалога и фрагменты выбранных материалов.</p>
    </div>
    {chatgpt.loading ? <p role="status">Проверяем подключение…</p> : chatgpt.plan ? <>
      <p className="aiSuccess" role="status">ChatGPT подключён{chatgpt.plan.email ? ' · ' + chatgpt.plan.email : ''}</p>
      <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">Лимиты и доступ в ChatGPT</a>
      {chatgpt.models.length > 0 && <label className="aiModel">Модель
        <span className="aiModelField"><select aria-label="Модель ChatGPT" value={chatgpt.plan.model}
          onChange={(e) => chatgpt.chooseModel(e.target.value)}>
          {chatgpt.models.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
        </select><ChevronDown size={16} aria-hidden="true" /></span>
      </label>}
      <div className="aiConnectionActions">
        <button className="outline" type="button" disabled={busy} onClick={() => void connect()}>Войти повторно</button>
        <button className="link" type="button" disabled={busy} onClick={() => void disconnect()}>Отключить</button>
      </div>
    </> : <button className="primary" type="button" data-oai-siwc-button disabled={busy} onClick={() => void connect()}>
      <KeyRound /> {busy ? 'Открываем ChatGPT…' : 'Войти через ChatGPT'}
    </button>}
    <Alert>{error || notice || (chatgpt.plan && chatgpt.error) || ''}</Alert>
  </section>
}

const skills = [
  { id: 'report', name: 'Разобрать материал', prompt: 'Кратко разбери главное в выбранном материале.', icon: ClipboardCheck },
  { id: 'explain', name: 'Объяснить сложное', prompt: 'Объясни самые сложные понятия простыми словами и приведи пример.', icon: BookOpen },
  { id: 'defense', name: 'Потренировать защиту', prompt: 'Начни тренировочную защиту. Задай первый вопрос и дождись ответа.', icon: GraduationCap },
] as const

function AnswerText({ content }: { content: string }) {
  return <div className="aiText">{content.split(/(\x60\x60\x60[\s\S]*?\x60\x60\x60)/g).map((part, i) =>
    part.startsWith('\x60\x60\x60')
      ? <pre key={i}><code>{part.slice(3, -3).replace(/^[\w+-]+\n/, '')}</code></pre>
      : <div key={i}>{part.split('\n').map((line, j) => line ? <p key={j} className={line.startsWith('#') ? 'aiSubhead' : ''}>
        {line.replace(/^#{1,6}\s+/, '').split(/(\*\*[^*]+\*\*)/g).map((piece, k) =>
          piece.startsWith('**') ? <strong key={k}>{piece.slice(2, -2)}</strong> : piece)}
      </p> : <br key={j} />)}</div>
  )}</div>
}

function StudyChart({ chart }: { chart: ChartData }) {
  const colors = ['#d9421d', '#17766d', '#4b62ad', '#985a9b']
  const all = chart.series.flatMap(s => s.points)
  if (!all.length) return null
  const xmin = Math.min(...all.map(([x]) => x)), xmax = Math.max(...all.map(([x]) => x))
  const ymin = Math.min(...all.map(([, y]) => y), 0), ymax = Math.max(...all.map(([, y]) => y), 0)
  const x = (n: number) => 64 + (n - xmin) / (xmax - xmin || 1) * 460
  const y = (n: number) => 212 - (n - ymin) / (ymax - ymin || 1) * 180
  const format = (n: number) => Number(n.toPrecision(3)).toString()
  const ticks = Array.from({ length: 5 }, (_, i) => ymin + (ymax - ymin) * i / 4)
  return <figure className="studyChart">
    <figcaption>{chart.title}</figcaption>
    <svg viewBox="0 0 570 262" role="img" aria-label={chart.title}>
      {ticks.map((v, i) => <g key={i}><line x1="64" x2="524" y1={y(v)} y2={y(v)} stroke="#e2e8e5" /><text x="54" y={y(v) + 4} textAnchor="end">{format(v)}</text></g>)}
      <line x1="64" x2="524" y1={y(0)} y2={y(0)} stroke="#74837e" />
      <line x1="64" x2="64" y1="32" y2="212" stroke="#74837e" />
      {Array.from({ length: 5 }, (_, i) => xmin + (xmax - xmin) * i / 4).map((v, i) =>
        <text key={i} x={x(v)} y="229" textAnchor="middle">{format(v)}</text>)}
      <text x="294" y="252" textAnchor="middle">{chart.x_label}</text>
      <text x="15" y="122" transform="rotate(-90 15 122)" textAnchor="middle">{chart.y_label}</text>
      {chart.series.map((s, i) => <g key={i} fill={colors[i]} stroke={colors[i]}>
        {chart.kind === 'line' && <polyline fill="none" strokeWidth="2.5" points={s.points.map(([a,b]) => x(a)+','+y(b)).join(' ')} />}
        {s.points.map(([a,b], j) => chart.kind === 'bar'
          ? <rect key={j} x={x(a) - 6 + (i - chart.series.length / 2) * 8} y={Math.min(y(b), y(0))} width="12" height={Math.max(1, Math.abs(y(b)-y(0)))}><title>{s.name}: {a}, {b}</title></rect>
          : <circle key={j} cx={x(a)} cy={y(b)} r={chart.kind === 'scatter' ? 4 : 3}><title>{s.name}: {a}, {b}</title></circle>)}
      </g>)}
    </svg>
    <div className="chartLegend">{chart.series.map((s, i) => <span key={i}><i style={{ background: colors[i] }} />{s.name}</span>)}</div>
  </figure>
}


function SourcePicker({ workspaceId, kind, options, close, choose }: {
  workspaceId: string; kind: StudySource['kind']; options: StudySource[]; close: () => void;
  choose: (source: StudySource) => void
}) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ query: string; ids: string[]; unavailable?: boolean }>()
  const isFile = kind === 'material'
  const trimmed = query.trim()
  const words = trimmed.toLocaleLowerCase().split(/\s+/)
  const localMatches = options.filter((item) =>
    words.every((word) => (item.label + ' ' + item.subject + ' ' + (item.format || '')).toLocaleLowerCase().includes(word)),
  )
  const remote = found?.query === trimmed ? found : undefined
  const searching = isFile && trimmed.length >= 2 && !remote
  useEffect(() => {
    if (!isFile || trimmed.length < 2) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const result = await workspace(workspaceId).search(trimmed, controller.signal)
        if (!controller.signal.aborted) {
          setFound({ query: trimmed, ids: result.items.map((item) => item.material_id) })
        }
      } catch {
        if (!controller.signal.aborted) setFound({ query: trimmed, ids: [], unavailable: true })
      }
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [workspaceId, isFile, trimmed])

  const byId = new Map(options.map((item) => [item.id, item]))
  const filtered = [...new Set([...localMatches.map((item) => item.id), ...(remote?.ids ?? [])])]
    .map((id) => byId.get(id)).filter((item) => item !== undefined)
  const Icon = isFile ? FileText : FolderOpen
  return (
    <Modal title={isFile ? 'Выбрать файл' : 'Выбрать папку'} close={close} kind="studySetup">
      <div className="stack">
        <label className="studyPickerSearch">
          <Search size={17} aria-hidden="true" />
          <input data-focus aria-label={isFile ? 'Поиск по файлам' : 'Поиск по папкам'}
            placeholder={isFile ? 'Название или текст файла' : 'Папка или предмет'}
            value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <div className="studySourceList">
          {filtered.map((item) => (
            <button type="button" className="outline studySourceOption" key={item.id}
              disabled={item.empty} onClick={() => choose(item)}>
              <Icon size={18} aria-hidden="true" />
              <span><strong>{item.label}</strong><small>{[item.subject, item.format, item.empty && 'Пустая папка'].filter(Boolean).join(' · ')}</small></span>
            </button>
          ))}
          {searching && <p className="studySearchStatus" role="status">Ищем по содержимому…</p>}
          {remote?.unavailable && <p className="studySearchStatus" role="status">Поиск по тексту недоступен. Можно искать по названию.</p>}
          {!filtered.length && !searching && !remote?.unavailable &&
            <p>{trimmed ? 'Ничего не найдено.' : isFile ? 'В библиотеке ещё нет материалов.' : 'В библиотеке ещё нет папок.'}</p>}
        </div>
      </div>
    </Modal>
  )
}

export function useChatHistory(workspaceId: string, enabled: boolean, version: number) {
  const [result, setResult] = useState<{ workspaceId: string; chats?: StudyConversation[]; error?: string }>()
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    assistantApi(workspaceId).history(controller.signal)
      .then((chats) => {
        if (!controller.signal.aborted) setResult({ workspaceId, chats })
      })
      .catch((e) => {
        if (!controller.signal.aborted) setResult({ workspaceId, error: message(e) })
      })
    return () => controller.abort()
  }, [workspaceId, enabled, version])
  return result?.workspaceId === workspaceId ? result : undefined
}

function selectionKey(source: StudySelection) {
  return source.kind === 'materials' ? 'materials:' + [...source.ids].sort().join(',') : source.kind + ':' + source.id
}

export function ChatHistory({ chats, error, sources, selected, choose, showHeading = true }: {
  chats?: StudyConversation[]
  error?: string
  sources: StudySource[]
  selected?: StudySelection
  choose: (source: StudySelection) => void
  showHeading?: boolean
}) {
  const labels = new Map(sources.map((source) => [source.kind + ':' + source.id, source.label]))
  const active = selected && selectionKey(selected)
  return (
    <section className="chatHistory" aria-label="История чатов">
      {showHeading && <h2 className="chatHistoryTitle">История чатов</h2>}
      <div className="chatHistoryList">
        {error ? <Alert>{error}</Alert> : !chats ? <small role="status">Загружаем чаты…</small>
          : !chats.length ? <small>Пока нет сохранённых чатов</small>
          : chats.map(({ source, title, updated_at }) => {
            const keys = source.kind === 'materials' ? source.ids.map((id) => 'material:' + id) : [source.kind + ':' + source.id]
            const names = keys.map((key) => labels.get(key))
            const available = names.every(Boolean)
            const sourcesLabel = names.length > 3
              ? names.slice(0, 3).join(', ') + ' и ещё ' + (names.length - 3)
              : names.join(', ')
            const label = title || sourcesLabel || 'Диалог'
            const details = available ? sourcesLabel : 'Источник недоступен'
            const key = selectionKey(source)
            return (
              <button key={key} type="button" aria-current={key === active ? 'true' : undefined}
                title={[label, details, updated_at && new Date(updated_at).toLocaleDateString('ru-RU')].filter(Boolean).join(' · ')}
                disabled={!available} onClick={() => choose(source)}>
                <span className="chatHistoryLabel">{label}</span>
              </button>
            )
          })}
      </div>
    </section>
  )
}

export function Assistant({ workspaceId, source, sources, onSource, chatgpt, onAccount, onHistoryChange }: {
  workspaceId: string; source?: StudyTarget; sources: StudySource[];
  onSource: (source?: StudySelection) => void; chatgpt: ChatGPTConnection; onAccount: () => void
  onHistoryChange: () => void
}) {
  const [picker, setPicker] = useState<StudySource['kind']>()
  const sourceKey = source?.kind === 'materials' ? source.files.map((file) => file.id).sort().join(',') : source?.id
  const pickActions = (
    <div className="studyContextActions">
      <button type="button" className={source ? 'outline' : 'primary'} onClick={() => setPicker('material')}>
        <FileText size={17} /> Выбрать файл
      </button>
      <button type="button" className="outline" onClick={() => setPicker('folder')}>
        <FolderOpen size={17} /> Выбрать папку
      </button>
    </div>
  )
  return (
    <section className={source ? 'content studyPage' : 'content studyPage studyPageEmpty'} aria-label="Цифровой помощник">
      <h1>Цифровой помощник</h1>
      {source ? <>
        <div className="studyContext">
          <div className="studyContextTitle" aria-live="polite">
            {source.kind === 'folder' ? <FolderOpen size={18} /> : <FileText size={18} />}
            {source.kind === 'materials' ? (
              <div>
                <strong>Выбранные файлы ({source.files.length})</strong>
                <ul className="studySelectedFiles">{source.files.map((file) => (
                  <li key={file.id}>{file.label}</li>
                ))}</ul>
              </div>
            ) : <div><strong>{source.label}</strong><small>{source.subject}</small></div>}
            <button type="button" className="icon"
              aria-label={source.kind === 'materials' ? 'Убрать файлы из чата' : 'Убрать материал из чата'}
              onClick={() => onSource()}>
              <X size={17} />
            </button>
          </div>
          {pickActions}
        </div>
        <StudyChat key={source.kind + ':' + sourceKey} workspaceId={workspaceId}
          source={source} sourceKey={sourceKey} chatgpt={chatgpt} onAccount={onAccount} onHistoryChange={onHistoryChange} />
      </> : (
        <div className="studyChatPanel studySourceGate">
          <div className="assistantWelcome">
            <div className="assistantIcon"><Sparkles /></div>
            <h2>Выбери материал для разбора</h2>
            <p>Открой один файл или целую папку из библиотеки. После этого сможешь задать вопрос по материалам.</p>
            {pickActions}
          </div>
        </div>
      )}
      {picker && <SourcePicker workspaceId={workspaceId} kind={picker} options={sources.filter((item) => item.kind === picker)}
        close={() => setPicker(undefined)} choose={(item) => { onSource(item); setPicker(undefined) }} />}
    </section>
  )
}

function StudyChat({ workspaceId, source, sourceKey, chatgpt, onAccount, onHistoryChange }: {
  workspaceId: string; source: StudyTarget; sourceKey?: string; chatgpt: ChatGPTConnection; onAccount: () => void
  onHistoryChange: () => void
}) {
  const [turns, setTurns] = useState<StudyTurn[]>([])
  const [revision, setRevision] = useState(0)
  const [historyReady, setHistoryReady] = useState(false)
  const [mode, setMode] = useState<AssistantMode>('explain')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [pending, setPending] = useState(0)
  const emptyFolder = source.kind === 'folder' && Boolean(source.empty)
  const [emptyOnServer, setEmptyOnServer] = useState(false)
  const empty = emptyFolder || emptyOnServer
  const messages = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const running = useRef(false)
  const connected = Boolean(chatgpt.plan?.model)
  const canSend = connected && historyReady && !empty

  useEffect(() => {
    let disposed = false
    setHistoryReady(false)
    assistantApi(workspaceId).info(source).then((info) => {
      if (disposed) return
      setEmptyOnServer(info.materials === 0)
      setPending(info.pending)
      setTurns(info.turns)
      setRevision(info.revision)
      setHistoryReady(true)
    }).catch((e) => { if (!disposed) setProblem(message(e)) })
    return () => { disposed = true }
  }, [workspaceId, source.kind, sourceKey, emptyFolder])
  useEffect(() => {
    const pane = messages.current
    if (pane && (turns.length || busy)) pane.scrollTop = pane.scrollHeight
  }, [turns, busy])

  async function send(text: string, selected: AssistantMode = mode) {
    if (!text.trim() || !canSend || running.current || !chatgpt.plan?.model) return
    running.current = true
    setProblem('')
    setDraft('')
    setBusy(true)
    setMode(selected)
    const next: StudyTurn[] = [...turns, { role: 'user', content: text }]
    setTurns(next)
    try {
      const result = await assistantApi(workspaceId).send(source, {
        provider: 'chatgpt', model: chatgpt.plan.model, mode: selected, message: text, revision,
      })
      setTurns([...next, { role: 'assistant', content: result.reply, result }])
      setRevision(result.revision)
      onHistoryChange()
    } catch (e) {
      setProblem(message(e))
      setTurns(turns)
      setDraft(text)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  async function clear() {
    if (running.current || !window.confirm('Очистить этот диалог с помощником?')) return
    running.current = true
    setBusy(true)
    setProblem('')
    try {
      const result = await assistantApi(workspaceId).clear(source)
      setTurns([])
      setRevision(result.revision)
      onHistoryChange()
    } catch (e) { setProblem(message(e)) }
    finally { running.current = false; setBusy(false) }
  }

  return (
    <section className="studyChatPanel" aria-label="Чат с цифровым помощником">
      {!!turns.length && <div className="assistantHeader">
        <span>Диалог</span>
        <button className="icon" title="Очистить диалог" aria-label="Очистить диалог" disabled={busy} onClick={() => void clear()}>
          <Trash2 />
        </button>
      </div>}
      <div ref={messages} className="assistantMessages" aria-live="polite">
        {empty && <p role="status">В папке пока нет материалов. Выбери другой файл или папку.</p>}
        {!turns.length && !empty && <div className="assistantWelcome">
          <div className="assistantIcon"><Sparkles /></div>
          <h2>{source.kind === 'materials' ? 'Что разобрать по файлам?' : 'Что разобрать по материалу?'}</h2>
          <p>{source.kind === 'materials' ? 'Задай вопрос по выбранным файлам.' : 'Задай вопрос по выбранному материалу.'}</p>
          {canSend && <div className="quickSkills">{skills.map((s) => {
            const prompt = s.id === 'report' && source.kind === 'materials'
              ? 'Кратко разбери главное в выбранных файлах.' : s.prompt
            return (
              <button key={s.id} type="button" className={draft === prompt ? 'chosen' : ''}
                disabled={busy} onClick={() => {
                  setMode(s.id)
                  setDraft(prompt)
                  input.current?.focus({ preventScroll: true })
                }}>
                <s.icon /><span>{s.name}</span>
              </button>
            )
          })}</div>}
        </div>}
        {pending > 0 && !turns.length && <small>Часть материалов ещё индексируется.</small>}
        {turns.map((t, i) => <article key={i} className={'studyMessage ' + t.role}>
          <div className="studyMessageLabel">{t.role === 'user' ? 'Вы' : 'Цифровой помощник'}</div><AnswerText content={t.content} />
          {t.result?.chart && <StudyChart chart={t.result.chart} />}
          {t.result?.assessment && <div className="assessment"><strong>{t.result.assessment.topic} · {t.result.assessment.score}%</strong>
            <progress max="100" value={t.result.assessment.score} /><p>{t.result.assessment.feedback}</p></div>}
          {!!t.result?.sources.length && <div className="aiSources"><strong>Источники</strong>{t.result.sources.map(s =>
            <a key={s.id} href={'/?material=' + encodeURIComponent(s.material_id) + (s.page ? '&page=' + s.page : '')} target="_blank" rel="noreferrer">
              [{s.id}] {s.title}{s.page ? ' · стр. ' + s.page : ''}
            </a>)}</div>}
        </article>)}
        {busy && <div className="studyMessage assistant aiThinking"><span className="aiPulse" /> Готовлю ответ…</div>}
        {problem && <Alert>{problem}</Alert>}
      </div>
      <form className="assistantInput" onSubmit={(e: FormEvent) => { e.preventDefault(); void send(draft) }}>
        <textarea ref={input} aria-label="Сообщение помощнику" placeholder={empty ? 'Папка пуста' : connected ? "Напиши вопрос…" : "Подключи ChatGPT в аккаунте"} value={draft} maxLength={6000}
          disabled={busy || !canSend} onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft) }
          }} />
        <button className="primary" type="submit" disabled={!canSend || busy || !draft.trim()} aria-label="Отправить">
          <Send />
        </button>
      </form>
      <div className="assistantFoot">{connected ? 'Проверяй важные ответы по источникам.' :
        chatgpt.loading ? 'Проверяем подключение…' :
          <button type="button" className="link" onClick={onAccount}>Открыть настройки аккаунта</button>}
      </div>
    </section>
  )
}
