import type { Worker as OcrWorker } from 'tesseract.js'

const OCR_TIMEOUT_MS = 60_000
const OCR_PAGE_LIMIT = 4
const OCR_MAX_SIDE = 1800

// The worker and core are npm-versioned. Only the OCR program and language
// models are downloaded; recognition runs on the browser's copy of the image.
function scanReader() {
  let worker: OcrWorker | undefined
  let opening: Promise<OcrWorker> | undefined
  let closed = false
  let deadline = 0
  async function recognize(image: HTMLCanvasElement) {
    if (closed) return ''
    if (!deadline) deadline = Date.now() + OCR_TIMEOUT_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      opening ??= (async () => {
        const [{ createWorker }, { default: workerPath }] = await Promise.all([
          import('tesseract.js'),
          import('tesseract.js/dist/worker.min.js?url'),
        ])
        if (closed) throw new Error('OCR finished')
        const result = await createWorker(['rus', 'eng'], 1, {
          workerPath,
          workerBlobURL: false,
          corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.1.2',
          errorHandler: () => {
            /* recognition falls back to metadata on failure */
          },
        })
        if (closed) void result.terminate()
        else worker = result
        return result
      })()
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('OCR timeout')), Math.max(0, deadline - Date.now()))
      })
      const running = (async () => {
        const active = await opening!
        if (closed) return ''
        return (await active.recognize(image)).data.text
      })()
      return await Promise.race([running, timeout])
    } catch {
      close()
      return ''
    } finally {
      clearTimeout(timer)
    }
  }
  function close() {
    closed = true
    if (worker) void worker.terminate()
    worker = undefined
  }
  return { recognize, close }
}

function canvasOf(width: number, height: number) {
  const scale = Math.min(1, OCR_MAX_SIDE / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil(width * scale))
  canvas.height = Math.max(1, Math.ceil(height * scale))
  return canvas
}

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim()

export async function pagesOf(file: File) {
  const pages: string[] = []
  const ocr = scanReader()
  try {
    if (/\.pdf$/i.test(file.name)) {
      const pdf = await import('pdfjs-dist')
      pdf.GlobalWorkerOptions.workerSrc = (
        await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
      ).default
      const task = pdf.getDocument({ data: await file.arrayBuffer() })
      try {
        const doc = await task.promise
        let left = 45000
        let scans = 0
        for (let i = 1; i <= Math.min(doc.numPages, 150) && left > 0; i++) {
          const page = await doc.getPage(i)
          let txt = normalize(
            (await page.getTextContent()).items.map((item) => ('str' in item ? item.str : '')).join(' '),
          )
          if ((txt.match(/\p{L}/gu)?.length ?? 0) < 70 && scans < OCR_PAGE_LIMIT) {
            scans++
            try {
              const upscaled = page.getViewport({ scale: 2 })
              const canvas = canvasOf(upscaled.width, upscaled.height)
              const viewport = page.getViewport({ scale: (2 * canvas.width) / upscaled.width })
              await page.render({ canvas, viewport }).promise
              const read = normalize(await ocr.recognize(canvas))
              if (read && !read.includes(txt) && !txt.includes(read)) txt = normalize(txt + ' ' + read)
              else if (read.includes(txt)) txt = read
            } catch {
              /* Preserve the available text if a scan cannot be rendered. */
            }
          }
          txt = txt.slice(0, left)
          pages.push(txt)
          left -= txt.length
          page.cleanup()
        }
      } finally {
        await task.destroy()
      }
    } else if (/\.(?:jpe?g|png)$/i.test(file.name)) {
      const bitmap = await createImageBitmap(file)
      try {
        const canvas = canvasOf(bitmap.width, bitmap.height)
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
          const txt = normalize(await ocr.recognize(canvas)).slice(0, 45000)
          if (txt) pages.push(txt)
        }
      } finally {
        bitmap.close()
      }
    } else if (/\.docx$/i.test(file.name)) {
      const { unzipSync, strFromU8 } = await import('fflate')
      const data = unzipSync(new Uint8Array(await file.arrayBuffer()), {
        filter: (entry) => entry.name === 'word/document.xml' && entry.originalSize < 5000000,
      })['word/document.xml']
      if (data) {
        const xml = new DOMParser().parseFromString(strFromU8(data), 'application/xml')
        pages.push(
          Array.from(xml.getElementsByTagNameNS('*', 't'), (el) => el.textContent)
            .join(' ')
            .replace(/\s+/g, ' ')
            .slice(0, 45000),
        )
      }
    }
  } catch {
    /* Поиск по метаданным доступен без текстового слоя. */
  } finally {
    ocr.close()
  }
  return JSON.stringify(pages)
}
