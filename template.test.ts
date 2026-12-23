import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageId, installTemplate } from './template.ts'
import { extract } from './article.ts'
test('解析页面链接，忽略视图和分享参数', () => {
  const id = 'abcdef01'.repeat(4)
  assert.equal(pageId('https://www.notion.so/Notes-' + id + '?v=' + '0'.repeat(32)), id)
  assert.throws(() => pageId('https://example.org/'))
})
test('普通网页保留正文和相对图片', () => {
  const result = extract(
    '<title>Reading</title><article><p>' +
      '这是第一段文字。'.repeat(80) +
      '</p><img src="/img.jpg"><p>第二段文字需要保留下来。</p></article>',
    new URL('https://example.org/post'),
  )
  assert.ok(result.parts.some((p) => p.image === 'https://example.org/img.jpg'))
  assert.ok(result.parts.some((p) => p.text?.includes('第一段')))
})

import { capture } from './notion.ts'
test('识别折叠区的四库和默认合辑，拒绝指向其他工作区的关联', async () => {
  const databases = ['Link', 'Rich Text', 'Container', 'Tag']
  const relation = (data_source_id) => ({ relation: { data_source_id } })
  const title = { type: 'title' }
  const base = {
    标题: title,
    创建时间: { type: 'date' },
    标签: relation('Tag'),
    所在合辑: relation('Container'),
  }
  const schema = {
    Link: {
      ...base,
      原文地址: { type: 'url' },
      作者: { type: 'multi_select' },
      发布日期: { type: 'date' },
    },
    'Rich Text': { ...base, 关联链接: relation('Link') },
    Container: { 名称: title, 类型: { type: 'select' } },
    Tag: { 名称: title },
  }
  const folders = ['暂存箱', '想法']
  const request = async (path, body) => {
    const [kind, id] = path.split('/')
    if (kind === 'blocks')
      return {
        results: {
          home: [{ type: 'toggle', id: 'help', has_children: true }],
          help: [{ child_page: { title: 'Database' }, id: 'db' }],
          db: databases.map((id) => ({ id, child_database: { title: id } })),
        }[id],
      }
    if (kind === 'databases') return { parent: { page_id: 'db' }, data_sources: [{ id }] }
    if (path.endsWith('/query')) {
      assert.equal(body.filter.select.equals, '默认合辑')
      return {
        results: folders.map((name) => ({
          id: name,
          properties: { 名称: { title: [{ plain_text: name }] } },
        })),
      }
    }
    if (kind === 'data_sources') return { properties: schema[id] }
    throw Error('unexpected write')
  }
  const sources = await installTemplate(request, 'home')
  assert.equal(sources.inbox, '暂存箱')
  assert.equal(sources.ideas, '想法')
  const rows = []
  const write = Object.assign(
    async (path, body) => {
      if (path.endsWith('/query')) return { results: [] }
      assert.equal(path, 'pages')
      rows.push(body)
      return { ...body, id: body.parent.data_source_id }
    },
    { sources },
  )
  await capture(
    'https://example.org 记住这段话 #摘录',
    '2026-01-01T00:00:00Z',
    write,
    () => {},
    async () => null,
  )
  assert.deepEqual(
    rows.map((x) => x.parent.data_source_id),
    ['Tag', 'Link', 'Rich Text'],
  )
  assert.equal(rows[1].properties.所在合辑.relation[0].id, '暂存箱')
  assert.equal(rows[2].properties.所在合辑.relation[0].id, '想法')
  assert.equal(rows[2].properties.关联链接.relation[0].id, 'Link')
  folders.push('暂存箱')
  await assert.rejects(installTemplate(request, 'home'), /暂存箱/)
  folders.pop()
  schema.Link.所在合辑 = relation('foreign')
  await assert.rejects(installTemplate(request, 'home'), /所在合辑/)
})
