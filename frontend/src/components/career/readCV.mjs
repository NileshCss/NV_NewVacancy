export async function readCV(file) {
  if (file.size > 5 * 1024 * 1024) throw new Error('Choose a file under 5 MB.')
  const ext = file.name.split('.').pop().toLowerCase()
  let text
  if (ext === 'txt') text = await file.text()
  else if (ext === 'docx') {
    const mammoth = await import('mammoth')
    text = (await mammoth.extractRawText({arrayBuffer: await file.arrayBuffer()})).value
  } else if (ext === 'pdf') {
    const pdfjs = await import('pdfjs-dist')
    const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default
    const pdf = await pdfjs.getDocument({data:await file.arrayBuffer(), isEvalSupported:false}).promise
    try {
      const pages = []
      for (let i=1; i<=pdf.numPages; i++) {
        const page = await pdf.getPage(i)
        const content = await page.getTextContent()
        pages.push(content.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : ' ')).join(''))
      }
      text = pages.join('\n')
    } finally { await pdf.destroy() }
  } else throw new Error('Save legacy DOC files as DOCX, PDF or plain text first.')
  if (!text?.trim() || text.includes('\u0000')) throw new Error('No readable text. Use a text-based PDF, DOCX or TXT file.')
  return text.trim()
}
