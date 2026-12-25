import { Worker } from 'node:worker_threads'
import { JSDOM } from 'jsdom'

function plain(title, text, extra = {}) {
  if (typeof text !== 'string' || !text.trim()) return null
  const parts = text
    .trim()
    .split(/\n+/)
    .filter((s) => s.trim())
    .map((text) => ({ text }))
  return { title, parts, ...extra }
}
export function postUrl(url: URL) {
  if (!/^(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com$/.test(url.hostname)) return
  const m = url.pathname.match(
    /^\/(\w+|i\/web)\/status(?:es)?\/(\d{1,22})(?:\/(?:photo|video)\/\d+)?\/?$/,
  )
  if (m) return 'https://twitter.com/' + m[1] + '/status/' + m[2]
}
export function postData(data) {
  const doc = JSDOM.fragment(data.html || '')
  const p = doc.querySelector('blockquote.twitter-tweet > p')
  if (!p) return null
  p.querySelectorAll('br').forEach((n) => n.replaceWith('\n'))
  const text = p.textContent.trim()
  const author = String(data.author_name || 'X')
  const date = doc.querySelector('blockquote > a:last-child')?.textContent
  return plain(author + ' · ' + Array.from(text.split('\n')[0]).slice(0, 64).join(''), text, {
    author,
    date,
    kind: 'post',
  })
}

export async function special(url: URL, get) {
  const post = postUrl(url)
  if (post) {
    for (const host of ['publish.x.com', 'publish.twitter.com']) {
      try {
        const endpoint = new URL('https://' + host + '/oembed')
        endpoint.searchParams.set('url', post)
        endpoint.searchParams.set('omit_script', 'true')
        const result = postData(JSON.parse((await get(endpoint, 'json')).bytes.toString()))
        if (result) return result
      } catch {}
    }
  }
  const repo = url.pathname.match(/^\/([\w.-]+)\/([\w.-]+)\/?$/)
  if (url.hostname === 'github.com' && repo) {
    const api = new URL('https://api.github.com/repos/' + repo[1] + '/' + repo[2] + '/readme')
    const text = (await get(api, 'readme')).bytes.toString()
    return plain(repo[1] + '/' + repo[2] + ' · README', text, { kind: 'readme' })
  }
  const id = url.pathname.match(/^\/video\/(BV[\w]{10}|av\d+)\/?$/)?.[1]
  if (id && /^(?:www\.|m\.)?bilibili\.com$/.test(url.hostname)) {
    const api = new URL('https://api.bilibili.com/x/web-interface/view')
    api.searchParams.set(id.startsWith('av') ? 'aid' : 'bvid', id.replace(/^av/, ''))
    const response = JSON.parse((await get(api, 'json')).bytes.toString())
    const d = response.data
    if (response.code === 0 && d?.title)
      return plain(d.title, d.desc || d.title, { author: d.owner?.name, kind: 'preview' })
  }
  const v =
    url.hostname === 'youtu.be'
      ? url.pathname.slice(1)
      : /^(?:www\.|m\.)?youtube\.com$/.test(url.hostname)
        ? url.searchParams.get('v') || url.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/)?.[1]
        : null
  if (v && /^[\w-]{11}$/.test(v)) {
    const api = new URL('https://www.youtube.com/oembed?format=json')
    api.searchParams.set('url', 'https://www.youtube.com/watch?v=' + v)
    const d = JSON.parse((await get(api, 'json')).bytes.toString())
    if (d.title)
      return plain(d.title, '视频 · ' + d.title, { author: d.author_name, kind: 'preview' })
  }
}

export function structured(doc) {
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const obj = JSON.parse(script.textContent)
      for (const item of [obj]
        .flat()
        .flatMap((x) => [x, ...(Array.isArray(x?.['@graph']) ? x['@graph'] : [])])) {
        const text = item?.articleBody
        if (typeof text !== 'string' || !text.trim()) continue
        const author = [item.author].flat()[0]
        return plain(
          [item.headline, item.name, doc.title].find((v) => typeof v === 'string' && v.trim()),
          text,
          {
            author:
              typeof author === 'string'
                ? author
                : typeof author?.name === 'string'
                  ? author.name
                  : undefined,
            date: typeof item.datePublished === 'string' ? item.datePublished : undefined,
          },
        )
      }
    } catch {}
  }
}

export async function pdfArticle(bytes: Buffer, url: URL) {
  const worker = new Worker(new URL('./pdf.mjs', import.meta.url), {
    workerData: new Uint8Array(bytes),
    execArgv: [],
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: 160 },
  })
  const timer = setTimeout(() => worker.terminate(), 15000)
  try {
    const result: any = await new Promise((resolve, reject) => {
      worker.once('message', resolve)
      worker.once('error', reject)
      worker.once('exit', () => reject(Error('pdf')))
    })
    const title =
      (typeof result.title === 'string' && result.title.trim()) ||
      url.pathname.split('/').pop() ||
      'PDF'
    return plain(title, result.text.join('\n'), {
      author: typeof result.author === 'string' ? result.author : '',
      kind: result.partial ? 'partial' : 'pdf',
    })
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}
