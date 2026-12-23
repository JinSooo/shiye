import { DatabaseSync } from 'node:sqlite'
import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
export function reason(e) {
  const code = e.cause?.code || e.code
  if (/^[A-Z_]{2,40}$/.test(code)) return code
  return /^(wechat|notion) (code )?-?\d+$/.test(e.message) ? e.message : e.name
}

export function queue(file, wx, now = Date.now) {
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA locking_mode=EXCLUSIVE;
 BEGIN EXCLUSIVE;
 CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT);
 CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,phase TEXT,body BLOB,tries INTEGER,due INTEGER);
 COMMIT;`)
  const prefix = hash(wx.owner)
  const put = (k, v) => db.prepare('INSERT OR REPLACE INTO kv VALUES(?,?)').run(k, v)
  const get = (k) => db.prepare('SELECT v FROM kv WHERE k=?').get(k)?.v
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      fn()
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  function seal(id, obj) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', wx.queueKey, iv)
    cipher.setAAD(Buffer.from(id))
    const data = Buffer.concat([cipher.update(JSON.stringify(obj)), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), data])
  }
  function open(id, body) {
    const d = createDecipheriv('aes-256-gcm', wx.queueKey, body.subarray(0, 12))
    d.setAAD(Buffer.from(id))
    d.setAuthTag(body.subarray(12, 28))
    return JSON.parse(Buffer.concat([d.update(body.subarray(28)), d.final()]).toString())
  }
  for (const row of db
    .prepare("SELECT id,body,phase FROM jobs WHERE phase LIKE 'locked-%' AND id LIKE ?")
    .all(prefix + ':%')) {
    try {
      open(row.id, row.body)
    } catch {
      continue
    }
    db.prepare('UPDATE jobs SET phase=? WHERE id=?').run(row.phase.slice(7), row.id)
  }
  function ingest(data) {
    transaction(() => {
      for (const m of data.msgs ?? []) {
        if (m.message_type !== 1 || m.group_id || m.from_user_id !== wx.owner) continue
        const input = (m.item_list ?? [])
          .map((i) => i.text_item?.text)
          .filter(Boolean)
          .join('\n')
          .trim()
        const id =
          prefix +
          ':' +
          (m.message_id ||
            m.client_id ||
            m.seq ||
            hash(JSON.stringify([m.create_time_ms, input, m.context_token])))
        if (get(id)) continue
        const when = new Date(Number(m.create_time_ms) || now()).toISOString()
        const context = m.context_token
        const reply = get(id + ':reply')
        db.prepare('INSERT OR IGNORE INTO jobs VALUES(?,?,?,0,0)').run(
          id,
          reply ? 'send' : 'capture',
          seal(id, reply ? { context, reply } : { input, context, when }),
        )
      }
      if (data.get_updates_buf && get(prefix) !== data.get_updates_buf)
        put(prefix, data.get_updates_buf)
    })
  }
  const transition = (id, context, reply) =>
    db
      .prepare("UPDATE jobs SET phase='send',body=?,tries=0,due=0 WHERE id=?")
      .run(seal(id, { context, reply }), id)
  async function work(phase, capture?) {
    const job = db
      .prepare(
        'SELECT * FROM jobs WHERE phase=? AND due<=? AND id LIKE ? ORDER BY due,rowid LIMIT 1',
      )
      .get(phase, now(), prefix + ':%')
    if (!job) return false
    const { id, tries } = job
    let payload
    try {
      payload = open(id, job.body)
    } catch {
      // A rotated binding cannot decrypt old pending work. Preserve it for recovery.
      db.prepare('UPDATE jobs SET phase=? WHERE id=?').run('locked-' + phase, id)
      console.error('queue key changed; pending job locked')
      return true
    }
    const { input, when, context, reply } = payload
    try {
      if (phase === 'capture') {
        const stateKey = (k) => (k.startsWith('page:') ? prefix : id) + ':' + k
        const result = input
          ? await capture(
              input,
              when,
              (k, v) => put(stateKey(k), v),
              (k) => get(stateKey(k)),
            )
          : '请复制原文链接或直接发送文字。'
        transition(id, context, result)
      } else {
        await wx.post('sendmessage', {
          msg: {
            from_user_id: '',
            to_user_id: wx.owner,
            client_id: 'capture-' + hash(id).slice(0, 24),
            message_type: 2,
            message_state: 2,
            context_token: context,
            item_list: [{ type: 1, text_item: { text: reply } }],
          },
        })
        transaction(() => {
          put(id, 'ok')
          db.prepare('DELETE FROM jobs WHERE id=?').run(id)
        })
      }
      console.log(phase, 'ok')
    } catch (e) {
      console.error(phase, reason(e), 'attempt', tries + 1)
      if (phase === 'capture' && tries >= 2) {
        const message = get(id + ':partial')
          ? '正文未完整保存，请检查 Notion。'
          : get(id + ':article')
            ? '文章记录已存在，未能完整收录，请检查 Notion。'
            : '未能完整收录，请检查 Notion 后重发。'
        transition(id, context, message)
      } else {
        const next = phase === 'send' && tries >= 7 ? 'failed' : phase
        db.prepare('UPDATE jobs SET phase=?,tries=tries+1,due=? WHERE id=?').run(
          next,
          now() + Math.min(60000, 2000 * 2 ** tries),
          id,
        )
        if (next === 'failed') console.error('receipt failed')
      }
    }
    return true
  }
  return { ingest, work, cursor: () => get(prefix) || '', close: () => db.close() }
}
