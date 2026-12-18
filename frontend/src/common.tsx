import { useEffect, useRef, useState, useId, type ReactNode } from 'react'
import { BookOpen, ChevronDown, LoaderCircle, X } from 'lucide-react'
import { message } from './api'

export function useTask() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  async function run(task: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setError('')
    setBusy(true)
    try {
      await task()
    } catch (e) {
      setError(message(e))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return { error, setError, busy, run }
}
export function Loading({ label = 'Загружаем материалы…' }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <LoaderCircle className="spinner" />
      {label}
    </div>
  )
}
export function Alert({ children }: { children: ReactNode }) {
  return children ? (
    <div role="alert" className="error">
      {children}
    </div>
  ) : null
}
export function Modal({
  title,
  children,
  close,
  kind = '',
  busy = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  kind?: string
  busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    el.querySelector<HTMLElement>('[data-focus]')?.focus()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={kind}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) close()
      }}
    >
      <div className="dialogBody">
        <div className="dialogTitle">
          <h2 id={id}>{title}</h2>
          <button className="icon" aria-label="Закрыть" onClick={close} disabled={busy}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Brand() {
  return (
    <div className="brand">
      <img width="38" height="38" src="/mark.svg" alt="" />
      UniCloud
    </div>
  )
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <section className="empty">
      <BookOpen size={36} />
      <h2>{title}</h2>
      {children}
    </section>
  )
}
export function Picker({
  label,
  value,
  options,
  change,
  icon,
}: {
  label: string
  value: string
  options: Record<string, string>
  change: (value: string) => void
  icon?: ReactNode
}) {
  return (
    <label className={'picker ' + (value && icon ? 'active' : '')}>
      {icon}
      <span>{options[value] || label}</span>
      <ChevronDown size={15} />
      <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
        {Object.entries(options).map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}
export function nameOf(items: { id: string; name: string }[], id: string) {
  return items.find((s) => s.id === id)?.name || ''
}
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
