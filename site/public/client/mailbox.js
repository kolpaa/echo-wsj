const text = new TextEncoder()
const decode = new TextDecoder()
export const site = 'https://echo-wsj.noisy-lemon-6158.chatgpt.site'
export const server = 'https://187.52.41.145:8443'
export const local = location.protocol === 'file:'
export const origin = local ? server : location.origin
export const invite = key => origin + '/#' + key
const valid = /^[\w-]{32}$/
export function parseInvite(raw) {
  const value = raw.trim()
  if (valid.test(value)) return value
  const deep = /^echowsj:\/\/join\/([\w-]{32})$/.exec(value)
  if (deep) return deep[1]
  try {
    const url = new URL(value)
    const key = url.hash.slice(1)
    if ([site, server, origin].includes(url.origin) && valid.test(key)) return key
  } catch { /* still editing */ }
}
const random = size => crypto.getRandomValues(new Uint8Array(size))
const b64 = bytes => btoa(String.fromCharCode(...bytes))
export const newKey = () => b64(random(24)).replaceAll('+','-').replaceAll('/','_')
async function post(body) {
  if (local) return window.echoWSJ.signal(body)
  const response = await fetch((origin === site ? server : '')+'/api/signal', {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify(body), keepalive: body.action === 'end', signal: AbortSignal.timeout(10000)
  })
  return response.json()
}

const reasons = {
  expired: 'Звонок завершён или ссылка устарела. Попросите новое приглашение.',
  full: 'В этом звонке уже двое. Попросите новую ссылку.',
  busy: 'Слишком много звонков. Попробуйте через пару минут.',
  invalid: 'Не удалось прочитать приглашение.',
}
export class Mailbox {
  constructor(key, host, receive, paired, error) {
    Object.assign(this, {key, host, receive, paired, error, token:newKey()})
    this.pending = []
    this.sent = this.seen = 0
    this.retry = 0
  }

  async open() {
    // Link capability stays in the URL fragment. The server sees a one-way
    // room identifier, independent slot tokens and opaque encrypted envelopes.
    const hash = prefix => crypto.subtle.digest('SHA-256',text.encode(prefix + this.key))
    const id = new Uint8Array(await hash('echo-room:'))
    this.id = Array.from(id, b=>b.toString(16).padStart(2,'0')).join('')
    this.secret = await crypto.subtle.importKey('raw',await hash('echo-key:'),'AES-GCM',false,['encrypt','decrypt'])
    if (this.closed) return
    const response = await post(this.body('open'))
    if (response.error) throw Error(reasons[response.error] || 'Ошибка соединения')
    if (this.closed) return this.erase()
    this.ready = true
    this.wake(50)
  }

  body(action) {
    return {action, id:this.id, host:this.host, token:this.token}
  }

  async seal(messages) {
    const iv = random(12)
    const algorithm = {name:'AES-GCM', iv, additionalData:text.encode(String(this.host))}
    const data = await crypto.subtle.encrypt(algorithm,this.secret,text.encode(JSON.stringify(messages)))
    return b64(new Uint8Array([...iv,...new Uint8Array(data)]))
  }

  async read(packet) {
    if (!packet || packet === this.last || this.closed) return
    const bytes = Uint8Array.from(atob(packet), c=>c.charCodeAt(0))
    const algorithm = {name:'AES-GCM',iv:bytes.slice(0,12),additionalData:text.encode(String(!this.host))}
    const plain = await crypto.subtle.decrypt(algorithm,this.secret,bytes.slice(12))
    const messages = JSON.parse(decode.decode(plain))
    if (!Array.isArray(messages)) throw Error()
    while (!this.closed && this.seen < messages.length) await this.receive(messages[this.seen++])
    this.last = packet
  }

  send(message) {
    if (this.closed) return
    this.pending.push(message)
    if (!this.busy && this.ready) this.wake(65)
  }

  wake(delay) {
    clearTimeout(this.timer)
    if (!this.closed) this.timer = setTimeout(()=>this.sync(),delay)
  }

  async sync() {
    this.busy = true
    const count = this.pending.length
    const body = this.body('sync')
    if (count > this.sent) body.payload = await this.seal(this.pending.slice())
    if (!this.hasPeer) body.ice = true
    let response
    try {
      response = await post(body)
      this.retry = 0
    } catch {
      this.busy = false
      if (++this.retry > 5 && !this.closed) this.error('Сервер не отвечает. Проверьте подключение к интернету.')
      else this.wake(1000 * this.retry)
      return
    }
    if (this.closed) return
    if (response.error) return this.error(reasons[response.error] || 'Ошибка соединения')
    this.sent = count
    if (response.paired && !this.hasPeer) {
      this.hasPeer = true
      try { await this.paired(response.iceServers) }
      catch { if (!this.closed) this.error('Не удалось начать звонок. Проверьте сеть.') }
    }
    try { await this.read(response.payload) }
    catch { if (!this.closed) this.error('Не удалось согласовать звонок. Создайте новый.') }
    this.busy = false
    this.wake(this.sent < this.pending.length ? 40 : this.hasPeer ? 450 : 1600)
  }

  erase() { post(this.body('end')).catch(()=>{}) }
  close(remove = true) {
    if (this.closed) return
    clearTimeout(this.timer)
    this.closed = true
    if (this.ready && remove) this.erase()
  }
}
