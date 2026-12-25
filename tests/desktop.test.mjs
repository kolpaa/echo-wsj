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
      Buffer, setTimeout, clearTimeout, Uint8Array,
    })
  }
  return { app, wc, event, permissions, children, bridge: api.echoWSJ }
}

test('only the local main frame may access the bridge or request microphone input', async () => {
  const { event, wc, bridge, permissions } = await desktop()
  assert.equal(permissions.check(wc, 'media', 'file://', { mediaType: 'audio' }), true)
  assert.equal(permissions.check(wc, 'media', 'file://', { mediaType: 'video' }), false)
  assert.equal(permissions.check(wc, 'media', 'file://', { mediaType: 'audio', isMainFrame: false }), false)
  event.senderFrame = {}
  await assert.rejects(bridge.sources(), /Недоступно/)
  event.senderFrame = wc.mainFrame
  wc.url = 'https://example.com/'
  await assert.rejects(bridge.sources(), /Недоступно/)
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
