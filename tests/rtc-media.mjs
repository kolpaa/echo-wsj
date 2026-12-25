// Run with `node tests/rtc-media.mjs` on a Mac with Google Chrome.
// No signaling server, STUN, user microphone, screen capture or speaker output.
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required'],
})

try {
  const page = await browser.newPage()
  const origin = 'http://localhost:53001/'
  await page.route(origin, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.goto(origin)
  const source = await readFile(new URL('../site/public/client/rtc.js', import.meta.url), 'utf8')
  const result = await page.evaluate(async source => {
    const { Call } = await import(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })))
    const waitFor = async check => {
      for (let i = 0; i < 100; i++) {
        if (await check()) return
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      throw new Error('RTC timeout: ' + check)
    }
    const mic = await navigator.mediaDevices.getUserMedia({ audio: true })
    const ctx = new AudioContext({ sampleRate: 48_000 })
    const oscillator = ctx.createOscillator()
    const panner = ctx.createStereoPanner()
    panner.pan.value = 1
    const movie = ctx.createMediaStreamDestination()
    oscillator.connect(panner).connect(movie)
    oscillator.start()
    const canvas = document.createElement('canvas')
    canvas.width = 1280
    canvas.height = 720
    const brush = canvas.getContext('2d')
    const timer = setInterval(() => {
      brush.fillStyle = 'hsl(' + (Date.now() % 360) + ' 80% 75%)'
      brush.fillRect(0, 0, canvas.width, canvas.height)
    }, 40)
    const video = canvas.captureStream(25).getVideoTracks()[0]
    const tracks = {}
    const host = new Call({ host: true, signal: msg => guest.receive(msg), iceServers: [] })
    const guest = new Call({ host: false, signal: msg => host.receive(msg), iceServers: [],
      onTrack: (slot, track) => { tracks[slot] = track } })
    await guest.setTrack('voice', mic.getAudioTracks()[0])
    await guest.start()
    await host.start()
    await waitFor(() => host.state === 'connected' && guest.state === 'connected')
    await host.setTrack('voice', mic.getAudioTracks()[0])
    await host.setTrack('video', video)
    await host.setTrack('sound', movie.stream.getAudioTracks()[0])

    // Chromium needs a playing sink for remote tracks before WebAudio sees samples.
    const element = new Audio()
    element.srcObject = new MediaStream([tracks.sound])
    element.muted = true
    await element.play()
    const splitter = ctx.createChannelSplitter(2)
    ctx.createMediaStreamSource(element.srcObject).connect(splitter)
    const analysers = [ctx.createAnalyser(), ctx.createAnalyser()]
    analysers.forEach((node, i) => splitter.connect(node, i))
    const peak = analyser => {
      const samples = new Float32Array(analyser.fftSize)
      analyser.getFloatTimeDomainData(samples)
      return Math.max(...samples)
    }
    const videoArrived = async call => [...(await call.pc.getStats()).values()]
      .some(row => row.type === 'inbound-rtp' && row.kind === 'video' && row.framesDecoded > 3)
    await waitFor(() => videoArrived(guest))
    await waitFor(() => peak(analysers[1]) > 0.1)
    const [left, right] = analysers.map(peak)
    await host.setTrack('video', null)
    await host.setTrack('sound', null)
    await guest.setTrack('video', video)
    await waitFor(() => videoArrived(host))
    const voice = [...(await host.pc.getStats()).values()]
      .some(row => row.type === 'inbound-rtp' && row.kind === 'audio' && row.bytesReceived > 0)
    host.close()
    guest.close()
    clearInterval(timer)
    await ctx.close()
    return { left, right, voice }
  }, source)
  assert.ok(result.voice, 'Microphone RTP was not received')
  assert.ok(result.left < result.right * 0.1, 'Right-only stereo was downmixed to mono')
  console.log('Bidirectional video, voice and isolated stereo passed', result)
} finally {
  await browser.close()
}
