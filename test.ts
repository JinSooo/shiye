import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse, extract, publicIP } from './article.ts'
import { capture as record, archiveImage } from './notion.ts'

const sources = { link: 'articles', thought: 'notes', tag: 'tags' }
const capture = (input, when, request, ...rest) =>
  record(input, when, Object.assign(request, { sources }), ...rest)
test('保留链接片段、正文和中文标签，避免重复标签', () => {
  assert.deepEqual(parse('https://example.com/#abc\n想法 #学习 #学习'), {
    url: 'https://example.com/#abc',
    note: '想法',
    tags: ['学习'],
  })
  assert.equal(parse('https://a.org https://b.org'), null)
  assert.equal(parse('#纯标签'), null)
})
test('阻止本地和代理虚拟地址', () => {
  for (const ip of ['::1', '::ffff:127.0.0.1', '169.254.169.254', '10.0.0.2', '198.18.4.2'])
    assert.equal(publicIP(ip), false)
})
test('微信懒加载图片和段落顺序', () => {
  let a = extract(
    '<title>标题</title><div id="js_content"><p>一</p><img data-src="https://example.com/1.png"><p>二</p></div>',
    new URL('https://example.com'),
  )
  assert.deepEqual(a.parts, [
    { text: '一' },
    { image: 'https://example.com/1.png' },
    { text: '二' },
  ])
})
function fakeNotion() {
  const pages = []
  const request = async (path, body, method) => {
    if (path.startsWith('blocks/')) {
      const p = pages[Number(path.split('/')[1])]
      if (method === 'PATCH') p.children.push(...body.children)
      return { results: p.children }
    }
    if (path.startsWith('pages/')) {
      const p = pages[Number(path.split('/')[1])]
      if (method === 'PATCH') Object.assign(p.properties, body.properties)
      return p
    }
    if (path.endsWith('/query')) {
      const filter = body.filter
      return {
        results: pages.filter(
          (p) =>
            path.includes(p.parent.data_source_id) &&
            (filter.and ?? [filter]).every((f) => {
              const field = p.properties[f.property]
              if (f.url) return field.url === f.url.equals
              if (f.title) return field.title[0].text.content === f.title.equals
              return field.date.start === f.date.equals
            }),
        ),
      }
    }
    const page = { ...body, id: String(pages.length), url: 'https://app.notion.com/p/long-url' }
    pages.push(page)
    return page
  }
  return { pages, request }
}
test('抓取失败时保留链接，重投不会重复建标签、文章和想法', async () => {
  const { pages, request: req } = fakeNotion()
  const run = () =>
    capture(
      'https://example.org 我的想法 #阅读',
      '2026-01-01T00:00:00Z',
      req,
      () => {},
      async () => null,
    )
  assert.equal(await run(), '已保存链接，未能获取正文。\n已关联想法 · 我的想法\n#阅读')
  assert.equal(await run(), '已保存链接，未能获取正文。\n已关联想法 · 我的想法\n#阅读')
  assert.equal(pages.length, 3)
  assert.equal(pages[2].properties.关联链接.relation[0].id, pages[1].id)
  assert.equal(pages[2].properties.标签.relation[0].id, pages[0].id)
})
test('长文续写仅追加缺失的段落', async () => {
  const parts = Array.from({ length: 97 }, (_, i) => ({ text: '段落' + i }))
  const existing = parts
    .slice(0, 80)
    .map((p) => ({ type: 'paragraph', paragraph: { rich_text: [{ plain_text: p.text }] } }))
  let tail = []
  const request = async (path, b, method) => {
    if (path.endsWith('query'))
      return {
        results: [{ id: 'article', properties: { 标签: { relation: [] } }, url: 'example' }],
      }
    if (method === 'PATCH' && path.startsWith('blocks/')) tail = b.children
    else return { results: existing }
  }
  await capture(
    'https://example.com',
    '',
    request,
    () => {},
    async () => ({ title: '长文', parts }),
    (k) => (k === 'partial' ? 'article' : undefined),
  )
  assert.equal(tail.length, 17)
  assert.equal(tail[0].paragraph.rich_text[0].text.content, '段落80')
})
test('微信回执按内容分行，标签只出现一次，隐藏 Notion 长链接', async () => {
  const { pages, request } = fakeNotion()
  const send = (input: string) =>
    capture(
      input,
      '2026-12-23T00:00:00Z',
      request,
      () => {},
      async () => ({ title: 'Example Domain', parts: [{ text: '正文' }] }),
    )
  assert.equal(
    await send('https://example.com/ 收藏助手联调 #测试'),
    '已收藏 · Example Domain\n已关联想法 · 收藏助手联调\n#测试',
  )
  assert.equal(await send('https://example.com/'), '文章已存在 · Example Domain')
  assert.equal(await send('https://example.org/'), '已收藏 · Example Domain')
  const note = '这是一段超过十八个字的想法，只有回执应该截断'
  assert.equal(
    await send(note + ' #阅读 #产品'),
    '已存想法 · ' + note.slice(0, 18) + '…\n#阅读 #产品',
  )
  assert.equal(pages.at(-1).children[0].paragraph.rich_text[0].text.content, note)
})
import { queue } from './queue.ts'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'

