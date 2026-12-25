import { special, structured, pdfArticle } from './sources.ts'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'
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
              kind === 'json' || kind === 'readme'
                ? 'Shiye/0.1 (+https://github.com/JinSooo/shiye)'
                : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Safari/537.36',
            Accept:
              kind === 'json'
                ? 'application/json'
                : kind === 'readme'
                  ? 'application/vnd.github.raw+json'
                  : kind === 'image'
                    ? 'image/*'
                    : 'text/html,application/xhtml+xml,application/pdf,text/plain,text/markdown',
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
  const type = (res.headers['content-type'] || '').toLowerCase()
  const mime = type.split(';')[0].trim()
  if (
    res.statusCode !== 200 ||
    (kind === 'readme' &&
      ![
        'application/vnd.github.raw+json',
        'text/plain',
        'application/octet-stream',
        'text/markdown',
      ].includes(mime))
  ) {
    res.destroy()
    throw Error('response')
  }
  let size = 0
  const chunks = []
  for await (const block of res) {
    if ((size += block.length) > 5000000) throw Error('large')
    chunks.push(block)
  }
  const raw = Buffer.concat(chunks)
  const encoding = res.headers['content-encoding']
  const inflate =
    encoding === 'gzip'
      ? gunzipSync
      : encoding === 'br'
        ? brotliDecompressSync
        : encoding === 'deflate'
          ? inflateSync
          : null
  if (encoding && encoding !== 'identity' && !inflate) throw Error('encoding')
  return { bytes: inflate ? inflate(raw, { maxOutputLength: 5000000 }) : raw, url, type, mime }
}
export function extract(html: string, url: URL) {
  const dom = new JSDOM(html, { url: url.href })
  try {
    const doc = dom.window.document
    const $ = (selector: string) => doc.querySelector(selector)
    const wx = $('#js_content')
    if (url.hostname === 'mp.weixin.qq.com' && !wx) throw Error('unavailable')
    const schema = wx ? null : structured(doc)
    const article = wx
      ? null
      : doc.getElementsByTagName('*').length > 45000
        ? null
        : new Readability(doc.cloneNode(true), { maxElemsToParse: 45000 }).parse()
    const title = (
      $('#activity-name')?.textContent.trim() ||
      $('meta[property="og:title"]')?.getAttribute('content') ||
      schema?.title ||
      article?.title ||
      doc.title
    ).trim()
    if (
      !title ||
      /环境异常|安全验证|访问验证|just a moment|captcha|安全中心.*知乎|^sign in|^登录|^access denied|^verify you are human/i.test(
        title,
      )
    )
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
    const length = parts.reduce((n, p) => n + (p.text?.length || 0), 0)
    if (!wx) {
      const content = parts
        .slice(0, 4)
        .map((p) => p.text)
        .join(' ')
      const shell =
        length < 3000 &&
        /javascript is (?:not available|disabled)|please enable javascript|you need to enable javascript|请开启.{0,10}javascript/i.test(
          content,
        )
      if (length < 3000 && /请完成安全验证|请先登录后再访问/.test(content))
        throw Error('unavailable')
      const description =
        $('meta[property="og:description"]')?.getAttribute('content')?.trim() ||
        $('meta[name="description"]')?.getAttribute('content')?.trim()
      const video =
        $('meta[property="og:type"]')?.getAttribute('content')?.startsWith('video') ||
        (/^(?:www\.|m\.)?bilibili\.com$/.test(url.hostname) &&
          url.pathname.startsWith('/video/')) ||
        (/^(?:www\.|m\.)?youtube\.com$/.test(url.hostname) &&
          /^\/(watch|shorts|embed|live)\b/.test(url.pathname))
      if (
        schema &&
        (shell || schema.parts.reduce((n, p) => n + p.text.length, 0) > length * 1.25) &&
        !video
      )
        return { ...schema, title, author: schema.author || author, date: schema.date || date }
      if (
        shell ||
        video ||
        !length ||
        (length < 100 && description && description.length > length)
      ) {
        if (description || (video && !shell))
          return { title, author, date, kind: 'preview', parts: [{ text: description || title }] }
        throw Error('empty')
      }
    }
    if (!length) throw Error('empty')
    return { title, author, date, parts }
  } finally {
    dom.window.close()
  }
}
export async function imageBytes(src: string) {
  const url = new URL(src)
  if (url.protocol !== 'https:') throw Error('image protocol')
  const { bytes } = await download(url, AbortSignal.timeout(10000), 'image')
  const type = imageType(bytes)
  if (!type) throw Error('invalid image')
  return { bytes, type }
}
function imageType(bytes: Buffer) {
  const hex = bytes.subarray(0, 12).toString('hex')
  return hex.startsWith('89504e470d0a1a0a')
    ? 'png'
    : hex.startsWith('ffd8ff')
      ? 'jpeg'
      : hex.startsWith('47494638')
        ? 'gif'
        : /^52494646.{8}57454250/.test(hex)
          ? 'webp'
          : null
}
export async function scrape(link: string) {
  try {
    const url = new URL(link)
    if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password)
      return null
    const get = (u: URL, kind: string) => download(u, AbortSignal.timeout(9000), kind)
    const direct = await special(url, get).catch(() => null)
    if (direct) return direct
    const data = await download(url, AbortSignal.timeout(15000))
    if (data.url.hostname !== url.hostname || data.url.pathname !== url.pathname) {
      const redirected = await special(data.url, get).catch(() => null)
      if (redirected) return redirected
    }
    if (data.url.protocol === 'https:' && data.url.href.length < 1900 && imageType(data.bytes))
      return {
        title: data.url.pathname.split('/').pop() || '图片',
        kind: 'image',
        parts: [{ image: data.url.href }],
      }
    if (data.bytes.subarray(0, 5).toString() === '%PDF-')
      return await pdfArticle(data.bytes, data.url)
    if (
      ![
        'text/html',
        'application/xhtml+xml',
        'text/plain',
        'text/markdown',
        'text/x-markdown',
      ].includes(data.mime)
    )
      return null
    const charset = (data.type + ' ' + data.bytes.subarray(0, 2048).toString('latin1')).match(
      /charset\s*=\s*['"]?([\w-]+)/i,
    )?.[1]
    let text
    try {
      text = new TextDecoder(charset || 'utf8').decode(data.bytes)
    } catch {
      text = data.bytes.toString()
    }
    if (!data.mime.includes('html'))
      return text.trim()
        ? {
            title: data.url.pathname.split('/').pop() || data.url.hostname,
            parts: [{ text: text.trim() }],
          }
        : null
    return extract(text, data.url)
  } catch {
    return null
  }
}
