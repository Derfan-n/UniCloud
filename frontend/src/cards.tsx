import type { DragEvent } from 'react'
import { Check, CloudAlert, Clock3, Ellipsis, FileText, Image, NotebookPen, Star } from 'lucide-react'
import { formats, type Material, type Hit } from './api'
import { Cover, color } from './art'
import { cap } from './common'

export type Entry = Pick<Material, 'id' | 'title' | 'file_type' | 'open_url'> &
  Partial<Pick<Material, 'author' | 'status'>> & {
    subject: string
    folder_name?: string | null
    tag: string
    page?: Hit['page']
    pages?: Hit['pages']
    snippet?: Hit['snippet']
  }
export function Status({ item }: { item: Entry }) {
  if (!item.status || item.status === 'ready') return null
  return item.status === 'pending' ? (
    <span className="pending">
      <Clock3 />
      Индексируется
    </span>
  ) : (
    <span className="failed">
      <CloudAlert />
      Ошибка индексации
    </span>
  )
}
export function Card({
  item,
  guest,
  favorite,
  selected,
  toggle,
  open,
  more,
  ownerSelection,
  withinSubject = false,
  dragStart,
  dragEnd,
}: {
  item: Entry
  guest: boolean
  favorite: boolean
  selected: boolean
  toggle: () => void
  open: () => void
  more: () => void
  ownerSelection?: () => void
  withinSubject?: boolean
  dragStart?: (event: DragEvent) => void
  dragEnd?: () => void
}) {
  const format = item.file_type
  const location = withinSubject ? item.folder_name || 'Без папки' : [item.subject, item.folder_name].filter(Boolean).join(' / ')
  const Icon = format === 'note' ? NotebookPen : format === 'jpg' || format === 'png' ? Image : FileText
  return (
    <article
      className={'card ' + (selected ? 'chosen' : '')}
      draggable={!!dragStart}
      onDragStart={dragStart}
      onDragEnd={dragEnd}
    >
      <div className="visual">
        <Cover name={item.subject} />
        <span className={'format ' + format}>
          <Icon />
          {formats[format]}
        </span>
      </div>
      <div className="desc">
        <div className="subject" title={location}>
          <i style={{ background: color(item.subject) }} />
          {location}
        </div>
        <h3>{item.title}</h3>
        {item.snippet && <p className="snippet">{item.snippet}</p>}
        <div className="meta">
          {item.page ? (
            <span className="jump">Открыть стр. {item.page}</span>
          ) : item.status && item.status !== 'ready' ? (
            <Status item={item} />
          ) : (
            item.tag && <span className="tag">{cap(item.tag)}</span>
          )}
          {item.author && <span className="author">{item.author}</span>}
        </div>
      </div>
      <button
        className="open"
        onClick={open}
        aria-label={'Открыть ' + item.title + (item.page ? ', стр. ' + item.page : '')}
      />
      <button
        type="button"
        className={'mark ' + (favorite && !guest ? 'starred' : '')}
        aria-label={(guest ? 'Выбрать ' : 'В избранное ') + item.title}
        aria-pressed={guest ? selected : favorite}
        onClick={toggle}
      >
        {guest ? selected ? <Check /> : null : <Star fill={favorite ? 'currentColor' : 'none'} />}
      </button>
      {ownerSelection && (
        <button
          className="folderSelect icon"
          type="button"
          aria-label={'Выбрать для перемещения ' + item.title}
          aria-pressed={selected}
          onClick={ownerSelection}
        >
          {selected ? <Check /> : null}
        </button>
      )}
      <button className="more icon" onClick={more} aria-label={'Действия · ' + item.title}>
        <Ellipsis />
      </button>
    </article>
  )
}
