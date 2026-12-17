import {
  Check,
  CloudAlert,
  Clock3,
  Download,
  Ellipsis,
  FileText,
  Image,
  NotebookPen,
  Star,
} from 'lucide-react'
import { formats, type Material, type Hit } from './api'
import { Cover, color } from './art'
import { cap } from './common'

export type Entry = Pick<Material, 'id' | 'title' | 'file_type' | 'open_url'> &
  Partial<Pick<Material, 'author' | 'status'>> & {
    subject: string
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
}: {
  item: Entry
  guest: boolean
  favorite: boolean
  selected: boolean
  toggle: () => void
  open: () => void
  more: () => void
}) {
  const format = item.file_type
  const Icon = format === 'note' ? NotebookPen : format === 'jpg' || format === 'png' ? Image : FileText
  return (
    <article className={'card ' + (selected ? 'chosen' : '')}>
      <div className="visual">
        <Cover name={item.subject} />
        <span className={'format ' + format}>
          <Icon />
          {formats[format]}
        </span>
      </div>
      <div className="desc">
        <div className="subject">
          <i style={{ background: color(item.subject) }} />
          {item.subject}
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
          {format === 'docx' && <Download size={15} />}
        </div>
      </div>
      {format === 'docx' ? (
        <a
          className="open"
          href={item.open_url}
          onClick={open}
          download
          aria-label={'Скачать ' + item.title}
        />
      ) : (
        <button
          className="open"
          onClick={open}
          aria-label={'Открыть ' + item.title + (item.page ? ', стр. ' + item.page : '')}
        />
      )}
      <button
        type="button"
        className={'mark ' + (favorite && !guest ? 'starred' : '')}
        aria-label={(guest ? 'Выбрать ' : 'В избранное ') + item.title}
        aria-pressed={guest ? selected : favorite}
        onClick={toggle}
      >
        {guest ? selected ? <Check /> : null : <Star fill={favorite ? 'currentColor' : 'none'} />}
      </button>
      <button className="more icon" onClick={more} aria-label={'Действия · ' + item.title}>
        <Ellipsis />
      </button>
    </article>
  )
}
