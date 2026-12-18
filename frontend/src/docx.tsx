import { useEffect, useState, type ReactNode } from 'react'
import { strFromU8, unzipSync } from 'fflate'
import { Alert, Loading } from './common'
import './docx.css'

// Map a small set of Word elements to React. Never mount document HTML,
// follow external relationships, or load fonts, templates or remote images.
function xml(bytes: Uint8Array) {
  const text = strFromU8(bytes)
  if (text.includes('<!DOCTYPE')) throw Error()
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagNameNS('*', 'parsererror').length) throw Error()
  return doc
}
const children = (node: Element, name: string) =>
  Array.from(node.children).filter((el) => el.localName === name)
const property = (el: Element | undefined, name: string) =>
  el && Array.from(el.attributes).find((a) => a.localName === name)?.value
const child = (el: Element | undefined, name: string) =>
  el && Array.from(el.children).find((c) => c.localName === name)
const val = (el: Element | undefined, name: string) => property(child(el, name), 'val')

function preview(data: ArrayBuffer, urls: string[]) {
  let mediaBudget = 16 * 1024 * 1024
  const files = unzipSync(new Uint8Array(data), {
    filter: ({ name, originalSize }) => {
      if (name === 'word/document.xml') return originalSize <= 5 * 1024 * 1024
      if (name === 'word/_rels/document.xml.rels') return originalSize <= 512 * 1024
      if (!/^word\/media\/[\w.-]+\.(?:png|jpe?g|gif|webp)$/i.test(name) || originalSize > mediaBudget)
        return false
      mediaBudget -= originalSize
      return true
    },
  })
  const body = child(xml(files['word/document.xml']).documentElement, 'body')
  if (!body || body.getElementsByTagName('*').length > 100000) throw Error()
  const images = new Map<string, string>()
  const rels = files['word/_rels/document.xml.rels']
  if (rels) {
    for (const rel of children(xml(rels).documentElement, 'Relationship')) {
      const target = rel.getAttribute('Target') || ''
      const id = rel.getAttribute('Id')
      if (!id || rel.getAttribute('TargetMode') === 'External' || !target.startsWith('media/')) continue
      const bytes = files['word/' + target]
      if (!bytes) continue
      const type = target.split('.').pop()!.toLowerCase().replace(/^jpg$/, 'jpeg')
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'image/' + type }))
      urls.push(url)
      images.set(id, url)
    }
  }

  let hasContent = false
  function inline(el: Element, key: number): ReactNode {
    switch (el.localName) {
      case 't':
        if (el.textContent?.trim()) hasContent = true
        return el.textContent
      case 'br':
      case 'cr':
        return <br key={key} />
      case 'tab':
        return '\t'
      case 'drawing': {
        const blip = el.getElementsByTagNameNS('*', 'blip')[0]
        const src = images.get(property(blip, 'embed') || '')
        if (!src) return <span key={key}>[Изображение]</span>
        hasContent = true
        return <img key={key} src={src} loading="lazy" alt="Рисунок документа" />
      }
      case 'r': {
        const props = child(el, 'rPr')
        const on = (name: string) =>
          !!child(props, name) && !['false', '0', 'off', 'none'].includes(val(props, name) || '')
        return (
          <span
            key={key}
            style={{
              fontWeight: on('b') ? 700 : undefined,
              fontStyle: on('i') ? 'italic' : undefined,
              textDecoration: on('u') ? 'underline' : undefined,
            }}
          >
            {Array.from(el.children, inline)}
          </span>
        )
      }
      case 'hyperlink':
      case 'ins':
      case 'sdt':
      case 'sdtContent':
      case 'fldSimple':
        return <span key={key}>{Array.from(el.children, inline)}</span>
      default:
        return null
    }
  }
  function blocks(parent: Element, depth = 0): ReactNode {
    if (depth > 10) throw Error()
    return Array.from(parent.children, (el, key) => {
      if (el.localName === 'tbl') {
        return (
          <div key={key} className="docxTable">
            <table>
              <tbody>
                {children(el, 'tr').map((row, i) => (
                  <tr key={i}>
                    {children(row, 'tc').map((cell, j) => (
                      <td key={j}>{blocks(cell, depth + 1)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      }
      if (el.localName === 'sdt' || el.localName === 'sdtContent') return blocks(el, depth + 1)
      if (el.localName !== 'p') return null
      const props = child(el, 'pPr')
      const style = val(props, 'pStyle') || ''
      const Tag = /^(title|heading1|заголовок1)$/i.test(style)
        ? 'h2'
        : /^(heading|заголовок)/i.test(style)
          ? 'h3'
          : 'p'
      const align = val(props, 'jc')
      return (
        <Tag
          key={key}
          style={{ textAlign: align === 'center' || align === 'right' ? align : undefined }}
        >
          {child(props, 'numPr') && '• '}
          {Array.from(el.children, inline)}
        </Tag>
      )
    })
  }
  const content = blocks(body)
  if (!hasContent) throw Error()
  return content
}

export default function Docx({ url }: { url: string }) {
  const [content, setContent] = useState<ReactNode>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const urls: string[] = []
    async function open() {
      const response = await fetch(url, {
        signal: controller.signal,
        mode: 'same-origin',
        cache: 'no-store',
      })
      if (!response.ok) throw Error()
      const data = await response.arrayBuffer()
      if (!controller.signal.aborted) setContent(preview(data, urls))
    }
    open().catch(() => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => {
      controller.abort()
      urls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [url])
  if (failed)
    return <Alert>Не удалось показать документ. Скачайте оригинал, чтобы открыть его в Word.</Alert>
  if (!content) return <Loading label="Открываем Word…" />
  return (
    <section className="pane docxPane" tabIndex={0} aria-label="Предпросмотр Word">
      <article className="docxPage">{content}</article>
    </section>
  )
}
