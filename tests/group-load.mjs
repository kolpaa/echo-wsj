// Explicit, bounded live integration test. Never runs as part of npm test.
// node tests/group-load.mjs [https://your-echo-origin]
// A blank intercepted page keeps invite credentials and JWTs in memory.
// All 12 LiveKit clients share one Chrome process. No screen or mic access.
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { fileURLToPath } from 'node:url'

const origin = new URL(process.argv[2] ?? 'https://187.52.41.145:8443').origin
if (!origin.startsWith('https://')) throw Error('A secure Echo origin is required')
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../site/public/client/conference.js', import.meta.url))],
  bundle: true, format: 'iife', globalName: 'Echo', write: false,
})
const browser = await chromium.launch({
  channel: 'chrome', args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'],
})
try {
  const page = await browser.newPage({serviceWorkers:'block'})
  if (process.env.ECHO_RELAY_ONLY==='1') await page.addInitScript(()=>{
    window.relays=[]
    window.RTCPeerConnection=class extends window.RTCPeerConnection {
      constructor(config) {
        super({...config,iceTransportPolicy:'relay'})
        window.relays.push(this)
      }
      setConfiguration(config) {
        return super.setConfiguration({...config,iceTransportPolicy:'relay'})
      }
    }
  })
  const url = origin + '/__echo_group_test__'
  await page.route(url, route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  const result = await page.evaluate(async () => {
    const start = performance.now()
    const elapsed = () => Math.round(performance.now()-start)
    const sleep = ms=>new Promise(resolve=>setTimeout(resolve,ms))
    const require = ok=>{ if (!ok) throw Error() }
    const wait = async (condition,timeout=9000)=>{
      const end = performance.now()+timeout
      while (performance.now()<end) {
        if (await condition()) return
        await sleep(180)
      }
      throw Error()
    }
    const id = Array.from(crypto.getRandomValues(new Uint8Array(32)),
      n=>n.toString(16).padStart(2,'0')).join('')
    const participants = Array.from({length:13},(_,i)=>({
      id, token:crypto.randomUUID().replaceAll('-',''), name:'Test '+(i+1), avatar:i%8,
    }))
    let step = 'create'
    const metrics = {}
    async function api(i,action,options={},expectedError) {
      const response = await fetch('/api/room',{
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...participants[i],action,...options}), signal:AbortSignal.timeout(6000),
      })
      const json = await response.json()
      if (expectedError) require(!response.ok && json.error===expectedError)
      else if (!response.ok || json.error) {
        metrics.unexpectedStatus = response.status
        throw Error()
      }
      return json
    }
    const clients = []
    const media = []
    let audio, timer, created=false, ended=false
    const text='Проверка чата • 12'
    const stats = async guest=>{
      const sender = guest.call.room.remoteParticipants.get(clients[0].identity)
      const rows = {}
      for (const [source,kind] of [['screen_share','video'],['screen_share_audio','audio']]) {
        const track = sender?.getTrackPublication(source)?.track
        const report = await track?.getRTCStatsReport()
        rows[kind]=report && [...report.values()].find(row=>row.type==='inbound-rtp' && row.kind===kind)
      }
      return rows
    }
    try {
      for (let i=0;i<12;i++) {
        step='authorize '+(i+1)
        const access = await api(i,i===0?'create':'join')
        if (i===0) created=true
        require(access.limit===12 && access.host===(i===0))
        const client = {identity:access.identity}
        client.call = new Echo.Conference({
          onPeople:people=>{client.people=people},
          onMessage:(message,sender)=>{
            if (message.type==='chat' && message.text===text && sender===clients[0].identity) client.read=true
          },
          onState:(state,reason)=>{client.state=state; client.reason=reason},
        })
        clients.push(client)
        step='connect '+(i+1)
        await client.call.connect({url:location.origin.replace('https:','wss:'),jwt:access.jwt,iceServers:access.iceServers})
        require(client.call.room.localParticipant.identity===access.identity)
        if (i===0) {
          step='lock and unlock'
          await api(0,'lock')
          await api(1,'join',{},'locked')
          await api(0,'unlock')
          metrics.lock=true
        }
        // Keep handshake rate low, and leave plenty of time for orderly cleanup.
        require(elapsed()<100000)
        await sleep(180)
      }
      step='presence'
      await wait(()=>clients.every(c=>c.people?.length===12 && c.state==='connected'))
      metrics.connected=clients.length
      metrics.joinMs=elapsed()
      if (window.relays) {
        step='confirm TURN paths'
        metrics.relayed=0
        for(const peer of window.relays) {
          const report=await peer.getStats()
          const transport=[...report.values()].find(s=>s.selectedCandidatePairId)
          const local=report.get(report.get(transport?.selectedCandidatePairId)?.localCandidateId)
          if (local?.candidateType==='relay') metrics.relayed++
        }
        require(metrics.relayed>=clients.length)
      }
      step='room capacity'
      await api(12,'join',{},'full')
      metrics.thirteenthBlocked=true
      const [host,...guests] = clients
      step='chat'
      await host.call.send({type:'chat',text})
      await wait(()=>guests.every(g=>g.read))
      metrics.chat=guests.filter(g=>g.read).length

      step='publish synthetic screen and sound'
      const canvas=document.createElement('canvas')
      canvas.width=1280
      canvas.height=720
      const pen=canvas.getContext('2d')
      let x=0
      timer=setInterval(()=>{
        pen.fillStyle='#192344'
        pen.fillRect(0,0,1280,720)
        pen.fillStyle='#ffc674'
        pen.fillRect(x,250,176,220)
        x=(x+17)%1100
      },66)
      const video=canvas.captureStream(15).getVideoTracks()[0]
      media.push(video)
      audio=new AudioContext({sampleRate:48000})
      const signal=audio.createOscillator(), sink=audio.createMediaStreamDestination()
      signal.frequency.value=997
      signal.connect(sink)
      signal.start()
      await audio.resume()
      const sound=sink.stream.getAudioTracks()[0]
      media.push(sound)
      // Bound the busiest part to a single VP8 layer, 720p/15 and 1.5 Mbps.
      await host.call.room.localParticipant.publishTrack(video,{
        source:'screen_share', stream:'movie', videoCodec:'vp8', simulcast:false,
        screenShareEncoding:{maxBitrate:1500000,maxFramerate:15},
      })
      await host.call.setTrack('sound',sound)
      step='subscribe'
      await wait(()=>guests.every(g=>{
        const tracks=g.people.find(p=>p.id===host.identity)?.tracks
        return tracks?.video && tracks?.sound
      }))
      for (const g of guests) {
        const {video,sound}=g.people.find(p=>p.id===host.identity).tracks
        const player=document.createElement('video')
        // Chrome itself is muted. Keep the receiver sink playing so audio is
        // decoded even when this headless test has no physical output.
        player.playsInline=true
        player.srcObject=new MediaStream([video,sound])
        document.body.append(player)
        player.play().catch(()=>{})
        g.player=player
        g.analyser=audio.createAnalyser()
        g.source=audio.createMediaStreamSource(new MediaStream([sound]))
        g.source.connect(g.analyser)
        const silent=audio.createGain()
        silent.gain.value=0
        g.analyser.connect(silent).connect(audio.destination)
      }
      step='decode media'
      const samples=new Float32Array(2048)
      await wait(async()=>{
        const rows=await Promise.all(guests.map(stats))
        metrics.video=rows.filter(({video},i)=>video?.framesDecoded>=8 && guests[i].player.videoWidth>0).length
        metrics.audioRtp=rows.filter(({audio})=>audio?.bytesReceived>0).length
        metrics.audio=guests.filter(g=>{
          g.analyser.getFloatTimeDomainData(samples)
          g.heard ||= samples.some(value=>Math.abs(value)>0.01)
          return g.heard
        }).length
        metrics.minFrames=Math.min(...rows.map(r=>r.video?.framesDecoded||0))
        metrics.minHeight=Math.min(...rows.map(r=>r.video?.frameHeight||0))
        return metrics.video===11 && metrics.audio===11 && metrics.audioRtp===11
      })
      clearInterval(timer)
      await Promise.all(['video','sound'].map(kind=>host.call.setTrack(kind,null)))
      step='remove participant'
      const removed=guests.at(-1)
      await api(0,'remove',{target:removed.identity})
      await wait(()=>removed.state==='closed' && host.people.length===11)
      await api(11,'refresh',{},'forbidden')
      metrics.removed=true
      step='end room'
      await api(0,'end')
      ended=true
      await wait(()=>clients.every(c=>c.state==='closed'))
      await api(12,'join',{},'expired')
      metrics.deleted=true
      metrics.totalMs=elapsed()
      return {ok:true,metrics}
    } catch {
      // Avoid echoing provider errors, participant IDs, URLs or credentials.
      return {ok:false,step,metrics}
    } finally {
      clearInterval(timer)
      for (const track of media) track.stop()
      if (audio) await audio.close()
      if (created && !ended) await api(0,'end').catch(()=>{})
      await Promise.allSettled(clients.map(c=>c.call.close()))
    }
  })
  console.log(result)
  if (!result.ok) process.exitCode=1
} finally {
  await browser.close()
}
