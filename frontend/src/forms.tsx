import { useRef, useState, type FormEvent } from 'react'
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  FileUp,
  Link2,
  Link2Off,
  Plus,
  Text,
  UploadCloud,
} from 'lucide-react'
import {
  api,
  type Account,
  type Client,
  type ImportResult,
  type Material,
  type MaterialChanges,
  type Named,
} from './api'
import { Alert, Brand, cap, Loading, Modal, useTask } from './common'
import { Cat } from './art'

type Dismiss = { close: () => void }
type AuthProps = { done: (a: Account) => void; close?: () => void; saving?: boolean }
export function Auth({ done, close, saving }: AuthProps) {
  const [signup, setSignup] = useState(false)
  const [visible, setVisible] = useState(false)
  const { busy, run, error, setError } = useTask()
  const heading = signup ? 'Создать аккаунт' : 'Войти в Полку'
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    void run(async () =>
      done(await api.auth(signup, String(data.get('email')).trim(), String(data.get('password')))),
    )
  }
  const form = (
    <form onSubmit={submit}>
      {saving && (
        <p>Ваш выбор сохранится в личной базе сразу после входа или регистрации.</p>
      )}
      <label>
        Электронная почта
        <input
          data-focus
          required
          type="email"
          name="email"
          autoComplete="email"
          maxLength={254}
          placeholder="name@example.com"
        />
      </label>
      <label>
        Пароль
        <div className="password">
          <input
            required
            type={visible ? 'text' : 'password'}
            name="password"
            autoComplete={signup ? 'new-password' : 'current-password'}
            minLength={signup ? 8 : 1}
            maxLength={256}
            placeholder={signup ? 'Минимум 8 символов' : 'Введите пароль'}
          />
          <button
            className="icon"
            type="button"
            aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeOff /> : <Eye />}
          </button>
        </div>
      </label>
      <Alert>{error}</Alert>
      <button disabled={busy} className="primary">
        {busy ? 'Проверяем…' : signup ? 'Зарегистрироваться' : 'Войти'}
      </button>
      <button
        type="button"
        className="link"
        disabled={busy}
        onClick={() => {
          setSignup(!signup)
          setError('')
        }}
      >
        {signup ? 'Уже есть аккаунт? Войти' : 'Создать аккаунт'}
      </button>
    </form>
  )
  return close ? (
    <Modal busy={busy} title={heading} close={close}>
      {form}
    </Modal>
  ) : (
    <main className="auth">
      <section>
        <div className="poster">
          <Brand />
          <Cat />
          <h2>
            Всё для учёбы
            <br />
            на одной полке
          </h2>
        </div>
        <div className="login">
          <Brand />
          <h1>{heading}</h1>
          {form}
        </div>
      </section>
    </main>
  )
}

export function NameForm({
  title,
  tag = false,
  save,
  close,
}: { title: string; tag?: boolean; save: (name: string) => Promise<void> } & Dismiss) {
  const { busy, error, run } = useTask()
  const [name, setName] = useState('')
  return (
    <Modal title={title} close={close} busy={busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void run(async () => {
            await save(name.trim())
            close()
          })
        }}
      >
        <label>
          Название
          <input
            data-focus
            required
            maxLength={tag ? 50 : 200}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onFocus={(e) => e.target.select()}
            placeholder={tag ? 'Например, Билеты' : 'Например, высшая математика'}
          />
        </label>
        <Alert>{error}</Alert>
        <button disabled={!name.trim() || busy} className="primary">
          {tag ? 'Создать тег' : 'Создать предмет'}
        </button>
      </form>
    </Modal>
  )
}

function SubjectField({ subjects, initial }: { subjects: Named[]; initial?: string }) {
  const [id, setId] = useState(initial || (subjects.length === 1 ? subjects[0].id : ''))
  return (
    <>
      {subjects.length > 0 && (
        <label>
          Предмет
          <select required name="subject_id" value={id} onChange={(e) => setId(e.target.value)}>
            <option disabled value="">
              Выберите предмет
            </option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            <option value="new">＋ Новый предмет</option>
          </select>
        </label>
      )}
      {(!subjects.length || id === 'new') && (
        <label>
          Новый предмет
          <input
            required
            name="subject"
            pattern=".*\S.*"
            maxLength={200}
            placeholder="Название предмета"
          />
        </label>
      )}
    </>
  )
}
// Preserve a created subject across a retry if the subsequent upload fails.
function useSubject(client: Client, created?: (s: Named) => void) {
  const known = useRef(new Map<string, string>())
  return async (data: FormData) => {
    const name = String(data.get('subject') || '').trim()
    if (!name) return String(data.get('subject_id'))
    const cached = known.current.get(name)
    if (cached) return cached
    const item = await client.createSubject(name)
    known.current.set(name, item.id)
    created?.(item)
    return item.id
  }
}

