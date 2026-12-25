// Parse only already downloaded bytes. Keep document parsing off the bot event loop.
import { parentPort, workerData } from 'node:worker_threads'
import { getDocumentProxy, extractText } from 'unpdf'
const pdf = await getDocumentProxy(workerData, { isEvalSupported: false, verbosity: 0 })
try {
  const pages = Array.from({ length: Math.min(pdf.numPages, 80) }, (_, i) => i + 1)
  const { text } = await extractText(pdf, { pages })
  const { info } = await pdf.getMetadata()
  parentPort.postMessage({
    text,
    title: info.Title,
    author: info.Author,
    partial: pdf.numPages > pages.length,
  })
} finally {
  await pdf.loadingTask.destroy()
}