test('标点不吞掉想法，保留片段和参数', () => {
  assert.deepEqual(parse('https://example.org/post?q=x#abc，值得一读 #阅读'), {
    url: 'https://example.org/post?q=x#abc',
    note: '值得一读',
    tags: ['阅读'],
  })
  assert.equal(parse('https://u:p@example.com'), null)
})
test('同名同时间不同全文、不同关联分别收录，重复不再新增', async () => {
  const { request, pages } = fakeNotion()
  const send = (s) =>
    capture(
      s,
      '2026-01-01T00:00:00Z',
      request,
      () => {},
      async () => null,
    )
  await send('观察\n第一条')
  await send('观察\n第二条')
  await send('https://a.org 观察\n第二条')
  await send('https://b.org 观察\n第二条')
  await send('https://a.org 观察\n第二条')
  assert.equal(pages.length, 6)
  assert.notEqual(
    pages[3].properties.关联链接.relation[0].id,
    pages[5].properties.关联链接.relation[0].id,
  )
})
test('重发补全空链接，保留人工填写的正文', async () => {
  const { request, pages } = fakeNotion()
  let data = null
  const send = () =>
    capture(
      'https://a.org',
      '',
      request,
      () => {},
      async () => data,
    )
  await send()
  data = { title: '标题', parts: [{ text: '正文' }] }
  pages[0].children.push({ paragraph: { rich_text: [] } })
  await send()
  assert.equal(pages[0].children.length, 1)
  pages[0].children = []
  assert.equal(await send(), '已收藏 · 标题')
  assert.equal(pages.length, 1)
  assert.equal(pages[0].children[0].paragraph.rich_text[0].text.content, '正文')
})
test('图片文件上传和外链降级', async () => {
  let sent = false
  const result = await archiveImage(
    async (path, b) => {
      if (path === 'file_uploads') return { id: 'abc' }
      assert.equal(path, 'file_uploads/abc/send')
      assert.equal(b.get('file').type, 'image/png')
      sent = true
      return { status: 'uploaded' }
    },
    'https://example.org/a.png',
    async () => ({ bytes: Buffer.from('fake'), type: 'png' }),
  )
  assert.ok(sent)
  assert.equal(result.image.file_upload.id, 'abc')
  assert.equal(
    (
      await archiveImage(null, 'https://example.org/a.png', async () => {
        throw Error()
      })
    ).image.type,
    'external',
  )
})
test('游标和任务共同落盘，回执失败不阻塞下一条，重启不重复写入', async (t) => {
  const dir = mkdtempSync(tmpdir() + '/capture-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let now = 0,
    failed = true,
    writes = 0
  const sent = []
  const wx = {
    owner: 'me',
    queueKey: randomBytes(32),
    post: async (_, b) => {
      if (failed) {
        failed = false
        throw Error('offline')
      }
      sent.push(b.msg.item_list[0].text_item.text)
    },
  }
  const file = dir + '/state.sqlite'
  let jobs = queue(file, wx, () => now)
  const msg = (id, from = 'me') => ({
    message_type: 1,
    message_id: id,
    from_user_id: from,
    context_token: 'test-context',
    item_list: [{ text_item: { text: 'private-' + id } }],
  })
  const data = { msgs: [msg('1'), msg('2'), msg('3', 'other')], get_updates_buf: 'cursor' }
  jobs.ingest(data)
  const save = async (s) => {
    writes++
    return s
  }
  await jobs.work('capture', save)
  await jobs.work('send')
  jobs.close()
  assert.ok(!readFileSync(file).includes('test-context'))
  jobs = queue(file, wx, () => now)
  assert.equal(jobs.cursor(), 'cursor')
  jobs.ingest(data)
  await jobs.work('capture', save)
  await jobs.work('send')
  assert.deepEqual(sent, ['private-2'])
  now = 3000
  await jobs.work('send')
  jobs.ingest(data)
  assert.equal(await jobs.work('capture', save), false)
  assert.deepEqual(sent, ['private-2', 'private-1'])
  assert.equal(writes, 2)
  jobs.close()
})
test('长文重发可从已确认的前缀继续，不覆盖人工改动', async () => {
  const { request, pages } = fakeNotion()
  const state = new Map()
  let fail = true
  const parts = Array.from({ length: 130 }, (_, i) => ({ text: '内容' + i }))
  const req = async (path, data, method) => {
    if (path.startsWith('blocks/') && method === 'PATCH' && pages[0].children.length === 60 && fail)
      throw Error('disconnect')
    return request(path, data, method)
  }
  const send = () =>
    capture(
      'https://a.org',
      '',
      req,
      (k, v) => state.set(k, v),
      async () => ({ title: '标题', parts }),
      (k) => (k.startsWith('page:') ? state.get(k) : undefined),
    )
  await assert.rejects(send(), /disconnect/)
  assert.equal(pages[0].children.length, 60)
  fail = false
  const old = pages[0].children[0]
  pages[0].children[0] = { paragraph: { rich_text: [{ plain_text: '人工修订' }] } }
  await assert.rejects(send(), /changed paragraph/)
  pages[0].children[0] = old
  await send()
  assert.equal(pages.length, 1)
  assert.equal(pages[0].children.length, 130)
})
test('长表情文本分块不损坏正文', async () => {
  const { request, pages } = fakeNotion()
  const note = '🙂'.repeat(2100)
  await capture(note, '', request, () => {})
  assert.equal(pages[0].children.map((b) => b.paragraph.rich_text[0].text.content).join(''), note)
})
test('旧凭据锁定的队列不阻塞新消息，恢复原凭据后能继续', async (t) => {
  const dir = mkdtempSync(tmpdir() + '/capture-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = dir + '/state.sqlite'
  const wx = { owner: 'me', queueKey: randomBytes(32) }
  const batch = (n) => ({
    msgs: [
      {
        message_id: n,
        message_type: 1,
        from_user_id: 'me',
        item_list: [{ text_item: { text: String(n) } }],
      },
    ],
  })
  let q = queue(file, wx)
  q.ingest(batch(1))
  q.close()
  const seen = []
  const save = async (s) => {
    seen.push(s)
    return 'ok'
  }
  q = queue(file, { ...wx, queueKey: randomBytes(32) })
  q.ingest(batch(2))
  await q.work('capture', save)
  await q.work('capture', save)
  q.close()
  q = queue(file, wx)
  await q.work('capture', save)
  q.close()
  assert.deepEqual(seen, ['2', '1'])
})

import { special, postUrl, pdfArticle } from './sources.ts'
test('X 分享链接只向官方接口传递规范地址，保留换行和作者', async () => {
  const url = new URL('https://mobile.twitter.com/sample/status/123/photo/1?s=secret')
  assert.equal(postUrl(new URL('https://x.com.example.com/sample/status/123')), undefined)
  const result = await special(url, async (endpoint) => {
    assert.equal(endpoint.hostname, 'publish.x.com')
    assert.equal(endpoint.searchParams.get('url'), 'https://twitter.com/sample/status/123')
    return {
      bytes: Buffer.from(
        JSON.stringify({
          author_name: 'Jane',
          html: '<blockquote class="twitter-tweet"><p>Hello<br>世界</p>— Jane <a>April 2, 2025</a></blockquote>',
        }),
      ),
    }
  })
  assert.equal(result.kind, 'post')
  assert.equal(result.author, 'Jane')
  assert.equal(result.date, 'April 2, 2025')
  assert.deepEqual(result.parts, [{ text: 'Hello' }, { text: '世界' }])
})
test('动态页面读取 JSON-LD，区分简介和验证页', () => {
  const url = new URL('https://example.com/story')
  const a = extract(
    '<script type="application/ld+json">broken</script><script type="application/ld+json">{"@graph":[{"headline":"标题","articleBody":"第一段\\n第二段","author":{"name":"作者"}}]}</script><p>Please enable JavaScript to read this article.</p>',
    url,
  )
  assert.equal(a.author, '作者')
  assert.deepEqual(a.parts, [{ text: '第一段' }, { text: '第二段' }])
  assert.equal(
    extract('<title>标题</title><meta property="og:description" content="仅有描述">', url).kind,
    'preview',
  )
  assert.throws(() =>
    extract('<title>Just a moment</title><meta name="description" content="blocked">', url),
  )
  assert.throws(() => extract('<title>X</title><p>JavaScript is not available.</p>', url))
})
test('视频信息和 GitHub README 不携带原始查询参数', async () => {
  const video = await special(new URL('https://youtu.be/abcdefghijk?si=private'), async (u) => {
    assert.ok(!u.href.includes('private'))
    return { bytes: Buffer.from('{"title":"视频","author_name":"Jane"}') }
  })
  assert.equal(video.kind, 'preview')
  const repo = await special(new URL('https://github.com/org/repo?token=private'), async (u) => {
    assert.equal(u.href, 'https://api.github.com/repos/org/repo/readme')
    return { bytes: Buffer.from('# Title\n    code') }
  })
  assert.equal(repo.parts[1].text, '    code')
})
test('损坏 PDF 不会卡住主进程', async () => {
  await assert.rejects(
    pdfArticle(Buffer.from('%PDF-broken'), new URL('https://example.org/file.pdf')),
  )
})