const limit = Number(import.meta.env.VITE_MAX_UPLOAD_BYTES) || 52428800
export function MaterialForm({
  material,
  client,
  subjects,
  tags,
  initialTag,
  onTag,
  initial,
  done,
  close,
  onSubject,
}: {
  material?: Material
  client: Client
  subjects: Named[]
  tags: Named[]
  initialTag: string
  onTag: (tag: Named) => void
  initial: string
  done: (item: Material) => void
  onSubject: (s: Named) => void
} & Dismiss) {
  const [note, setNote] = useState(false)
  const [content, setContent] = useState('')
  const [file, setFile] = useState<File>()
  const [title, setTitle] = useState(material?.title ?? '')
  const [drag, setDrag] = useState(false)
  const { busy, error, run, setError } = useTask()
  const resolve = useSubject(client, onSubject)
  const [choices] = useState(subjects)
  const [tagId, setTagId] = useState(material ? material.tag_id ?? '' : initialTag)
  const [newTag, setNewTag] = useState('')
  function attach(f?: File) {
    if (!f) return
    setError('')
    setFile(undefined)
    if (!/\.(pdf|jpe?g|png|docx)$/i.test(f.name)) return setError('Выберите PDF, JPG, PNG или DOCX.')
    if (!f.size || f.size > limit)
      return setError(!f.size ? 'Файл пуст. Выберите другой.' : 'Файл слишком большой.')
    setFile(f)
    if (!title.trim()) setTitle(f.name.replace(/\.[^.]+$/, '').slice(0, 200))
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    if (!title.trim()) return setError('Укажите название материала.')
    if (!material && note && !content.trim()) return setError('Введите текст заметки.')
    if (!material && !note && !file) return setError('Сначала выберите файл.')
    const author = String(data.get('author') ?? '').trim()
    void run(async () => {
      const subject = await resolve(data)
      let tag = tagId || null
      if (tagId === 'new') {
        const created = await client.createTag(newTag.trim())
        onTag(created)
        setTagId(created.id)
        tag = created.id
      }
      if (material) {
        const changes: MaterialChanges = {}
        if (title.trim() !== material.title) changes.title = title.trim()
        if (subject !== material.subject_id) changes.subject_id = subject
        if (tag !== material.tag_id) changes.tag_id = tag
        if ((author || null) !== material.author) changes.author = author || null
        if (!Object.keys(changes).length) return close()
        done(await client.update(material.id, changes))
        return
      }
      const payload = new FormData()
      payload.set('title', title.trim())
      payload.set('subject_id', subject)
      if (tag) payload.set('tag_id', tag)
      if (author) payload.set('author', author)
      if (note) payload.set('note_text', content)
      else payload.set('file', file!)
      done(await client.add(payload))
    })
  }
  return (
    <Modal busy={busy} close={close} title={material ? 'Изменить материал' : 'Добавить материал'}>
      <form onSubmit={submit}>
        {!material && (
          <>
            <div className="tabs">
              {['Файл', 'Заметка'].map((name, i) => (
                <button
                  type="button"
                  key={name}
                  aria-pressed={note === !!i}
                  onClick={() => {
                    setNote(!!i)
                    setError('')
                  }}
                >
                  {i ? <Text /> : <FileUp />}
                  {name}
                </button>
              ))}
            </div>
            {note ? (
              <label>
                Текст заметки
                <textarea
                  value={content}
                  maxLength={1000000}
                  placeholder="Запишите главное…"
                  onChange={(e) => setContent(e.target.value)}
                />
              </label>
            ) : (
              <label
                className={'drop ' + (drag ? 'over' : '')}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDrag(true)
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDrag(false)
                  if (e.dataTransfer.files.length > 1) {
                    setFile(undefined)
                    setError('Добавляйте по одному файлу.')
                  } else attach(e.dataTransfer.files[0])
                }}
              >
                <UploadCloud size={29} />
                <b>{file?.name || 'Выберите или перетащите файл'}</b>
                <small>
                  {file
                    ? 'Заменить файл'
                    : 'PDF, JPG, PNG, DOCX · до ' + (limit / 1048576).toFixed(1).replace('.0', '') + ' МБ'}
                </small>
                <input
                  aria-label="Выберите файл"
                  type="file"
                  accept=".jpg,.jpeg,.pdf,.png,.docx"
                  onChange={(e) => {
                    attach(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
              </label>
            )}
          </>
        )}
        <label>
          Название
          <input
            required
            maxLength={200}
            data-focus={material ? true : undefined}
            placeholder="Название материала"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <SubjectField subjects={choices} initial={material?.subject_id ?? initial} />
        <label>
          Тег
          <select value={tagId} onChange={(e) => setTagId(e.target.value)} name="tag_id">
            <option value="">Без тега</option>
            {tags.map((t) => (
              <option value={t.id} key={t.id}>
                {cap(t.name)}
              </option>
            ))}
            <option value="new">＋ Новый тег</option>
          </select>
        </label>
        {tagId === 'new' && (
          <label>
            Название тега
            <input
              required
              autoFocus
              maxLength={50}
              pattern=".*\S.*"
              placeholder="Например, Билеты"
              value={newTag}
              onChange={(e) => setNewTag(e.target.value)}
            />
          </label>
        )}
        <label>
          Автор или преподаватель <span>· необязательно</span>
          <input
            name="author"
            maxLength={200}
            defaultValue={material?.author ?? ''}
            placeholder="Имя и фамилия"
          />
        </label>
        <Alert>{error}</Alert>
        <button className="primary" disabled={busy}>
          {material ? <Check /> : <Plus />}
          {material ? (busy ? 'Сохраняем…' : 'Сохранить') : busy ? 'Добавляем…' : 'Добавить'}
        </button>
      </form>
    </Modal>
  )
}

export function Share({ client, close }: { client: Client } & Dismiss) {
  const [url, setUrl] = useState('')
  const [copied, setCopied] = useState(false)
  const [revoked, setRevoked] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const { busy, run, error, setError } = useTask()
  return (
    <Modal title="Поделиться базой" close={close} busy={busy}>
      <div className="stack">
        <p>
          По ссылке можно читать, искать и сохранять к себе все материалы, включая те, что вы добавите
          позже.
        </p>
        {url ? (
          <>
            <input
              ref={input}
              value={url}
              readOnly
              aria-label="Ссылка на базу"
              onFocus={(e) => e.target.select()}
            />
            <button
              className="primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(url)
                  setCopied(true)
                } catch {
                  input.current?.select()
                  setError('Скопируйте выделенную ссылку вручную.')
                }
              }}
            >
              {copied ? <Check /> : <Copy />}
              {copied ? 'Скопировано' : 'Копировать ссылку'}
            </button>
          </>
        ) : (
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                setUrl((await client.share()).url)
                setRevoked(false)
                setCopied(false)
              })
            }
          >
            <Link2 />
            {revoked ? 'Создать новую ссылку' : 'Получить ссылку'}
          </button>
        )}
        {revoked ? (
          <p role="status">Ссылка отозвана. Сохранённые копии останутся у получателей.</p>
        ) : (
          <button
            className="link danger"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await client.revoke()
                setUrl('')
                setRevoked(true)
              })
            }
          >
            <Link2Off />
            Отозвать ссылку
          </button>
        )}
        <Alert>{error}</Alert>
      </div>
    </Modal>
  )
}

