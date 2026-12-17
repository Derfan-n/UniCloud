export async function pagesOf(file: File) {
  const pages: string[] = []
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
        for (let i = 1; i <= Math.min(doc.numPages, 150) && left > 0; i++) {
          const page = await doc.getPage(i)
          const txt = (await page.getTextContent()).items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
            .slice(0, left)
          pages.push(txt)
          left -= txt.length
          page.cleanup()
        }
      } finally {
        await task.destroy()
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
  }
  return JSON.stringify(pages)
}
