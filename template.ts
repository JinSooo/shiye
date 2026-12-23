// A template is a child page with three databases. Never patch existing pages.
const text = (content: string) => [{ type: 'text', text: { content } }]
const relation = (id: string) => ({
  relation: { data_source_id: id, type: 'single_property', single_property: {} },
})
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
function unique(blocks, type, title) {
  const matches = blocks.filter((b) => b[type]?.title === title)
  if (matches.length > 1) throw Error('有多个同名项目，请检查 ' + title)
  return matches[0]
}
export async function installTemplate(request, parentId, expectedHome?: string) {
  const parent = (page_id: string) => ({ type: 'page_id', page_id })
  const foundHome = unique(await blocks(request, parentId), 'child_page', '拾页')
  if (expectedHome && foundHome?.id !== expectedHome) throw Error('请检查原拾页页面')
  const home =
    foundHome ??
    (await request('pages', {
      parent: parent(parentId),
      icon: { type: 'emoji', emoji: '📑' },
      properties: { title: { title: text('拾页') } },
      children: [
        {
          object: 'block',
          type: 'paragraph',
          paragraph: {
            rich_text: text('从微信发来一条链接，留住一篇文章。写下几句话，记住当时的想法。'),
          },
        },
      ],
    }))
  const items = await blocks(request, home.id)
  async function database(name, properties, inline = true) {
    const found = unique(items, 'child_database', name)
    if (expectedHome && !found) throw Error('请检查原数据库 · ' + name)
    const db = found
      ? await request('databases/' + found.id)
      : await request('databases', {
          parent: parent(home.id),
          title: text(name),
          is_inline: inline,
          initial_data_source: { properties },
        })
    if (db.data_sources?.length !== 1) throw Error('请检查数据源数量 · ' + name)
    const id = db.data_sources[0].id
    const actual = (await request('data_sources/' + id)).properties
    for (const [field, definition] of Object.entries(properties)) {
      const type = Object.keys(definition)[0]
      const prop = actual[field]
      if (
        prop?.type !== type ||
        (type === 'relation' &&
          prop.relation?.data_source_id !== definition.relation.data_source_id)
      )
        throw Error('请检查模板字段 · ' + name + ' / ' + field)
    }
    return id
  }
  const tag = await database('标签', { 名称: { title: {} } }, false)
  const base = { 标题: { title: {} }, 标签: relation(tag), 创建时间: { date: {} } }
  const link = await database('文章', {
    ...base,
    原文地址: { url: {} },
    作者: { multi_select: {} },
    发布日期: { date: {} },
  })
  const thought = await database('想法', { ...base, 关联链接: relation(link) })
  return { home: home.id, link, thought, tag }
}