export type CopyItem = Pick<Material, 'id' | 'title'>

export function ImportStatus({
  items,
  results,
  error,
  busy,
  retry,
  close,
}: {
  items: CopyItem[]
  results?: ImportResult[]
  error: string
  busy: boolean
  retry: () => void
} & Dismiss) {
  const hasNewCopies = results?.some((item) => item.status === 'imported')
  return (
    <Modal title={results ? 'Результат сохранения' : 'Сохранить к себе'} busy={busy} close={close}>
      {results ? (
        <div className="stack">
          {hasNewCopies && (
            <a className="outline copiesLink" href="/?view=imported">
              Открыть «Недавно скопированные»
            </a>
          )}
          <div className="copyResults">
            {results.map((r) => (
              <div className="result" key={r.source_material_id}>
                <strong>{items.find((c) => c.id === r.source_material_id)?.title}</strong>
                <span>
                  <Check />
                  {r.status === 'imported' ? 'Сохранено' : 'Уже в вашей базе'}
                </span>
                <a href={'/?material=' + encodeURIComponent(r.material_id)}>Открыть в моей базе</a>
              </div>
            ))}
          </div>
          <button className="primary" onClick={close}>
            Готово
          </button>
        </div>
      ) : error ? (
        <div className="stack">
          <Alert>{error}</Alert>
          <button className="primary" onClick={retry}>
            Повторить
          </button>
        </div>
      ) : (
        <Loading label="Сохраняем материалы…" />
      )}
    </Modal>
  )
}
