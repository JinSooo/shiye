import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageId, installTemplate } from './template.ts'
import { extract } from './article.ts'
test('解析页面链接，忽略视图和分享参数', () => {
  const id = 'abcdef01'.repeat(4)
  assert.equal(pageId('https://www.notion.so/Notes-' + id + '?v=' + '0'.repeat(32)), id)
  assert.throws(() => pageId('https://example.org/'))
})
test('中断后复用已创建的库，核对关联目标，保留用户原有字段', async () => {
  const blocks = { root: [], home: [] },
    sources = {}
  let interrupt = true
  const request = async (path, body) => {
    const [kind, id] = path.split('/')
    if (kind === 'blocks') return { results: blocks[id] }
    if (kind === 'pages') {
      blocks.root.push({
        id: 'home',
        child_page: { title: body.properties.title.title[0].text.content },
      })
      return { id: 'home' }
    }
    if (kind === 'data_sources') return sources[id]
    if (kind === 'databases') {
      if (id) return { data_sources: [{ id }] }
      const name = body.title[0].text.content
      if (name === '文章' && interrupt) {
        interrupt = false
        throw Error('offline')
      }
      blocks.home.push({ id: name, child_database: { title: name } })
      const properties = structuredClone(body.initial_data_source.properties)
      for (const def of Object.values(properties)) def.type = Object.keys(def)[0]
      sources[name] = { properties }
      return { data_sources: [{ id: name }] }
    }
    throw Error('unexpected write')
  }
  await assert.rejects(installTemplate(request, 'root'), /offline/)
  const result = await installTemplate(request, 'root')
  assert.deepEqual(result, { home: 'home', tag: '标签', link: '文章', thought: '想法' })
  assert.deepEqual(await installTemplate(request, 'root'), result)
  assert.equal(blocks.root.length, 1)
  assert.equal(blocks.home.length, 3)
  assert.equal(sources.想法.properties.关联链接.relation.data_source_id, '文章')
  sources.文章.properties.标签.relation.data_source_id = 'other'
  await assert.rejects(installTemplate(request, 'root'), /模板字段/)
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
