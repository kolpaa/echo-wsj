import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'

// Exercise the actual main/preload boundary without recording the tester's screen.
async function desktop() {
  const handlers = {}, permissions = {}, children = [], api = {}
  const power = [], requests = [], opened = []
  async function fetch(url,options) {
    requests.push({url,options})
    return {json:async()=>({ok:true})}
  }
  const app = Object.assign(new EventEmitter(), { whenReady: () => Promise.resolve() })
  const wc = Object.assign(new EventEmitter(), {
    mainFrame: {}, setWindowOpenHandler() {}, getURL: () => wc.url,
    send: (event, data) => ipcRenderer.emit(event, {}, data),
  })
  const event = { sender: wc, senderFrame: wc.mainFrame }
  const ipcRenderer = Object.assign(new EventEmitter(), {
    invoke: async (method, arg) => handlers[method](event, arg),
  })
  const electron = {
    app, ipcRenderer,
    powerSaveBlocker: {
      start(mode) { power.push(mode); return 0 },
      stop(id) { power.push(id) },
    },
    shell: { openExternal: url => opened.push(url) },
    ipcMain: { handle: (name, fn) => { handlers[name] = fn } },
    contextBridge: { exposeInMainWorld: (name, value) => { api[name] = value } },
    Menu: { setApplicationMenu() {}, buildFromTemplate() {} },
    BrowserWindow: class extends EventEmitter {
      webContents = wc
      isDestroyed() { return false }
      isMinimized() { return false }
      show() {}
      loadURL(url) { wc.url = url }
      getMediaSourceId() { return 'window:9:0' }
    },
    session: { defaultSession: {
      setPermissionCheckHandler(fn) { permissions.check = fn },
      setPermissionRequestHandler(fn) { permissions.request = fn },
      setDisplayMediaRequestHandler(fn) { permissions.display = fn },
    } },
    systemPreferences: { getMediaAccessStatus: () => 'granted' },
    desktopCapturer: { getSources: async () => ['screen:1:0', 'window:9:0', 'window:7:0']
      .map(id => ({ id, name: id, thumbnail: { toDataURL: () => 'data:' } })) },
  }
  const childProcess = {
    execFile(_file, _args, _options, cb) {
      cb(null, { stdout: JSON.stringify([{ pid: 42, windows: [7], name: 'Player' }]) })
    },
    spawn() {
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(), stderr: new PassThrough(), kill() { this.stopped = true },
      })
      children.push(child)
      return child
    },
  }
  const require = createRequire(import.meta.url)
  for (const file of ['main.cjs', 'preload.cjs']) {
    runInNewContext(readFileSync(new URL('../desktop/' + file, import.meta.url), 'utf8'), {
      require: name => ({ electron, 'node:child_process': childProcess })[name] ?? require(name),
      process: { argv: [], isMainFrame: true }, __dirname: '/test',
      Buffer, setTimeout, clearTimeout, Uint8Array, fetch, AbortSignal,
    })
  }
  return { app, wc, event, permissions, children, bridge: api.echoWSJ, power, requests, opened }
}

test('only the local main frame may request a single microphone or camera input', async () => {
  const { event, wc, bridge, permissions } = await desktop()
  assert.equal(permissions.check(wc, 'media', 'file://', { mediaType: 'audio' }), true)
  assert.equal(permissions.check(wc, 'media', 'file://', { mediaType: 'video' }), true)
  assert.equal(permissions.check(wc, 'media', 'file://', { mediaType: 'audio', isMainFrame: false }), false)
  assert.equal(permissions.check(wc, 'media', 'file://', { mediaType: 'video', isMainFrame: false }), false)
  for (const [mediaTypes, granted] of [[['video'],true],[['audio'],true],[['audio','video'],false],[[],false]]) {
    permissions.request(wc,'media',ok=>assert.equal(ok,granted),{mediaTypes})
  }
  event.senderFrame = {}
  await assert.rejects(bridge.sources(), /Недоступно/)
  await assert.rejects(bridge.room({}), /Недоступно/)
  event.senderFrame = wc.mainFrame
  wc.url = 'https://example.com/'
  await assert.rejects(bridge.sources(), /Недоступно/)
  assert.equal(permissions.check(wc, 'media', wc.url, { mediaType: 'video' }), false)
})

test('room and legacy signaling are restricted to the configured HTTPS server', async () => {
  const {bridge,requests} = await desktop()
  const payload = {action:'create',url:'https://example.com'}
  assert.deepEqual(await bridge.room(payload),{ok:true})
  await bridge.signal({action:'sync'})
  await assert.rejects(bridge.room('X'.repeat(262145)),/размер/)
  assert.deepEqual(requests.map(r=>r.url),['https://187.52.41.145:8443/api/room','https://187.52.41.145:8443/api/signal'])
  assert.equal(requests[0].options.method,'POST')
  assert.equal(requests[0].options.redirect,'error')
  assert.deepEqual(JSON.parse(requests[0].options.body),payload)
})

test('camera privacy opens only the system preference panel', async () => {
  const {bridge,opened} = await desktop()
  await bridge.openPrivacy('camera')
  await assert.rejects(bridge.openPrivacy('camera?url=other'),/раздел/)
  assert.deepEqual(opened,['x-apple.systempreferences:com.apple.preference.security?Privacy_Camera'])
})

