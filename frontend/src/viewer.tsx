import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, Minus, Plus } from 'lucide-react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { type Client, type Material, message } from './api'
import { Alert, Loading, Modal } from './common'

const Docx = lazy(() => import('./docx'))

function Pdf({ url, start, pages }: { url: string; start: number; pages?: number[] }) {
  const [doc, setDoc] = useState<PDFDocumentProxy>()
  const [page, setPage] = useState(start)
  const [zoom, setZoom] = useState(1)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const canvas = useRef<HTMLCanvasElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let disposed = false
    let dispose: (() => void) | undefined
    async function load() {
      const [pdf, worker] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ])
      if (disposed) return
      pdf.GlobalWorkerOptions.workerSrc = worker.default
      const task = pdf.getDocument({ url })
      dispose = () => void task.destroy()
      const document = await task.promise
      if (!disposed) {
        setDoc(document)
        setPage(Math.min(start, document.numPages))
      }
    }
    void load().catch(() => {
      if (!disposed) setError('Не удалось открыть PDF. Попробуйте скачать оригинал.')
    })
    return () => {
      disposed = true
      dispose?.()
    }
  }, [url, start])
  useEffect(() => {
    if (!doc) return
    let disposed = false
    let cancel: (() => void) | undefined
    async function render(pdf: PDFDocumentProxy) {
      setLoading(true)
      setError('')
      const sheet = await pdf.getPage(page)
      if (disposed) return
      const el = canvas.current!
      const initial = sheet.getViewport({ scale: 1 })
      const width = (pane.current!.clientWidth - 24) * zoom
      const scale = Math.min(
        (width / initial.width) * Math.min(2, window.devicePixelRatio),
        Math.sqrt(15000000 / (initial.width * initial.height)),
      )
      const viewport = sheet.getViewport({ scale })
      el.width = viewport.width
      el.height = viewport.height
      el.style.width = width + 'px'
      const task = sheet.render({ canvas: el, viewport })
      cancel = () => task.cancel()
      await task.promise
      if (!disposed) {
        setLoading(false)
        pane.current?.scrollTo(0, 0)
      }
    }
    void render(doc).catch(() => {
      if (!disposed) setError('Не удалось показать страницу.')
    })
    return () => {
      disposed = true
      cancel?.()
    }
  }, [doc, page, zoom])
  return (
    <>
      {doc && pages && pages.filter((n) => n <= doc.numPages).length > 1 && (
        <div className="pdfControls" aria-label="Подходящие страницы">
          <span>Подходящие страницы:</span>
          {pages
            .filter((n) => n <= doc.numPages)
            .map((n) => (
              <button key={n} aria-pressed={page === n} onClick={() => setPage(n)}>
                Стр. {n}
              </button>
            ))}
        </div>
      )}
      <div className="pdfControls">
        <button
          className="icon"
          aria-label="Предыдущая страница"
          disabled={!doc || page <= 1}
          onClick={() => setPage(page - 1)}
        >
          <ChevronLeft />
        </button>
        <span aria-live="polite">
          Стр. {page} из {doc?.numPages || '…'}
        </span>
        <button
          className="icon"
          aria-label="Следующая страница"
          disabled={!doc || page >= doc.numPages}
          onClick={() => setPage(page + 1)}
        >
          <ChevronRight />
        </button>
        <button
          className="icon"
          aria-label="Уменьшить"
          disabled={zoom <= 0.5}
          onClick={() => setZoom(zoom - 0.25)}
        >
          <Minus />
        </button>
        <button
          className="icon"
          aria-label="Увеличить"
          disabled={zoom >= 3}
          onClick={() => setZoom(zoom + 0.25)}
        >
          <Plus />
        </button>
      </div>
      <div className="pane" ref={pane}>
        {loading && !error && <Loading label="Открываем PDF…" />}
        <Alert>{error}</Alert>
        <canvas aria-label={'Страница ' + page} ref={canvas} hidden={loading || !!error} />
      </div>
    </>
  )
}
type Props = {
  client: Client
  id: string
  page?: number | null
  pages?: number[]
  title: string
  close: () => void
}
export function Viewer({ client, id, page, pages, title, close }: Props) {
  const [item, setItem] = useState<Material>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    client
      .material(id, controller.signal)
      .then(setItem)
      .catch((e) => {
        if (!controller.signal.aborted) setError(message(e))
      })
    return () => controller.abort()
  }, [id, client])
  return (
    <Modal title={item?.title || title} kind="viewer" close={close}>
      <Alert>{error}</Alert>
      {!item && !error && <Loading label="Открываем материал…" />}
      {item && (
        <>
          {item.author && <p>{item.author}</p>}
          {item.file_type === 'note' ? (
            <article>{item.note_text}</article>
          ) : (
            <>
              {item.file_type === 'pdf' ? (
                <Pdf url={client.scoped(item.open_url)} start={page || 1} pages={pages} />
              ) : item.file_type === 'docx' ? (
                <Suspense fallback={<Loading label="Открываем Word…" />}>
                  <Docx key={client.scoped(item.open_url)} url={client.scoped(item.open_url)} />
                </Suspense>
              ) : (
                <img
                  className="photo"
                  alt={item.title}
                  src={client.scoped(item.open_url)}
                  onError={() => setError('Не удалось загрузить фото.')}
                />
              )}
              <a className="download" href={client.scoped(item.open_url)} download>
                <Download />
                Скачать {item.file_type.toUpperCase()}
              </a>
            </>
          )}
        </>
      )}
    </Modal>
  )
}
