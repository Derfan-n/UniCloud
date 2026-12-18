import { useEffect, useRef, useState, type FormEvent } from 'react'
import { BookOpen, ChartNoAxesCombined, ClipboardCheck, GraduationCap, KeyRound, Lightbulb, Send, Sparkles, Target, Trash2 } from 'lucide-react'
import { assistantApi, message, type AssistantMode, type ChartData, type Folder, type StudyTurn } from './api'
import { Alert, Modal } from './common'
import './assistant.css'

export type AiConnection = { api_key: string; model: string }
type Turn = StudyTurn

const skills = [
  { id: 'plan', name: 'План подготовки', prompt: 'Составь план подготовки к этой контрольной точке.', icon: Target },
  { id: 'explain', name: 'Изучить с нуля', prompt: 'Объясни базу, необходимую для успешной сдачи.', icon: BookOpen },
  { id: 'analogies', name: 'Объяснить на аналогиях', prompt: 'Объясни самые сложные понятия на понятных аналогиях.', icon: Lightbulb },
  { id: 'report', name: 'Разобрать отчёт', prompt: 'Разбери отчёт и объясни, что нужно понимать в каждой части.', icon: ClipboardCheck },
  { id: 'practice', name: 'Практика', prompt: 'Дай первое практическое задание для закрепления материала.', icon: Sparkles },
  { id: 'defense', name: 'Симуляция защиты', prompt: 'Начни тренировочную защиту. Задай первый вопрос и дождись ответа.', icon: GraduationCap },
  { id: 'visualize', name: 'Графики и схемы', prompt: 'Покажи подходящую визуализацию ключевого понятия из материалов.', icon: ChartNoAxesCombined },
] as const

export function ConnectionForm({ workspaceId, connection, update }: {
  workspaceId: string; connection: AiConnection; update: (value: AiConnection) => void
}) {
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  function change(value: AiConnection) {
    update(value)
    setStatus('')
    setError('')
  }
  async function check() {
    setBusy(true); setStatus(''); setError('')
    try {
      await assistantApi(workspaceId).check(connection)
      setStatus('Подключение работает — модель доступна.')
    } catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }
  return <section className="aiConnection stack">
    <div><h3>Подключение OpenAI</h3><p>Ключ проекта из OpenAI API. Он хранится только до обновления страницы.</p></div>
    <label>API-ключ
      <input type="password" autoComplete="off" placeholder="sk-…" value={connection.api_key}
        disabled={busy} onChange={(e) => change({ ...connection, api_key: e.target.value.trim() })} />
    </label>
    <label>Модель
      <input value={connection.model} disabled={busy} placeholder="gpt-6-luna"
        onChange={(e) => change({ ...connection, model: e.target.value })} />
    </label>
    <div className="aiConnectionActions">
      <button className="outline" type="button" disabled={busy || !connection.api_key || !connection.model} onClick={() => void check()}>
        <KeyRound /> {busy ? 'Проверяем…' : 'Проверить ключ'}
      </button>
      {connection.api_key && <button className="link" disabled={busy} onClick={() => change({ ...connection, api_key: '' })}>Отключить</button>}
    </div>
    <Alert>{error}</Alert>
    {status && <p className="aiSuccess" role="status">{status}</p>}
    <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">Где получить API-ключ</a>
  </section>
}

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

