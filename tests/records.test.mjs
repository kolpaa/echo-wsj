import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Records} from '../site/public/client/records.js'

const people=[{id:'me',local:true},{id:'bob'},{id:'alice'}]
function room(){
  const sent=[],painted=[]
  const records=new Records('me',async packet=>sent.push(packet),(...entry)=>painted.push(entry))
  records.update(people)
  return {records,sent,painted}
}

test('only the sending peer can raise its own score in this call',()=>{
  const {records,painted}=room()
  const announce=(score,id='bob')=>records.receive({type:'junkBest',score,id:'alice'},id)
  for(const n of [null,'9',NaN,Infinity,-5,0,9.3,1e15,{},true])announce(n)
  announce(8,'outsider')
  announce(9,'me')
  records.receive({type:'chat',score:40},'bob')
  assert.deepEqual(painted,[])
  announce(60)
  announce(54)
  announce(60)
  announce(72)
  assert.deepEqual(painted,[['bob',60],['bob',72]])
  assert.equal(records.best.size,1)
  records.update(people.slice(0,1))
  announce(80)
  assert.equal(records.best.size,0)
  records.destroy()
})

test('coalesce score changes, sync on join and reconnect, cancel on exit',async()=>{
  const {records,sent}=room()
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  records.update(people.slice(0,1))
  records.record('me',10)
  records.update(people)
  records.record('me',42)
  records.record('me',15)
  await wait(390)
  const best={type:'junkBest',score:42}
  assert.deepEqual(sent,[best])
  records.sync()
  await wait(880)
  assert.deepEqual(sent,[best,{type:'junkAsk'},best])
  records.receive({type:'junkAsk'},'bob')
  records.receive({type:'junkAsk'},'alice')
  await wait(390)
  assert.deepEqual(sent.slice(3),[best])
  records.record('me',124)
  records.destroy()
  await wait(380)
  assert.equal(sent.length,4)
  assert.equal(records.best.size,0)
})
