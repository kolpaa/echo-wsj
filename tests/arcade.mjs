import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'

// Always start a fresh test room, even if ECHO_URL contains an invitation.
const origin=new URL(process.env.ECHO_URL||'https://187.52.41.145:8443').origin
const browser=await chromium.launch({channel:'chrome',args:[
  '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio'
]})
const errors=[]
async function enter(name,url=origin) {
  const p=await browser.newPage({viewport:{width:1280,height:820}})
  p.setDefaultTimeout(16000)
  p.on('pageerror',err=>errors.push(err.message))
  if (process.env.ECHO_LOCAL) await p.route(origin+'/**',route=>{
    const path=new URL(route.request().url()).pathname
    return path.startsWith('/api/')||path.startsWith('/rtc') ? route.continue()
      : route.fulfill({path:'build/client'+(path==='/'?'/index.html':path)})
  })
  await p.goto(url)
  await p.waitForSelector(url===origin?'#start svg':'#back')
  await p.fill('#name',name)
  await p.click('#start')
  await p.waitForSelector('#room .live')
  return p
}
const mode=(p,name)=>p.waitForSelector('#cabinet[data-mode="'+name+'"]')
const score=async p=>Number(await p.textContent('#gameScore'))

async function keyboard(p) {
  await p.keyboard.press('g')
  await mode(p,'ready')
  assert.ok(await p.isVisible('#upNext'))
  await p.waitForFunction(()=>{
    for (const query of ['#scrap','#shaft','#levers','.pressTitle img']) {
      const img=document.querySelector('#cabinet '+query)
      if (!img?.complete || !img.naturalWidth || !img.naturalHeight) return false
    }
    const mini=document.querySelector('#upNext')
    const pixels=mini.getContext('2d').getImageData(0,0,mini.width,mini.height).data
    let bright=0
    for(let i=0;i<pixels.length;i+=4) {
      if(pixels[i+3]>127 && Math.max(pixels[i],pixels[i+1],pixels[i+2])>145) bright++
    }
    return bright>32
  })
  assert.ok(await p.locator('.pressTitle img').evaluate(img=>img.currentSrc.endsWith('/press-title.webp')))
  await p.click('#boss')
  assert.ok(await p.locator('#gameStart:focus').count())
  await p.keyboard.press('Enter')
  await mode(p,'playing')
  // Count bright pixels in each cell against the dark shaft. Ignore vertical motion.
  const columns=()=>p.locator('#chute').evaluate(canvas=>{
    const {width,height}=canvas, unit=width/9, xs=[]
    const data=canvas.getContext('2d').getImageData(0,0,width,height).data
    for(let row=0;row<17;row++) for(let col=0;col<9;col++){
      let bright=0
      for(let y=0;y<unit;y++) for(let x=0;x<unit;x++){
        const i=((row*unit+y)*width+col*unit+x)*4
        if(data[i+3]>127 && Math.max(data[i],data[i+1],data[i+2])>145) bright++
      }
      if(bright>=unit*unit/32) xs.push(col)
    }
    return xs.sort()
  })
  const initial=await columns()
  assert.equal(initial.length,4)
  await p.keyboard.press('ArrowLeft')
  assert.deepEqual(await columns(),initial.map(x=>x-1))
  await p.keyboard.press('ArrowRight')
  assert.deepEqual(await columns(),initial)
  // A square can accept the keys without changing its appearance.
  for(const [key,move] of [['x','cw'],['z','ccw'],['ArrowUp','cw'],['z','ccw']]){
    await p.keyboard.down(key)
    try { await p.waitForSelector('[data-move="'+move+'"].held') }
    finally { await p.keyboard.up(key) }
    assert.equal(await p.locator('#gameButtons .held').count(),0)
    assert.equal((await columns()).length,4)
  }
  assert.deepEqual(await columns(),initial)
  await p.keyboard.press('p')
  await mode(p,'paused')
  await p.keyboard.press('Enter')
  await mode(p,'playing')
  await p.keyboard.press('p')
  await mode(p,'paused')
  await p.keyboard.press('Escape')
  await p.waitForSelector('#cabinet',{state:'hidden'})
  await p.keyboard.press('g')
  await mode(p,'paused')
}

async function drop(p) {
  await p.bringToFront()
  const before=await score(p)
  await p.click('#gameStart')
  await mode(p,'playing')
  await p.keyboard.down('ArrowDown')
  try {
    // At most 15 points for movement before a landing.
    await p.waitForFunction(n=>Number(document.querySelector('#gameScore').textContent)>n+15,before)
    const landed=await score(p)
    // Keep holding through the entry delay. The next piece must fall normally.
    await p.waitForTimeout(420)
    assert.equal(await score(p),landed)
  } finally { await p.keyboard.up('ArrowDown') }
}
const records=(p,mine,other,name)=>p.waitForFunction(([mine,other,name])=>{
  const list=document.querySelector('#standings')
  return Number(list.querySelector('li.mine .points')?.textContent)===mine &&
    [...list.querySelectorAll('li:not(.mine)')].some(li=>
      li.querySelector('.player').textContent.includes(name) && Number(li.querySelector('.points').textContent)===other)
},[mine,other,name],{polling:100})
async function people(p,name,points) {
  await p.bringToFront()
  await p.click('#people')
  await p.waitForSelector('#peoplePane')
  await p.waitForFunction(([name,points])=>[...document.querySelectorAll('#participants .person')].some(row=>
    row.textContent.includes(name) && Number(row.querySelector('.record')?.textContent)===points),[name,points])
}

let host,guest
try {
  host=await enter('Вера')
  await host.waitForSelector('#address')
  const invite=await host.inputValue('#address')
  assert.equal(new URL(invite).origin,origin)
  assert.match(new URL(invite).hash,/^#[\w-]{32}$/)
  await keyboard(host)
  await drop(host)
  await host.click('#gamePause')
  await mode(host,'paused')
  const first=await score(host)
  assert.ok(first>0)
  guest=await enter('Семён',invite)
  await people(guest,'Вера',first)
  await guest.click('#arcade')
  await mode(guest,'ready')
  await guest.setViewportSize({width:390,height:844})
  await guest.waitForFunction(()=>{
    const img=document.querySelector('.pressTitle img')
    return img.currentSrc.endsWith('/ink-junk.png') && img.naturalWidth===310
  })
  await guest.waitForFunction(n=>Number(document.querySelector('#standings li:not(.mine) .points')?.textContent)===n,first)
  await drop(host)
  await host.click('#gameClose')
  await host.waitForSelector('#cabinet',{state:'hidden'})
  await host.click('#arcade')
  await mode(host,'paused')
  const best=await score(host)
  assert.ok(best>first)
  await drop(guest)
  await guest.setViewportSize({width:1280,height:820})
  await guest.click('#chat')
  await guest.waitForSelector('#chatPane')
  await guest.keyboard.type('gpxz')
  assert.equal(await guest.inputValue('#message'),'gpxz')
  await guest.click('#arcade')
  await mode(guest,'paused')
  const second=await score(guest)
  assert.ok(second>0)
  await Promise.all([records(host,best,second,'Семён'),records(guest,second,best,'Вера')])
  await people(host,'Семён',second)
  assert.deepEqual(errors,[])
  console.log('OK: keyboard, late join, live records in both directions, pause, minimize and chat')
} finally {
  try {
    if (await host?.isVisible('#room')) {
      await host.click('#hangup')
      if (await host.isVisible('#confirm #yes')) await host.click('#confirm #yes')
      await Promise.all([host,guest].filter(Boolean).map(p=>p.waitForSelector('#lobby')))
    }
  } finally { await browser.close() }
}