export function Assistant({ workspaceId, folder, subject, connection, updateConnection, close }: {
  workspaceId: string; folder: Folder; subject: string; connection: AiConnection;
  updateConnection: (value: AiConnection) => void; close: () => void
}) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [revision, setRevision] = useState(0)
  const [historyReady, setHistoryReady] = useState(false)
  const [mode, setMode] = useState<AssistantMode>('explain')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState(!connection.api_key)
  const [context, setContext] = useState<{ materials: number; notes: number; ready: number; pending: number }>()
  const end = useRef<HTMLDivElement>(null)
  const running = useRef(false)
  useEffect(() => { assistantApi(workspaceId).info(folder.id).then(info => { setContext(info); setTurns(info.turns); setRevision(info.revision); setHistoryReady(true) }).catch(e => setError(message(e))) }, [workspaceId, folder.id])
  useEffect(() => { if (turns.length || busy) end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [turns, busy])
  const grades = new Map(turns.flatMap(t => t.result?.assessment ? [[t.result.assessment.topic, t.result.assessment] as const] : []))

  async function send(text: string, selected: AssistantMode = mode) {
    if (!text.trim() || !historyReady || running.current) return
    if (!connection.api_key) { setSettings(true); setError('Подключите свой API-ключ для начала подготовки.'); return }
    running.current = true
    setError(''); setDraft(''); setBusy(true); setMode(selected)
    const previous = turns
    const next: Turn[] = [...previous, { role: 'user', content: text }]
    setTurns(next)
    try {
      const result = await assistantApi(workspaceId).send(folder.id, {
        ...connection, mode: selected, message: text, revision,
      })
      const complete: Turn[] = [...next, { role: 'assistant', content: result.reply, result }]
      setTurns(complete); setRevision(result.revision)
    } catch (e) {
      setError(message(e)); setTurns(previous); setDraft(text)
    } finally { running.current = false; setBusy(false) }
  }

  return <Modal title="ИИ-наставник" kind="assistantModal" close={close} busy={busy}>
    <div className={'assistantLayout' + (settings ? ' settingsOpen' : '')}>
      <aside className="assistantSide">
        <div className="assistantIdentity"><div className="assistantIcon"><GraduationCap /></div><div><h3>{folder.name}</h3><p>{subject}</p><small className="mobileContext">{context?.materials ?? folder.material_count} материалов · {context?.notes ?? "…"} заметок</small></div></div>
        <div className="contextCard"><h4>Контекст контрольной точки</h4>
          <div className="contextCounts"><span><strong>{context?.materials ?? folder.material_count}</strong> материалов</span><span><strong>{context?.notes ?? '…'}</strong> заметок</span></div>
          <p>{context ? (context.pending ? 'Индексация ещё идёт. Новые фрагменты появятся автоматически.' : context.ready + ' источников готовы к анализу.') : 'Загружаем контекст…'}</p>
        </div>
        <div className="skillMenu"><h4>Режимы подготовки</h4>{skills.map(skill => <button key={skill.id} disabled={busy}
          className={mode === skill.id ? 'chosen' : ''} onClick={() => { setMode(skill.id); setDraft(skill.prompt) }}>
          <skill.icon size={18} /> {skill.name}</button>)}</div>
        {grades.size > 0 && <div className="aiGrades"><h4>Прогресс подготовки</h4>{[...grades.values()].map(g => <div key={g.topic}><span>{g.topic} <strong>{g.score}%</strong></span><progress max="100" value={g.score} /></div>)}</div>}
        <button className="outline connectionToggle" disabled={busy} onClick={() => setSettings(!settings)}><KeyRound /> {settings ? 'К диалогу' : connection.api_key ? 'Настройки ИИ' : 'Подключить ИИ'}</button>
      </aside>
      <section className="assistantChat">
        <div className="assistantHeader"><span><i className={connection.api_key ? 'connected' : ''} />{connection.api_key ? connection.model : 'Ключ не подключён'}</span>
          <button className="icon" title="Очистить диалог" aria-label="Очистить диалог" disabled={busy || !turns.length} onClick={async () => { if (!window.confirm('Очистить историю подготовки по этой работе?')) return; setBusy(true); try { const result = await assistantApi(workspaceId).clear(folder.id); setTurns([]); setRevision(result.revision) } catch (e) { setError(message(e)) } finally { setBusy(false) } }}><Trash2 /></button>
        </div>
        <div className="assistantMessages" aria-live="polite">
          {settings && <ConnectionForm workspaceId={workspaceId} connection={connection} update={updateConnection} />}
          {!turns.length && <div className="assistantWelcome"><div className="assistantIcon"><Sparkles /></div><h2>Подготовимся к защите?</h2>
            <p>Я изучу материалы этой работы, учту вопросы и заметки и помогу разобраться в сложных моментах.</p>
            <div className="quickSkills">{skills.map(s => <button key={s.id} disabled={busy || !historyReady} onClick={() => void send(s.prompt, s.id)}><s.icon /><span>{s.name}</span></button>)}</div>
          </div>}
          {turns.map((t, i) => <article key={i} className={'studyMessage ' + t.role}>
            <div className="studyMessageLabel">{t.role === 'user' ? 'Вы' : 'UniCloud'}</div><AnswerText content={t.content} />
            {t.result?.chart && <StudyChart chart={t.result.chart} />}
            {t.result?.assessment && <div className="assessment"><strong>{t.result.assessment.topic} · {t.result.assessment.score}%</strong><progress max="100" value={t.result.assessment.score} /><p>{t.result.assessment.feedback}</p></div>}
            {!!t.result?.sources.length && <div className="aiSources"><strong>Источники</strong>{t.result.sources.map(s => <a key={s.id} href={'/?material=' + encodeURIComponent(s.material_id) + (s.page ? '&page=' + s.page : '')} target="_blank" rel="noreferrer">[{s.id}] {s.title}{s.page ? ' · стр. ' + s.page : ''}</a>)}</div>}
          </article>)}
          {busy && <div className="studyMessage assistant aiThinking"><span className="aiPulse" /> Анализирую материалы и готовлю ответ…</div>}
          {error && <Alert>{error}</Alert>}
          <div ref={end} />
        </div>
        <form className="assistantInput" onSubmit={(e: FormEvent) => { e.preventDefault(); void send(draft) }}>
          <textarea aria-label="Сообщение наставнику" placeholder="Задайте вопрос или ответьте на вопрос защиты…" value={draft} maxLength={6000} disabled={busy} onChange={e => setDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft) } }} />
          <button className="primary" type="submit" disabled={busy || !historyReady || !draft.trim()} aria-label="Отправить"><Send /></button>
        </form>
        <small className="assistantFoot">Ответы ИИ могут содержать ошибки. Проверяйте источники и расчёты.</small>
      </section>
    </div>
  </Modal>
}
