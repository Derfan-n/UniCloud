import { useId, useRef, useState, type DragEvent } from 'react'
import { ArrowDownToLine, Folder, FolderInput, MoreHorizontal, Sparkles } from 'lucide-react'
import type { Client, Folder as FolderData, Material, OrganizationAction, Proposal } from './api'
import { Alert, Modal, useTask } from './common'

const dragType = 'application/x-polka-materials'
export function isFolderDrag(event: DragEvent) {
  return event.dataTransfer.types.includes(dragType)
}
export function startFolderDrag(event: DragEvent, ids: string[]) {
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData(dragType, JSON.stringify(ids))
}
export function droppedMaterials(event: DragEvent): string[] {
  try {
    const ids: unknown = JSON.parse(event.dataTransfer.getData(dragType))
    return Array.isArray(ids) && ids.every((id) => typeof id === 'string') ? ids : []
  } catch {
    return []
  }
}

function quantity(value: number, labels: [string, string, string]) {
  const count = value % 10
  const teens = value % 100 >= 11 && value % 100 <= 14
  return value + ' ' + labels[teens ? 2 : count === 1 ? 0 : count >= 2 && count <= 4 ? 1 : 2]
}
export const materialCount = (n: number) => quantity(n, ['материал', 'материала', 'материалов'])
export const proposalCount = (n: number) => quantity(n, ['предложение', 'предложения', 'предложений'])

export function FolderTile({
  folder,
  subject,
  open,
  actions,
  drop,
}: {
  folder: FolderData
  subject?: string
  open: () => void
  actions?: () => void
  drop?: (ids: string[]) => void
}) {
  const [over, setOver] = useState(false)
  return (
    <article
      className={'folderTile' + (over ? ' folderOver' : '')}
      onDragOver={
        drop
          ? (event) => {
              if (!isFolderDrag(event)) return
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
              setOver(true)
            }
          : undefined
      }
      onDragLeave={
        drop
          ? (event) => {
              if (!(
                event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
              ))
                setOver(false)
            }
          : undefined
      }
      onDrop={
        drop
          ? (event) => {
              if (!isFolderDrag(event)) return
              event.preventDefault()
              setOver(false)
              drop(droppedMaterials(event))
            }
          : undefined
      }
    >
      <button className="folderOpen" aria-label={'Открыть папку «' + folder.name + '»'} onClick={open}>
        <Folder aria-hidden="true" />
        <span>
          <strong>{folder.name}</strong>
          <small>{[subject, materialCount(folder.material_count)].filter(Boolean).join(' · ')}</small>
        </span>
      </button>
      {actions && (
        <button className="icon" aria-label={'Действия папки «' + folder.name + '»'} onClick={actions}>
          <MoreHorizontal aria-hidden="true" />
        </button>
      )}
    </article>
  )
}

export function FolderName({
  folder,
  close,
  save,
}: {
  folder?: FolderData
  close: () => void
  save: (name: string) => Promise<void>
}) {
  const [name, setName] = useState(folder?.name ?? '')
  const { busy, run, error } = useTask()
  return (
    <Modal title={folder ? 'Переименовать папку' : 'Новая папка'} close={close} busy={busy}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!name.trim()) return
          void run(async () => {
            await save(name.trim())
            close()
          })
        }}
      >
        <label>
          Название папки
          <input
            required
            data-focus
            maxLength={200}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <Alert>{error}</Alert>
        <button className="primary" disabled={!name.trim() || busy}>
          {folder ? 'Сохранить название' : 'Создать папку'}
        </button>
      </form>
    </Modal>
  )
}

function makeRequestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join(
    '-',
  )
}

export async function moveMaterials(
  client: Client,
  items: Material[],
  folder: string,
  name: string,
  request: string,
) {
  return client.move({
    subject_id: items[0].subject_id,
    material_ids: items.map((item) => item.id),
    expected_folders: Object.fromEntries(items.map((item) => [item.id, item.folder_id ?? null])),
    ...(folder === 'new' ? { name } : { folder_id: folder || null }),
    request_id: request,
  })
}

export function MoveForm({
  client,
  folders,
  materials,
  close,
  done,
}: {
  client: Client
  folders: FolderData[]
  materials: Material[]
  close: () => void
  done: () => void
}) {
  const [folder, setFolder] = useState('')
  const [name, setName] = useState('')
  const { busy, run, error } = useTask()
  const request = useRef<{ key: string; uuid: string } | undefined>(undefined)
  const changed =
    folder === 'new' ? !!name.trim() : materials.some((m) => (m.folder_id ?? '') !== folder)
  return (
    <Modal title="Переместить материалы" close={close} busy={busy}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!changed) return
          const key = JSON.stringify([folder, folder === 'new' ? name.trim() : ''])
          if (request.current?.key !== key) request.current = { key, uuid: makeRequestId() }
          const { uuid } = request.current
          void run(async () => {
            await moveMaterials(client, materials, folder, name.trim(), uuid)
            done()
          })
        }}
      >
        <p>Выбрано: {materialCount(materials.length)}</p>
        <label>
          Куда переместить
          <select data-focus value={folder} onChange={(e) => setFolder(e.target.value)}>
            <option value="">В предмет, без папки</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
            <option value="new">＋ В новую папку</option>
          </select>
        </label>
        {folder === 'new' && (
          <label>
            Название папки
            <input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        <Alert>{error}</Alert>
        <button className="primary" disabled={!changed || busy}>
          <FolderInput />
          Переместить
        </button>
        <button className="outline" type="button" disabled={busy} onClick={close}>
          Отмена
        </button>
      </form>
    </Modal>
  )
}

