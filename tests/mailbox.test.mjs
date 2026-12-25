import test from 'node:test'
import assert from 'node:assert/strict'
globalThis.location = new URL('http://127.0.0.1:8794/')
const {Mailbox,newKey,invite,parseInvite} = await import('../site/public/client/mailbox.js')

test('invites use an opaque fragment and recognisable origins',()=>{
  const key = newKey()
  assert.equal(key.length,32)
  assert.equal(parseInvite(invite(key)),key)
  assert.equal(parseInvite('echowsj://join/'+key),key)
  assert.equal(parseInvite('https://unrelated.invalid/#'+key),undefined)
  assert.equal(parseInvite('echowsj://join/'+key+'?spoof'),undefined)
})

test('mailbox retries preserve message ordering and reject wrong key or direction',async()=>{
  const key = newKey()
  let packet
  const received = []
  const host = new Mailbox(key,true,()=>{})
  const guest = new Mailbox(key,false,msg=>received.push(msg))
  const other = new Mailbox(newKey(),false,()=>{})
  const fetch = globalThis.fetch
  globalThis.fetch = async (_,opts)=>{
    const data = JSON.parse(opts.body)
    assert.equal(opts.body.includes(key),false)
    if(data.action === 'open') return Response.json({ok:true})
    if(data.payload) packet = data.payload
    return Response.json({paired:false})
  }
  try {
    for(const box of [host,guest,other]) {
      box.wake=()=>{}
      await box.open()
    }
    assert.equal(host.id,guest.id)
    host.send({description:'test offer'})
    await host.sync()
    await guest.read(packet)
    await guest.read(packet)
    host.send({candidate:'second'})
    await host.sync()
    assert.equal(packet.includes('second'),false)
    await guest.read(packet)
    assert.deepEqual(received,[{description:'test offer'},{candidate:'second'}])
    await assert.rejects(other.read(packet))
    await assert.rejects(host.read(packet))
  } finally { globalThis.fetch=fetch }
})
