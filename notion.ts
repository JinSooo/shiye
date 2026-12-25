import { setTimeout as delay } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import { key } from './wx.mjs'
import { parse, scrape, imageBytes } from './article.ts'
export function api(token = key('NOTION_TOKEN')) {
  return async (path: string, data?: object, method = data ? 'POST' : 'GET') => {
    await delay(350)
    const headers = { Authorization: 'Bearer ' + token, 'Notion-Version': '2025-09-03' }
    const multipart = data instanceof FormData
    if (!multipart) headers['Content-Type'] = 'application/json'
    const r = await fetch('https://api.notion.com/v1/' + path, {
      method,
      headers,
      redirect: 'error',
      body: multipart ? data : JSON.stringify(data),
      signal: AbortSignal.timeout(25000),
    })
    if (r.status === 429)
      await delay(Math.min(60000, (Number(r.headers.get('retry-after')) || 2) * 1000))
    if (!r.ok) throw Error('notion ' + r.status)
    return r.json()
  }
}
function cut(text: string, size: number) {
  return text.slice(0, size).replace(/[\uD800-\uDBFF]$/, '')
}
const rich = (content: string) => [{ text: { content: cut(content, 1900) } }]
const title = (s: string) => ({ title: rich(s) })
const rel = (ids: string[]) => ({ relation: ids.map((id) => ({ id })) })
function preview(text: string, limit: number) {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim())
  return chars.length > limit ? chars.slice(0, limit).join('') + '…' : chars.join('')
}
function paragraphs(s: string) {
  const result = []
  while (s) {
    const part = cut(s, 1800)
    result.push({ paragraph: { rich_text: rich(part) } })
    s = s.slice(part.length)
  }
  return result
}
const textOf = (richText = []) =>
  richText.map((t) => t.plain_text ?? t.text?.content ?? '').join('')
async function children(request, id) {
  const blocks = []
  let cursor
  do {
    const r = await request(
      'blocks/' +
        id +
        '/children?page_size=100' +
        (cursor ? '&start_cursor=' + encodeURIComponent(cursor) : ''),
    )
    blocks.push(...r.results)
    cursor = r.next_cursor
  } while (cursor)
  return blocks
}
async function findNote(thought, request, name, when, note, article) {
  let cursor
  do {
    const r = await request('data_sources/' + thought + '/query', {
      filter: {
        and: [
          { property: '标题', title: { equals: name } },
          { property: '创建时间', date: { equals: when } },
        ],
      },
      page_size: 50,
      start_cursor: cursor,
    })
    for (const p of r.results) {
      const ids = p.properties.关联链接?.relation ?? []
      if (article ? !ids.some((x) => x.id === article.id) : ids.length) continue
      const blocks = await children(request, p.id)
      if (
        blocks.every((b) => b.paragraph) &&
        blocks.map((b) => textOf(b.paragraph.rich_text)).join('') === note
      )
        return p
    }
    cursor = r.next_cursor
  } while (cursor)
}

async function mergeTags(request, page, ids) {
  if (!ids.length) return
  const old = page.properties.标签
  if (old.has_more) throw Error('too many tags')
  const merged = [...new Set([...old.relation.map((t) => t.id), ...ids])]
  if (merged.length !== old.relation.length)
    await request('pages/' + page.id, { properties: { 标签: rel(merged) } }, 'PATCH')
}

export async function archiveImage(request, src, read = imageBytes) {
  try {
    const { type, bytes } = await read(src)
    const filename = 'image.' + type
    const content_type = 'image/' + type
    const upload = await request('file_uploads', { mode: 'single_part', filename, content_type })
    const form = new FormData()
    form.append('file', new Blob([bytes], { type: content_type }), filename)
    const result = await request('file_uploads/' + upload.id + '/send', form)
    if (result.status !== 'uploaded') throw Error('upload pending')
    return { image: { type: 'file_upload', file_upload: { id: upload.id } } }
  } catch {
    return { image: { type: 'external', external: { url: src } } }
  }
}

