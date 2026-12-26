import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'

const origin = process.env.ECHO_URL || 'https://187.52.41.145:8443'
const relay = process.env.ECHO_RELAY_ONLY === '1'
const browser = await chromium.launch({channel:'chrome', args:[
  '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio'
]})
mkdirSync('build',{recursive:true})
const failures = []
async function tab(width,height) {
  const page = await browser.newPage({viewport:{width,height}})
  page.setDefaultTimeout(16000)
  if (process.env.ECHO_LOCAL) await page.route(origin+'/**',route=>{
    const path = new URL(route.request().url()).pathname
    return path.startsWith('/api/')||path.startsWith('/rtc') ? route.continue()
      : route.fulfill({path:'build/client'+(path==='/'?'/index.html':path)})
  })
  page.on('pageerror',e=>{ console.log('Page error',e.message); failures.push(e.message) })
  page.on('response', r=>{if (r.status()>=400) console.log(r.status(),new URL(r.url()).pathname)})
  await page.addInitScript(relay=>{
    const Native = window.RTCPeerConnection
    window.RTCPeerConnection = class extends Native {
      constructor(config) {
        super(relay ? {...config,iceTransportPolicy:'relay'} : config)
        window.testConnection = this
      }
      setConfiguration(config) {
        return super.setConfiguration(relay ? {...config,iceTransportPolicy:'relay'} : config)
      }
    }
    navigator.mediaDevices.getDisplayMedia = async()=>{
      const canvas = document.createElement('canvas')
      canvas.width=1280
      canvas.height=720
      const g = canvas.getContext('2d')
      setInterval(()=>{
        g.fillStyle='hsl('+(Date.now()/20 % 360)+' 65% 38%)'
        g.fillRect(0,0,1280,720)
        g.fillStyle='white'
        g.font='64px sans-serif'
        g.fillText('Echo WSJ  •  '+Math.round(performance.now()),240,360)
      },40)
      const stream = canvas.captureStream(25)
      const video = stream.getVideoTracks()[0]
      video.applyConstraints = async()=>{}
      const settings = video.getSettings.bind(video)
      video.getSettings = ()=>({...settings(),displaySurface:'browser'})
      const ctx = new AudioContext()
      const dest = ctx.createMediaStreamDestination()
      const osc = ctx.createOscillator()
      osc.connect(dest)
      osc.start()
      stream.addTrack(dest.stream.getAudioTracks()[0])
      return stream
    }
  },relay)
  return page
}
const a=await tab(1100,740), b=await tab(1260,820), c=await tab(390,844)
const pages=[a,b,c]
const snap=(p,file)=>p.screenshot({path:'build/'+file+'.png'})
const waitCount=(p,count)=>p.waitForFunction(count=>{
  const n=selector=>document.querySelectorAll(selector).length
  return n('#tiles .tile')===count && n('#participants .person')===count &&
    n('#individual input')===Math.max(0,count-1) && n('#audioPlayers audio')===Math.max(0,count-1)
},count)
const remote='#tiles .tile:not(.local)'
const range=(p,selector,value)=>p.locator(selector).first().evaluate((el,n)=>{
  el.value=n
  el.dispatchEvent(new Event('input',{bubbles:true}))
},value)
async function enter(p,name,avatar=0) {
  await p.fill('#name',name)
  for(let i=0;i<avatar;i++) await p.click('#next')
  await p.click('#start')
  await p.waitForSelector('#room .live')
}
async function present(p,to) {
  await p.click('#share')
  await p.selectOption('#shareQuality','720')
  await p.click('#publish')
  await to.waitForFunction(()=>{
    const screen=document.querySelector('#screen')
    return screen.videoWidth>0 && screen.srcObject?.getAudioTracks()[0]?.muted===false
  })
  const streams=await Promise.all([p,to].map(w=>w.evaluate(()=>{
    const el=document.querySelector('#screen')
    return [el.muted,el.srcObject.getAudioTracks().length]
  })))
  assert.deepEqual(streams,[[true,0],[false,1]])
}
try {
  await a.goto(origin)
  await a.waitForSelector('#start svg')
  await a.evaluate(()=>document.fonts.ready)
  await snap(a,'home')
  await a.click('#lobby [data-settings]')
  await a.click('#testMic')
  await a.waitForSelector('#meter')
  await snap(a,'settings')
  await a.click('#settings .done')
  await enter(a,'Илья')
  await a.waitForSelector('#address')
  await snap(a,'waiting')
  const url=await a.inputValue('#address')
  assert.match(new URL(url).hash,/^#[\w-]{32}$/)
  await b.goto(url)
  await b.waitForSelector('#back')
  await b.click('#lobby [data-theme]')
  await snap(b,'join')
  await enter(b,'Женя',1)
  await a.waitForFunction(()=>document.querySelector('#audioPlayers audio')?.srcObject?.getAudioTracks()[0]?.muted===false)
  if (relay) {
    const local=await a.evaluate(async()=>{
      const report=await window.testConnection.getStats()
      const transport=[...report.values()].find(r=>r.type==='transport' && r.selectedCandidatePairId)
      const pair=report.get(transport.selectedCandidatePairId)
      const local=report.get(pair.localCandidateId)
      return [local.candidateType,local.relayProtocol,window.testConnection.getConfiguration().iceTransportPolicy]
    })
    console.log('ICE candidate, protocol, policy',local)
    assert.equal(local[0],'relay')
  }
  await a.click('#room [data-mic]')
  await b.waitForSelector(remote+'.muted')
  await a.click('#room [data-mic]')
  await b.waitForSelector(remote+':not(.muted)')
  await a.click('#room [data-settings]')
  await a.check('#ptt')
  await a.click('#settings .done')
  await b.waitForSelector(remote+'.muted')
  await a.click('#room [data-mic]')
  assert.equal(await a.evaluate(()=>localStorage['echo.ptt']),'true')
  await a.keyboard.down('Space')
  await b.waitForSelector(remote+':not(.muted)')
  await a.keyboard.up('Space')
  await b.waitForSelector(remote+'.muted')
  await a.click('#room [data-settings]')
  await a.uncheck('#ptt')
  await a.click('#settings .done')
  await a.click('#room [data-mic]')
  await b.waitForSelector(remote+':not(.muted)')
  await a.click('#room [data-camera]')
  await b.waitForFunction(()=>document.querySelector('#tiles .tile:not(.local) video')?.videoWidth>0)
  await b.hover(remote)
  await b.click(remote+' .pin')
  await b.waitForSelector('#stage.focused')
  await b.hover(remote)
  await b.click(remote+' .pin')
  await a.evaluate(()=>{
    const real=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia=async options=>{
      if (options.video) {
        await new Promise(resolve=>window.releaseCamera=resolve)
        window.lateTrack=(await real(options)).getVideoTracks()[0]
        return new MediaStream([window.lateTrack])
      }
      return real(options)
    }
    document.querySelector('#camera').dispatchEvent(new Event('change'))
  })
  await a.click('#room [data-camera]')
  await a.evaluate(()=>window.releaseCamera())
  await a.waitForFunction(()=>window.lateTrack?.readyState==='ended')
  await b.waitForSelector(remote+' video',{state:'hidden'})
  console.log('Voice, push to talk, mute, camera cancellation, pin OK')
  await c.goto(url)
  await c.waitForSelector('#back')
  await snap(c,'mobile')
  await enter(c,'Аня',4)
  await Promise.all(pages.map(p=>waitCount(p,3)))
  await snap(c,'mobile-call')
  await a.click('#chat')
  const text='Начинаем?'
  await a.fill('#message',text)
  await a.press('#message','Enter')
  await b.waitForSelector('#unread')
  await b.click('#chat')
  await b.getByText(text,{exact:true}).waitFor()
  await b.fill('#message','Все здесь, включай!')
  await b.press('#message','Enter')
  await a.locator('.message').nth(1).waitFor()
  await snap(a,'chat')
  await snap(b,'chat-night')
  await b.click('#react')
  await b.locator('#stickers button').first().click()
  await c.waitForSelector('#reactions b')
  await b.click('#mix')
  await range(b,'#individual input',30)
  await range(b,'#gainVoice',60)
  await range(b,'#gainMovie',45)
  const vols=await b.locator('#audioPlayers audio').evaluateAll(nodes=>nodes.map(el=>el.volume))
  assert.deepEqual(vols,[0.18,0.6])
  await snap(b,'volume')
  await b.click('#deafen')
  assert.equal(await b.locator('#audioPlayers audio').evaluateAll(nodes=>nodes.every(el=>el.muted)),true)
  await b.click('#deafen')
  await a.click('#people')
  await a.click('#lock')
  await a.waitForSelector('#lock:has-text("Открыть вход")')
  await snap(a,'people')
  await a.click('#lock')
  await a.waitForSelector('#lock:has-text("Закрыть вход")')
  await a.click('#hidePanel')
  console.log('Chat, reaction, mix, deafen and room lock OK')
  await present(a,b)
  await c.waitForFunction(()=>document.querySelector('#screen').videoWidth>0)
  await snap(c,'mobile-film')
  assert.equal(await b.locator('#screen').evaluate(v=>v.volume),0.45)
  await snap(b,'movie')
  await a.hover('#screen')
  await a.click('#filmQuality')
  await a.selectOption('#quality','540')
  await a.waitForFunction(()=>localStorage['echo.quality']==='540')
  await snap(a,'visual')
  await a.click('#settings .done')
  await b.click('#hidePanel')
  await b.hover('#screen')
  await b.click('#expand')
  await b.waitForSelector('.cinema')
  await b.keyboard.press('Escape')
  await b.waitForSelector('.cinema',{state:'detached'})
  await a.click('#share')
  await b.waitForSelector('#screen',{state:'hidden'})
  await present(b,a)
  await b.click('#share')
  await a.waitForSelector('#screen',{state:'hidden'})
  console.log('Screen audio, muted preview, quality, fullscreen and swap OK')
  await c.click('#hangup')
  await Promise.all([waitCount(c,0),waitCount(a,2),waitCount(b,2)])
  await c.goto(url)
  await enter(c,'Аня')
  await waitCount(b,3)
  await a.click('#hangup')
  await a.click('#confirm #yes')
  await Promise.all(pages.map(p=>p.waitForSelector('#lobby')))
  await Promise.all(pages.map(p=>waitCount(p,0)))
  assert.deepEqual(failures,[])
  console.log('Leave, rejoin and host end OK')
} catch(error) {
  for (const [i,p] of pages.entries()) {
    await snap(p,'error-'+i)
    console.log((await p.locator('body').innerText()).slice(-350).replace(/#[\w-]{32}/g,'#…'))
  }
  throw error
} finally {
  await browser.close()
}
