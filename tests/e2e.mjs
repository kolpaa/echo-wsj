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
  page.setDefaultTimeout(25000)
  page.on('pageerror',e=>{ console.log('Page error',e.message); failures.push(e.message) })
  page.on('response', r=>{if (r.status()>=400) console.log(r.status(),new URL(r.url()).pathname)})
  await page.addInitScript(relay=>{
    const Native = window.RTCPeerConnection
    window.RTCPeerConnection = class extends Native {
      constructor(config) {
        super(relay ? {...config,iceTransportPolicy:'relay'} : config)
        window.testConnection = this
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
const a = await tab(1060,700)
const b = await tab(1260,820)
try {
  await a.goto(origin)
  await a.waitForSelector('#start svg')
  await a.screenshot({path:'build/home.png'})
  await a.click('.top [data-settings]')
  await a.click('#testMic')
  await a.waitForSelector('#meter')
  await a.screenshot({path:'build/settings.png'})
  await a.click('#settings .primary')
  await a.click('#start')
  await a.waitForSelector('#copy')
  await a.screenshot({path:'build/waiting.png'})
  const url = await a.inputValue('#address')
  assert.match(new URL(url).hash,/^#[\w-]{32}$/)
  await b.goto(url)
  await b.waitForSelector('#back')
  await b.screenshot({path:'build/join.png'})
  await b.click('#start')
  await Promise.all([a,b].map(p=>p.waitForSelector('.live')))
  await a.waitForFunction(()=>document.querySelector('#voice').srcObject?.getAudioTracks()[0]?.muted===false)
  const pair = await a.evaluate(async()=>{
    const report = await window.testConnection.getStats()
    const transport = [...report.values()].find(r=>r.type==='transport' && r.selectedCandidatePairId)
    const pair = report.get(transport.selectedCandidatePairId)
    return [report.get(pair.localCandidateId).candidateType,report.get(pair.remoteCandidateId).candidateType]
  })
  console.log('Connected with WebRTC, synthetic microphone, two contexts',pair)
  if (relay) assert.deepEqual(pair,['relay','relay'])
  await a.click('#room [data-mic]')
  await b.waitForFunction(()=>document.querySelector('#connection').textContent.includes('без микрофона'))
  await a.click('#room [data-mic]')
  await b.waitForFunction(()=>document.querySelector('#connection').textContent.includes('На связи'))
  await a.click('#share')
  await b.waitForFunction(()=>document.querySelector('#screen').videoWidth>0)
  await b.screenshot({path:'build/movie.png'})
  const streams = await Promise.all([a,b].map(p=>p.evaluate(()=>{
    const el = document.getElementById('screen')
    return [el.muted,el.srcObject.getAudioTracks().length]
  })))
  assert.deepEqual(streams,[[true,0],[false,1]])
  await b.click('#expand')
  await b.waitForSelector('.cinema')
  await b.keyboard.press('Escape')
  await a.click('#share')
  await b.waitForSelector('#screen',{state:'hidden'})
  await b.click('#share')
  await a.waitForFunction(()=>document.querySelector('#screen').videoWidth>0)
  await b.click('#hangup')
  await a.waitForSelector('#lobby')
  await b.setViewportSize({width:390,height:844})
  await b.screenshot({path:'build/mobile.png'})
  assert.deepEqual(failures,[])
  console.log('Passed: invite, mic state, stereo track, muted preview, movie playback, fullscreen, presenter swap, hangup')
} catch(error) {
  for (const p of [a,b]) console.log((await p.locator('body').innerText()).slice(-400))
  throw error
} finally {
  await browser.close()
}
