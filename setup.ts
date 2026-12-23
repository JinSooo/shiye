import { existsSync, mkdirSync, writeFileSync, readFileSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { api } from './notion.ts'
import { key, login, storeKey } from './wx.mjs'
import { installTemplate, pageId } from './template.ts'

process.umask(0o077)
const dir = process.env.CAPTURE_DATA || homedir() + '/Library/Application Support/Shiye'
const file = dir + '/sources.json'
async function setup() {
  mkdirSync(dir, { recursive: true })
  const token = process.env.NOTION_TOKEN?.trim() || key('NOTION_TOKEN')
  const parent = pageId(process.env.NOTION_PARENT || '')
  const previous = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  if (previous && previous.parent !== parent)
    throw Error('已配置其他页面，请使用原链接，避免混写。')
  const request = api(token)
  // Preserve the existing destination on upgrades from the old three-table installer.
  let sources
  if (previous && !previous.container) {
    for (const id of [previous.link, previous.thought, previous.tag])
      await request('data_sources/' + id)
    sources = previous
  } else {
    sources = await installTemplate(request, parent)
  }
  if (previous && Object.keys(sources).some((k) => sources[k] !== previous[k]))
    throw Error('原数据源已变化，请检查模板。')
  if (process.platform === 'darwin' && !process.env.CAPTURE_DATA) {
    delete process.env.NOTION_TOKEN
    storeKey('NOTION_TOKEN', token)
    let bound = false
    try {
      bound = !!key('WECHAT_SESSION')
    } catch {}
    if (!bound || process.argv.includes('--login')) storeKey('WECHAT_SESSION', await login())
  }
  writeFileSync(file + '.new', JSON.stringify({ ...sources, parent }))
  renameSync(file + '.new', file)
  console.log('打开拾页  https://www.notion.so/' + sources.home.replaceAll('-', ''))
}
setup().catch((e) => {
  const msg = String(e.message)
  console.error(
    /^(请检查|页面链接|已配置|原数据源|有多个|notion \d+$|QR expired|binding incomplete)/.test(msg)
      ? msg
      : '安装未完成，请检查网络、Notion 授权与微信绑定。',
  )
  process.exitCode = 1
})