test('a call holds a single display sleep blocker and releases it even on renderer failure', async () => {
  const {bridge,power,wc,app} = await desktop()
  await bridge.inCall(true)
  await bridge.inCall(true)
  await bridge.inCall('false')
  assert.deepEqual(power,['prevent-display-sleep'])
  await bridge.inCall(false)
  await bridge.inCall(false)
  await bridge.inCall(true)
  wc.emit('render-process-gone')
  await bridge.inCall(true)
  app.emit('before-quit')
  assert.deepEqual(power,['prevent-display-sleep',0,'prevent-display-sleep',0,'prevent-display-sleep',0])
})

test('the selected screen is granted once, without system audio or the app window', async () => {
  const { bridge, permissions, wc } = await desktop()
  const { windows, screens } = await bridge.sources()
  assert.equal(windows.length, 1)
  assert.equal(windows[0].pid, 42)
  await assert.rejects(bridge.choose('window:9:0'))
  await bridge.choose(screens[0].id)
  permissions.request(wc, 'display-capture', ok => assert.equal(ok, false), { mediaTypes: ['audio', 'video'] })
  const request = { frame: wc.mainFrame, videoRequested: true, audioRequested: false }
  permissions.display(request, media => {
    assert.equal(media.video.id, screens[0].id)
    assert.ok(!media.audio)
  })
  permissions.display(request, media => assert.equal(media, null))
})

test('the audio helper requires a listed source and forwards complete stereo frames only', async () => {
  const { bridge, children, wc } = await desktop()
  await bridge.sources()
  await assert.rejects(bridge.startAudio(999))
  const frames = []
  const unsubscribe = bridge.onAudio(data => frames.push(...data))
  const ready = bridge.startAudio(42)
  const [child] = children
  child.stderr.write('REA')
  child.stderr.write('DY\n')
  await ready
  child.stdout.write(Buffer.from([1, 2, 3]))
  assert.equal(frames.length, 0)
  child.stdout.write(Buffer.from([4, 5, 6, 7, 8]))
  unsubscribe()
  child.stdout.write(Buffer.alloc(8))
  assert.deepEqual(frames, [1, 2, 3, 4, 5, 6, 7, 8])
  wc.emit('render-process-gone')
  assert.equal(child.stopped, true)
})

test('only valid Echo WSJ links reach the app, including one received before subscription', async () => {
  const { bridge, app } = await desktop()
  const open = url => app.emit('open-url', { preventDefault() {} }, url)
  const token = 'ab-_'.repeat(8), calls = []
  open('echowsj://join/' + token)
  const unsubscribe = bridge.onInvite(id => calls.push(id))
  open('echowsj://join/' + token + '?other')
  open('echowsj://join/short')
  open('https://join/' + token)
  open('echowsj://join/' + token)
  unsubscribe()
  open('echowsj://join/' + token)
  assert.deepEqual(calls, [token, token])
})

async function media(t, mediaDevices) {
  for (const [key,value] of Object.entries({window:{},navigator:{mediaDevices}})) {
    const original = Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{configurable:true,value})
    t.after(()=>{
      if (original) Object.defineProperty(globalThis,key,original)
      else delete globalThis[key]
    })
  }
  return import('../site/public/client/media.js')
}

test('camera is opt-in and microphone always requests echo cancellation', async t=>{
  const requests=[]
  const {microphone,camera}=await media(t,{
    async getUserMedia(constraints) {
      requests.push(constraints)
      return {getAudioTracks:()=>['voice'],getVideoTracks:()=>['camera']}
    },
  })
  assert.equal(requests.length,0)
  assert.equal(await microphone('built-in'),'voice')
  assert.equal(requests[0].video,false)
  assert.equal(requests[0].audio.noiseSuppression,true)
  assert.equal(requests[0].audio.autoGainControl,true)
  await microphone('',{noise:false,autoGain:false})
  assert.equal(requests[1].audio.noiseSuppression,false)
  assert.equal(requests[1].audio.autoGainControl,false)
  assert.equal(requests[1].audio.echoCancellation,true)
  assert.equal(await camera('webcam'),'camera')
  assert.equal(requests[2].audio,false)
  const {video} = requests[2]
  assert.deepEqual(video.deviceId,{exact:'webcam'})
  assert.deepEqual([video.width.max,video.height.max,video.frameRate.max],[1280,720,30])
})

test('a single display capture supports live quality changes without system loopback', async t=>{
  const constraints=[]
  const video = {
    readyState:'live', getSettings:()=>({width:2560,height:1440,displaySurface:'monitor'}),
    async applyConstraints(value) { constraints.push(value) },
    stop() { this.readyState='ended' },
  }
  const loopback = {stop(){ this.stopped = true }}
  let captures=0
  const {capture,applyQuality}=await media(t,{
    async getDisplayMedia(options) {
      captures++
      assert.equal(options.systemAudio,'exclude')
      assert.equal(options.video.frameRate.max,60)
      assert.equal(options.video.width.max,1920)
      return {getVideoTracks:()=>[video],getAudioTracks:()=>[loopback],getTracks:()=>[video,loopback]}
    },
  })
  const share=await capture({quality:'540',warn:()=>{}})
  assert.equal(share.sound,undefined)
  assert.equal(loopback.stopped,true)
  for (const mode of ['720','720fast','1080','auto']) await applyQuality(share.video,mode)
  video.getSettings=()=>({width:800,height:1280})
  await applyQuality(share.video,'720')
  assert.equal(captures,1)
  assert.ok(constraints.every(c=>c.resizeMode==='crop-and-scale'))
  assert.deepEqual(constraints.map(c=>[c.width.max,c.height.max,c.frameRate.max]),[
    [960,540,24],[1280,720,30],[1280,720,60],[1920,1080,30],[1920,1080,60],[720,1280,30],
  ])
  share.stop()
  assert.equal(video.readyState,'ended')
})