export function MoveDrop({
  client,
  items,
  destination,
  close,
  done,
}: {
  client: Client
  items: Material[]
  destination: FolderData | null
  close: () => void
  done: () => void
}) {
  const { busy, run, error } = useTask()
  const [id] = useState(makeRequestId)
  return (
    <Modal title="Подтвердите перенос" close={close} busy={busy}>
      <div className="stack">
        <p>
          {materialCount(items.length)} ·{' '}
          {destination ? 'в папку «' + destination.name + '»' : 'в предмет, без папки'}
        </p>
        <Alert>{error}</Alert>
        <button
          className="primary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await moveMaterials(client, items, destination?.id ?? '', '', id)
              done()
            })
          }
        >
          <ArrowDownToLine />
          Переместить
        </button>
        <button className="outline" disabled={busy} onClick={close}>
          Отмена
        </button>
      </div>
    </Modal>
  )
}

function ProposalChoice({
  proposal,
  materials,
  submit,
}: {
  proposal: Proposal
  materials: Map<string, Material>
  submit: (action: OrganizationAction) => Promise<void>
}) {
  const [name, setName] = useState(proposal.name)
  const [chosen, choose] = useState(proposal.material_ids)
  const { busy, run, error } = useTask()
  const labelId = useId()
  const setAction = (action: OrganizationAction) => void run(() => submit(action))
  return (
    <section className="proposalChoice" aria-labelledby={labelId}>
      <h3 id={labelId}>{proposal.folder_id ? 'Добавить в «' + proposal.name + '»' : 'Создать папку'}</h3>
      <p>
        {proposal.reason} · {materialCount(proposal.material_ids.length)}
        {proposal.snoozed ? ' · Отложено' : ''}
      </p>
      {!proposal.folder_id && (
        <label>
          Название папки
          <input maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <fieldset className="proposalItems" disabled={busy}>
        <legend>Материалы для переноса</legend>
        {proposal.material_ids.map((id) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={chosen.includes(id)}
              onChange={(e) => {
                choose(e.target.checked ? [...chosen, id] : chosen.filter((value) => value !== id))
              }}
            />
            {materials.get(id)?.title ?? 'Материал больше недоступен'}
          </label>
        ))}
      </fieldset>
      <Alert>{error}</Alert>
      <div className="folderButtons">
        <button
          disabled={busy || !chosen.length || (!proposal.folder_id && !name.trim())}
          className="primary"
          onClick={() =>
            setAction({
              action: 'accept',
              material_ids: chosen,
              ...(!proposal.folder_id ? { name: name.trim() } : {}),
            })
          }
        >
          {proposal.folder_id ? 'Добавить в папку' : 'Создать и переместить'}
        </button>
        {!proposal.snoozed && (
          <button className="outline" disabled={busy} onClick={() => setAction({ action: 'snooze' })}>
            Не сейчас
          </button>
        )}
        <button className="link" disabled={busy} onClick={() => setAction({ action: 'dismiss' })}>
          Больше не предлагать
        </button>
      </div>
    </section>
  )
}

export function Proposals({
  proposals,
  materials,
  submit,
  close,
}: {
  proposals: Proposal[]
  materials: Material[]
  submit: (id: string, action: OrganizationAction) => Promise<void>
  close: () => void
}) {
  const byId = new Map(materials.map((m) => [m.id, m]))
  return (
    <Modal title="Предложения по организации" close={close}>
      <div className="stack">
        {proposals.length ? (
          proposals.map((proposal) => (
            <ProposalChoice
              key={proposal.id}
              proposal={proposal}
              materials={byId}
              submit={(action) => submit(proposal.id, action)}
            />
          ))
        ) : (
          <p>Нет новых предложений.</p>
        )}
      </div>
    </Modal>
  )
}

export function ProposalStrip({
  proposals,
  latestMaterial,
  submit,
  open,
}: {
  proposals: Proposal[]
  latestMaterial?: string
  submit: (id: string, action: OrganizationAction) => Promise<void>
  open: () => void
}) {
  const { error, busy, run } = useTask()
  if (!proposals.length) return null
  const candidate = latestMaterial
    ? proposals.find((p) => p.folder_id && !p.snoozed && p.material_ids.includes(latestMaterial))
    : undefined
  return (
    <section className="proposalStrip" aria-label="Умные подсказки">
      <div className="folderButtons">
        <Sparkles aria-hidden="true" />
        <span>Есть {proposalCount(proposals.length)} по организации</span>
        <button className="outline" onClick={open}>
          Посмотреть
        </button>
      </div>
      {candidate && (
        <div className="inlineProposal">
          <div>
            <strong>Возможно, этот материал относится к «{candidate.name}»</strong>
            <small>{candidate.reason}</small>
          </div>
          <div className="folderButtons">
            <button
              className="outline"
              disabled={busy}
              onClick={() =>
                void run(() =>
                  submit(candidate.id, { action: 'accept', material_ids: [latestMaterial!] }),
                )
              }
            >
              Добавить в {candidate.name}
            </button>
            <button
              className="link"
              disabled={busy}
              onClick={() => void run(() => submit(candidate.id, { action: 'dismiss' }))}
            >
              Пропустить
            </button>
          </div>
        </div>
      )}
      <Alert>{error}</Alert>
    </section>
  )
}
