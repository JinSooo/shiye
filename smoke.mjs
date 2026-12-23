// Run inside the image with --network none. No real credentials or workspace required.
import { randomBytes } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
process.env.WECHAT_SESSION = Buffer.from(
  JSON.stringify({
    owner: 'tester',
    token: randomBytes(16).toString('hex'),
    host: 'https://ilinkai.weixin.qq.com',
  }),
).toString('base64')
process.env.NOTION_TOKEN = randomBytes(16).toString('hex')
let written = 0,
  sent = 0
globalThis.fetch = async (url, o) => {
  const body = JSON.parse(o.body)
  if (url.endsWith('/getupdates'))
    return Response.json({
      msgs: body.get_updates_buf
        ? []
        : [
            {
              message_type: 1,
              from_user_id: 'tester',
              message_id: 'fixture',
              item_list: [{ text_item: { text: '回执测试' } }],
            },
          ],
      get_updates_buf: '1',
    })
  if (url.endsWith('/query')) return Response.json({ results: [] })
  if (url.endsWith('/pages')) {
    written++
    return Response.json({ ...body, id: 'mock' })
  }
  if (
    url.endsWith('/sendmessage') &&
    body.msg.item_list[0].text_item.text === '已存想法 · 回执测试'
  ) {
    sent++
    process.kill(process.pid, 'SIGTERM')
    return Response.json({})
  }
  throw Error('unexpected')
}
const timer = setTimeout(() => process.exit(2), 10000)
writeFileSync(
  '/data/sources.json',
  JSON.stringify({ link: 'articles', thought: 'notes', tag: 'tags' }),
  { flag: 'wx' },
)
await import('./main.ts')
clearTimeout(timer)
assert.equal(written, 1)
assert.equal(sent, 1)
assert.ok(existsSync('/data/heartbeat'))
