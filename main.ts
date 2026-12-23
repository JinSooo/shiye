import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { client } from './wx.mjs'
import { capture, api } from './notion.ts'
import { queue, reason } from './queue.ts'
process.umask(0o077)
const path = process.env.CAPTURE_DATA || homedir() + '/Library/Application Support/Shiye'
mkdirSync(path, { recursive: true })
const wx = client(),
  request = Object.assign(api(), {
    sources: JSON.parse(readFileSync(path + '/sources.json', 'utf8')),
  })
if (!['link', 'thought', 'tag'].every((k) => request.sources[k])) throw Error('请先运行安装程序')
const jobs = queue(path + '/state.sqlite', wx)
const stop = new AbortController()
for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => stop.abort())
const saveMessage = (input, when, save, restore) =>
  capture(input, when, request, save, undefined, restore)
async function worker(phase) {
  while (!stop.signal.aborted) {
    if (!(await jobs.work(phase, saveMessage))) await delay(400)
  }
}
async function poll() {
  let errors = 0,
    first = true
  while (!stop.signal.aborted) {
    try {
      const data = await wx.post('getupdates', { get_updates_buf: jobs.cursor() }, stop.signal)
      jobs.ingest(data)
      writeFileSync(path + '/heartbeat', String(Date.now()))
      if (errors || first) console.log('poll ok')
      first = false
      errors = 0
      if (!data.msgs?.length) await delay(500)
    } catch (e) {
      if (stop.signal.aborted) break
      console.error('poll', reason(e))
      await delay(Math.min(60000, 1000 * 2 ** Math.min(errors++, 6)), undefined, {
        signal: stop.signal,
      }).catch(() => {})
    }
  }
}
console.log('listening')
try {
  await Promise.all([poll(), worker('capture'), worker('send')])
  jobs.close()
} catch (e) {
  console.error('worker stopped', reason(e))
  process.exit(1)
}
