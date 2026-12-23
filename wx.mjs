import QRCode from 'qrcode'
import { execFileSync } from 'node:child_process'
import { randomBytes, hkdfSync } from 'node:crypto'
const base = 'https://ilinkai.weixin.qq.com'
const headers = { 'iLink-App-Id': 'bot', 'iLink-App-ClientVersion': String(0x02040a) }
const service = 'io.github.shiye.capture'
export function key(name) {
  if (process.env[name]) return process.env[name].trim()
  if (process.platform !== 'darwin') throw Error('missing ' + name)
  const result = execFileSync(
    '/usr/bin/security',
    ['find-generic-password', '-a', name, '-s', service, '-w'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )
  return Buffer.from(result.trim(), 'base64').toString()
}
export function storeKey(name, value) {
  if (!['NOTION_TOKEN', 'WECHAT_SESSION'].includes(name)) throw Error('invalid key')
  const encoded = Buffer.from(value).toString('base64')
  execFileSync('/usr/bin/security', ['-i'], {
    input: 'add-generic-password -U -s ' + service + ' -a ' + name + ' -w ' + encoded + '\n',
    stdio: ['pipe', 'ignore', 'pipe'],
  })
  if (key(name) !== value) throw Error('keychain failed')
}
function valid(url) {
  const u = new URL(url)
  if (u.protocol !== 'https:' || !u.hostname.endsWith('.weixin.qq.com')) throw Error('invalid host')
  return u.origin
}
export async function login() {
  const get = async (url) => {
    let r = await fetch(url, { headers, signal: AbortSignal.timeout(40000), redirect: 'error' })
    if (!r.ok) throw Error('login HTTP ' + r.status)
    return r.json()
  }
  const qr = await get(base + '/ilink/bot/get_bot_qrcode?bot_type=3')
  if (!qr.qrcode_img_content) throw Error('no QR')
  console.error('请用本人微信扫码。若提示替换已有机器人，请取消。')
  console.error(await QRCode.toString(qr.qrcode_img_content, { type: 'terminal', small: true }))
  let host = base
  const deadline = Date.now() + 180000
  while (Date.now() < deadline) {
    const d = await get(
      host + '/ilink/bot/get_qrcode_status?qrcode=' + encodeURIComponent(qr.qrcode),
    ).catch((e) => {
      if (e.name === 'TimeoutError') return { status: 'wait' }
      throw e
    })
    if (d.status === 'wait' || d.status === 'scaned') {
      await new Promise((r) => setTimeout(r, 1000))
      continue
    }
    if (d.status === 'scaned_but_redirect') {
      host = valid('https://' + d.redirect_host)
      continue
    }
    if (d.status !== 'confirmed' || !d.bot_token || !d.ilink_user_id)
      throw Error('binding incomplete: ' + String(d.status).slice(0, 24))
    const value = Buffer.from(
      JSON.stringify({
        token: d.bot_token,
        owner: d.ilink_user_id,
        host: valid(d.baseurl || host),
      }),
    ).toString('base64')
    return value
  }
  throw Error('QR expired')
}
export function client() {
  let token, owner, host
  try {
    const session = JSON.parse(Buffer.from(key('WECHAT_SESSION'), 'base64'))
    token = session.token
    owner = session.owner
    host = valid(session.host)
    if (![token, owner].every((s) => typeof s === 'string' && s.trim())) throw Error()
  } catch {
    throw Error('WeChat binding missing or invalid')
  }
  const queueKey = Buffer.from(hkdfSync('sha256', token, owner, 'shiye/queue/v1', 32))
  return {
    owner,
    queueKey,
    async post(endpoint, body, signal) {
      const timeout = AbortSignal.timeout(endpoint === 'getupdates' ? 42000 : 15000)
      const r = await fetch(valid(host) + '/ilink/bot/' + endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          AuthorizationType: 'ilink_bot_token',
          Authorization: 'Bearer ' + token,
          'X-WECHAT-UIN': Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64'),
        },
        body: JSON.stringify({
          ...body,
          base_info: { channel_version: '2.4.10', bot_agent: 'shiye/1.0' },
        }),
      })
      if (!r.ok) throw Error('wechat ' + r.status)
      const raw = await r.text()
      if (!raw && endpoint === 'getupdates') throw Error('empty poll')
      const d = raw
        ? JSON.parse(raw, (k, v, c) =>
            (k === 'message_id' || k === 'seq') && typeof v === 'number' ? c.source : v,
          )
        : {}
      if (d.ret || d.errcode) throw Error('wechat code ' + Number(d.errcode || d.ret))
      return d
    },
  }
}
