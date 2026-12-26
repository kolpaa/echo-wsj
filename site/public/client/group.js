export const server = 'https://187.52.41.145:8443'
export const site = 'https://echo-wsj.noisy-lemon-6158.chatgpt.site'
const web = location.protocol !== 'file:'
export const origin = web && [server,site].includes(location.origin) ? location.origin : server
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

export const randomKey = ()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replaceAll('+','-').replaceAll('/','_')
const errors = {
  expired:'Срок приглашения истёк или звонок завершён.',
  locked:'Организатор закрыл вход в звонок.',
  full:'Все 12 мест заняты. Попробуйте позже.',
  forbidden:'У вас нет доступа к этому действию.',
  busy:'Сервер занят. Попробуйте чуть позже.',
  unavailable:'Сервер звонков временно недоступен.',
  invalid:'Проверьте имя и приглашение.',
}

export class Group {
  constructor(key) {
    this.creating = !key
    this.key = key || randomKey()
    this.token = randomKey()
  }
  async open(name, avatar) {
    const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode('echo-group:'+this.key))
    this.id = Array.from(new Uint8Array(hash), x=>x.toString(16).padStart(2,'0')).join('')
    const saved = sessionStorage.getItem('echo.room.'+this.id)
    if (valid.test(saved || '')) this.token = saved
    const response = await this.request(this.creating ? 'create' : 'join',{name,avatar})
    // Session storage is scoped to a tab. A reload can rejoin as the organiser.
    sessionStorage.setItem('echo.room.'+this.id,this.token)
    this.me = response.identity
    this.host = response.host
    this.locked = response.locked
    this.limit = response.limit
    return {...response,url:server.replace('https:','wss:')}
  }
  async request(action, fields={}) {
    const body = {id:this.id,token:this.token,action,...fields}
    let result
    try {
      if (window.echoWSJ) result = await window.echoWSJ.room(body)
      else {
        const response = await fetch(server+'/api/room',{method:'POST',
          headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
          keepalive:action==='leave',signal:AbortSignal.timeout(12000)})
        result = await response.json()
      }
    } catch { throw Error('Нет связи с сервером звонков. Проверьте подключение к интернету.') }
    if (result?.error) {
      const error = Error(errors[result.error] || errors.unavailable)
      error.code = result.error
      throw error
    }
    return result
  }
}
