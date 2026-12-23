import http from 'node:http'
import https from 'node:https'
import { lookup } from 'node:dns/promises'
import ip from 'ipaddr.js'
import { JSDOM } from 'jsdom'
import { Readability } from '@mozilla/readability'

export function parse(input: string) {
  const tags: string[] = []
  const body = input.replace(/(^|\s)#([^\s#，。！？、,;；]+)/gu, (_, space, name) => {
    tags.push(name)
    return space
  })
  const links = body.match(/https?:\/\/[^\s<>，。！？；、【】「」“”]+/gi) ?? []
  if (links.length > 1) return null
  const url = links[0]?.replace(/[）】」]+$/u, '')
  let note = body.trim()
  if (url) {
    try {
      const u = new URL(url)
      if (!u.hostname || u.username || u.password) return null
    } catch {
      return null
    }
    const pos = body.indexOf(links[0])
    const left = body.slice(0, pos).replace(/[，。；、（「【“]+$/u, '')
    const right = body.slice(pos + links[0].length).replace(/^[，。！？；、」】”]+/u, '')
    note = [left.trim(), right.trim()].filter(Boolean).join(' ')
  }
  if (!note && !url) return null
  return { tags: [...new Set(tags)], url, note }
}

export function publicIP(s: string) {
  return ip.process(s).range() === 'unicast'
}
async function download(url: URL, signal: AbortSignal, kind = 'html', depth = 0) {
  if (
    depth > 4 ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port
  )
    throw Error('url')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  let addresses = await lookup(host, { all: true })
  // FlClash may return benchmark addresses instead of public DNS records.
  if (
    !ip.isValid(host) &&
    addresses.every((a) => a.family === 4 && ip.parse(a.address).match(ip.parse('198.18.0.0'), 15))
  ) {
    const r = await fetch('https://dns.google/resolve?type=A&name=' + encodeURIComponent(host), {
      signal,
    })
    addresses = ((await r.json()).Answer ?? [])
      .filter((a) => a.type === 1)
      .map((a) => ({ address: a.data, family: 4 }))
  }
  if (!addresses.length || !addresses.every((x) => publicIP(x.address))) throw Error('address')
  const target = addresses.find((a) => a.family === 4) ?? addresses[0]
  const res = await new Promise<http.IncomingMessage>((ok, no) => {
    const transport = url.protocol === 'https:' ? https : http
    transport
      .get(
        url,
        {
          agent: false,
          signal,
          family: target.family,
          lookup: (_h, _o, cb) => cb(null, target.address, target.family),
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Safari/537.36',
            Accept: 'text/html',
          },
        },
        ok,
      )
      .on('error', no)
  })
  if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
    res.destroy()
    return download(new URL(res.headers.location, url), signal, kind, depth + 1)
  }
  if (
    res.statusCode !== 200 ||
    (kind === 'html' && !res.headers['content-type']?.includes('html'))
  ) {
    res.destroy()
    throw Error('not html')
  }
  let size = 0
  const chunks = []
  for await (const block of res) {
    if ((size += block.length) > 5000000) throw Error('large')
    chunks.push(block)
  }
  return { bytes: Buffer.concat(chunks), url }
}
export function extract(html: string, url: URL) {
  const dom = new JSDOM(html, { url: url.href })
  try {
    const doc = dom.window.document
    const $ = (selector: string) => doc.querySelector(selector)
    const wx = $('#js_content')
    if (url.hostname === 'mp.weixin.qq.com' && !wx) throw Error('unavailable')
    const article = wx
      ? null
      : new Readability(doc.cloneNode(true), { maxElemsToParse: 45000 }).parse()
    const title = (
      $('#activity-name')?.textContent.trim() ||
      $('meta[property="og:title"]')?.getAttribute('content') ||
      article?.title ||
      doc.title
    ).trim()
    if (!title || /环境异常|安全验证|访问验证|just a moment|captcha/i.test(title))
      throw Error('no article')
    const author = (
      $('#js_name')?.textContent.trim() ||
      $('meta[name=author]')?.getAttribute('content') ||
      article?.byline ||
      ''
    ).trim()
    const date =
      $('#publish_time')?.textContent.trim() ||
      $('meta[property="article:published_time"]')?.getAttribute('content') ||
      article?.publishedTime
    const body = wx ?? JSDOM.fragment(article?.content || '')
    const parts: { text?: string; image?: string }[] = []
    let buffer = ''
    function flush() {
      if (buffer.trim()) parts.push({ text: buffer.trim() })
      buffer = ''
    }
    function walk(el) {
      if (el.nodeType === 3) {
        buffer += el.data
        return
      }
      if (['script', 'style', 'noscript'].includes(el.localName)) return
      if (el.localName === 'img') {
        const src = el.getAttribute('data-src') || el.getAttribute('src')
        if (src)
          try {
            const u = new URL(src, url)
            if (u.protocol === 'https:' && u.href.length < 1900) {
              flush()
              parts.push({ image: u.href })
            }
          } catch {}
      }
      const block = /^(p|h[1-6]|li|div|section|br|pre|blockquote|tr)$/.test(el.localName)
      if (block) flush()
      el.childNodes?.forEach(walk)
      if (block) flush()
    }
    walk(body)
    flush()
    if (!parts.some((p) => p.text)) throw Error('empty')
    return { title, author, date, parts }
  } finally {
    dom.window.close()
  }
}
export async function imageBytes(src: string) {
  const url = new URL(src)
  if (url.protocol !== 'https:') throw Error('image protocol')
  const { bytes } = await download(url, AbortSignal.timeout(10000), 'image')
  const hex = bytes.subarray(0, 12).toString('hex')
  const type = hex.startsWith('89504e470d0a1a0a')
    ? 'png'
    : hex.startsWith('ffd8ff')
      ? 'jpeg'
      : hex.startsWith('47494638')
        ? 'gif'
        : /^52494646.{8}57454250/.test(hex)
          ? 'webp'
          : null
  if (!type) throw Error('invalid image')
  return { bytes, type }
}
export async function scrape(link: string) {
  try {
    const url = new URL(link)
    const data = await download(url, AbortSignal.timeout(15000))
    return extract(data.bytes.toString(), data.url)
  } catch {
    return null
  }
}
