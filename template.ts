export function pageId(value: string) {
  const raw = value.trim().split(/[?#]/)[0].replace(/\/$/, '').split('/').pop()
  const match = raw?.match(/([a-f0-9]{8}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{12})$/i)
  if (!match) throw Error('页面链接无效')
  return match[1].replaceAll('-', '').toLowerCase()
}
async function blocks(request, id) {
  const all = []
  let cursor
  do {
    const page = await request(
      'blocks/' +
        id +
        '/children?page_size=100' +
        (cursor ? '&start_cursor=' + encodeURIComponent(cursor) : ''),
    )
    all.push(...page.results)
    cursor = page.next_cursor
  } while (cursor)
  return all
}
// Linked views and Notion buttons belong to the native duplicate. Only read its schema.
function one(rows, label) {
  if (rows.length !== 1) throw Error('请检查模板中的「' + label + '」，需要且只能有一个')
  return rows[0]
}
export async function installTemplate(request, home) {
  const items = await blocks(request, home)
  const pages = [...items]
  for (const item of items.filter((b) => b.type === 'toggle' && b.has_children))
    pages.push(...(await blocks(request, item.id)))
  const database = one(
    pages.filter((b) => b.child_page?.title === 'Database'),
    'Database',
  )
  const children = await blocks(request, database.id)
  const ids = {},
    schema = {}
  for (const [key, name] of Object.entries({
    link: 'Link',
    thought: 'Rich Text',
    tag: 'Tag',
    container: 'Container',
  })) {
    const block = one(
      children.filter((b) => b.child_database?.title === name),
      name,
    )
    const db = await request('databases/' + block.id)
    if (db.parent.page_id !== database.id) throw Error('请检查数据库归属 · ' + name)
    ids[key] = one(db.data_sources, name).id
    schema[key] = (await request('data_sources/' + ids[key])).properties
  }
  for (const [key, fields] of Object.entries({
    tag: { 名称: 'title' },
    container: { 名称: 'title', 类型: 'select' },
    link: {
      标题: 'title',
      原文地址: 'url',
      创建时间: 'date',
      标签: 'tag',
      所在合辑: 'container',
      作者: 'multi_select',
      发布日期: 'date',
    },
    thought: {
      标题: 'title',
      创建时间: 'date',
      标签: 'tag',
      关联链接: 'link',
      所在合辑: 'container',
    },
  })) {
    for (const [field, type] of Object.entries(fields)) {
      const prop = schema[key][field]
      if (ids[type] ? prop?.relation?.data_source_id !== ids[type] : prop?.type !== type)
        throw Error('请检查模板字段 · ' + key + ' / ' + field)
    }
  }
  const result = await request('data_sources/' + ids.container + '/query', {
    filter: { property: '类型', select: { equals: '默认合辑' } },
    page_size: 100,
  })
  if (result.has_more) throw Error('请检查默认合辑数量')
  function location(name) {
    return one(
      result.results.filter(
        (p) => p.properties.名称.title.map((t) => t.plain_text).join('') === name,
      ),
      name,
    ).id
  }
  return { home, ...ids, inbox: location('暂存箱'), ideas: location('想法') }
}
