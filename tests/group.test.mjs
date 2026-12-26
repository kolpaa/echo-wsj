import {test} from 'node:test'
import assert from 'node:assert/strict'
globalThis.location=new URL('file:///Echo.app/index.html')
const {Group,invite,parseInvite,randomKey,site,server}=await import('../site/public/client/group.js')

test('a guest accepts the two public origins, raw key and app protocol only',()=>{
  const key=randomKey()
  assert.match(key,/^[\w-]{32}$/)
  for(const url of [invite(key),key,site+'/#'+key,server+'/#'+key,'echowsj://join/'+key]) {
    assert.equal(parseInvite(' '+url+' '),key)
  }
  for(const url of [site+'.example/#'+key,'http://187.52.41.145:8443/#'+key,key+'!',key.slice(1)]) {
    assert.equal(parseInvite(url),undefined)
  }
})

test('the room API sees an opaque id, not the invitation, and the same session resumes',async()=>{
  const sessions=new Map(), requests=[]
  globalThis.sessionStorage={getItem:k=>sessions.get(k),setItem:(k,v)=>sessions.set(k,v)}
  globalThis.window={echoWSJ:{room:async request=>{
    requests.push(request)
    return request.action==='remove'?{error:'forbidden'}:{identity:'me',limit:12,host:true}
  }}}
  const host=new Group()
  const info=await host.open('Аня',4)
  assert.equal(info.url,server.replace('https:','wss:'))
  assert.match(requests[0].id,/^[a-f0-9]{64}$/)
  assert.equal(requests[0].action,'create')
  assert.ok(!JSON.stringify(requests).includes(host.key))
  assert.equal(host.me,'me')
  const resumed=new Group(host.key)
  await resumed.open('Аня',4)
  assert.equal(requests[1].action,'join')
  assert.equal(requests[1].token,host.token)
  sessions.clear()
  const guest=new Group(host.key)
  await guest.open('Гость',0)
  assert.equal(guest.id,host.id)
  assert.notEqual(guest.token,host.token)
  await assert.rejects(guest.request('remove',{target:'me'}),{code:'forbidden'})
})