function metadata(data) {
  const props = { 标题: title(data.title) }
  if (data.author && !data.author.includes(',') && data.author.length < 100)
    props['作者'] = { multi_select: [{ name: data.author }] }
  if (data.date && Number.isFinite(Date.parse(data.date)))
    props['发布日期'] = { date: { start: new Date(data.date).toISOString() } }
  return props
}
async function fillArticle(page, data, request, save, restore) {
  const label = { preview: '页面简介', post: 'X 帖子摘录', partial: 'PDF 前 80 页' }[data.kind]
  const content = label ? [{ text: label }, ...data.parts] : data.parts
  const parts = content.flatMap((p) => (p.image ? [p] : paragraphs(p.text)))
  const digest = createHash('sha256').update(JSON.stringify(parts)).digest('hex')
  const saved = restore('page:' + page.id)
  const existing = await children(request, page.id)
  if (saved && saved !== digest && existing.length) throw Error('changed source')
  // Never append to an unrelated or manually edited page.
  if (existing.length && !saved && restore('partial') !== page.id) throw Error('existing content')
  let external = false
  for (const [i, b] of existing.entries()) {
    const part = parts[i]
    if (!part) throw Error('changed content')
    if (part.image) {
      if (!b.image || (b.image.type === 'external' ? b.image.external.url !== part.image : !saved))
        throw Error('changed image')
      external ||= b.image.type === 'external'
    } else if (!b.paragraph || textOf(b.paragraph.rich_text) !== textOf(part.paragraph.rich_text))
      throw Error('changed paragraph')
  }
  save('page:' + page.id, digest)
  save('partial', page.id)
  for (let i = existing.length; i < parts.length; i += 60) {
    const batch = []
    for (const p of parts.slice(i, i + 60)) {
      const block = p.image ? await archiveImage(request, p.image) : p
      external ||= block.image?.type === 'external'
      batch.push(block)
    }
    await request('blocks/' + page.id + '/children', { children: batch }, 'PATCH')
  }
  await request('pages/' + page.id, { properties: metadata(data) }, 'PATCH')
  save('page:' + page.id, '')
  save('partial', '')
  return external
}

export async function capture(
  input: string,
  when: string,
  request,
  save,
  read = scrape,
  restore = (key: string) => undefined,
) {
  const { link, thought, tag, inbox, ideas } = request.sources
  const parsed = parse(input)
  if (!parsed) return '请一次发送一条链接或一段想法，可附 #标签。'
  const { tags, url, note } = parsed
  if (
    (url?.length ?? 0) > 1950 ||
    tags.length > 50 ||
    tags.some((t) => t.length > 100) ||
    note.length > 90000
  )
    return '内容过长，请缩短后重发。'
  const find = async (id, filter) =>
    (await request('data_sources/' + id + '/query', { filter, page_size: 1 })).results[0]
  const create = (id, properties, children = []) =>
    request('pages', {
      parent: { type: 'data_source_id', data_source_id: id },
      properties,
      children,
    })
  const tagIds = []
  for (const name of tags) {
    const t =
      (await find(tag, { property: '名称', title: { equals: name } })) ??
      (await create(tag, { 名称: title(name) }))
    tagIds.push(t.id)
  }
  const props = { 创建时间: { date: { start: when } }, 标签: rel(tagIds) }
  const replies = []
  let article
  if (url) {
    const known = restore('article')
    article = known
      ? await request('pages/' + known)
      : await find(link, { property: '原文地址', url: { equals: url } })
    if (
      article &&
      (article.archived || article.in_trash || (known && article.properties.原文地址.url !== url))
    )
      throw Error('article moved')
    const existed = !!article
    if (!article) {
      article = await create(link, {
        ...props,
        ...(inbox ? { 所在合辑: rel([inbox]) } : {}),
        标题: title(url),
        原文地址: { url },
      })
    } else await mergeTags(request, article, tagIds)
    save('article', article.id)
    const name = textOf(article.properties.标题?.title).trim()
    const partial = restore('partial') === article.id || !!restore('page:' + article.id)
    const placeholder = !name || name === url
    if (partial || !existed || (placeholder && !(await children(request, article.id)).length)) {
      const data = await read(url)
      if (!data?.title || !data.parts?.length) {
        if (partial) throw Error('incomplete')
        replies.push('已保存链接，未能获取正文。')
      } else {
        const external = await fillArticle(article, data, request, save, restore)
        const action = {
          preview: '仅存简介',
          post: '已存帖子摘录',
          partial: '已存前 80 页',
          image: '已存图片',
          readme: '已存 README',
        }[data.kind]
        replies.push((action || '已收藏') + ' · ' + preview(data.title, 24))
        if (external) replies.push('部分图片仅保留外链。')
      }
    } else replies.push(placeholder ? '链接已保存过。' : '文章已存在 · ' + preview(name, 24))
  }
  if (note) {
    const name = cut(note.split('\n')[0], 80)
    const existing = await findNote(thought, request, name, when, note, article)
    const page =
      existing ??
      (await create(
        thought,
        {
          ...props,
          ...(ideas ? { 所在合辑: rel([ideas]) } : {}),
          标题: title(name),
          ...(article ? { 关联链接: rel([article.id]) } : {}),
        },
        paragraphs(note),
      ))
    if (existing) await mergeTags(request, page, tagIds)
    save('note', page.id)
    replies.push((article ? '已关联想法 · ' : '已存想法 · ') + preview(note, 18))
  }
  if (tags.length) replies.push(tags.map((name) => '#' + name).join(' '))
  return replies.join('\n')
}
