'use strict'

const { app, BrowserWindow, Menu, desktopCapturer, ipcMain, session, shell, systemPreferences, powerSaveBlocker } = require('electron')
const { execFile, spawn } = require('node:child_process')
const { promisify } = require('node:util')
const { createInterface } = require('node:readline')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')

const page = pathToFileURL(join(__dirname, '../site/public/client/index.html')).href
const helper = join(app.isPackaged ? process.resourcesPath : join(__dirname, '../build'), 'echo-audio')
const api = 'https://187.52.41.145:8443/api/'
let win, pendingInvite, listening, selection, audio, sleepBlocker
const available = new Map()
const audioPids = new Set()

function isLocal(contents) {
  return !!win && !win.isDestroyed() && win.webContents === contents &&
    contents.getURL().split('#')[0] === page
}

function handle(channel, fn) {
  ipcMain.handle(channel, (event, arg) => {
    if (!isLocal(event.sender) || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Недоступно этому окну.')
    }
    return fn(arg)
  })
}

// Launch Services can send this event before Electron is ready.
function invite(url) {
  const token = /^echowsj:\/\/join\/([\w-]{32})$/.exec(url)?.[1]
  if (!token) return
  pendingInvite = token
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  deliverInvite()
}

function deliverInvite() {
  if (listening && pendingInvite && isLocal(win.webContents)) {
    win.webContents.send('invite', pendingInvite)
    pendingInvite = undefined
  }
}

app.on('open-url', (event, url) => {
  event.preventDefault()
  invite(url)
})
process.argv.slice(1).forEach(invite)
handle('listen-invites', () => {
  listening = true
  deliverInvite()
})

async function sources() {
  selection = undefined
  const own = win.getMediaSourceId().split(':')[1]
  const list = await desktopCapturer.getSources({
    types: ['screen', 'window'], thumbnailSize: { width: 360, height: 224 },
  })
  if (['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen'))) {
    throw new Error('Разрешите запись экрана для Echo WSJ в системных настройках.')
  }
  // Keep silent sharing available even if the native audio helper fails.
  const apps = await promisify(execFile)(helper, ['list'], { timeout: 10000 })
    .then(({ stdout }) => JSON.parse(stdout).filter(app => app.pid !== process.pid))
    .catch(() => [])
  const owners = new Map()
  audioPids.clear()
  for (const app of apps) {
    audioPids.add(app.pid)
    for (const id of app.windows) owners.set(id, app.pid)
  }
  available.clear()
  const screens = [], windows = []
  for (const { id, name, thumbnail } of list) {
    const [type, number] = id.split(':')
    if (type === 'window' && number === own) continue
    available.set(id, { id, name })
    const item = { id, name, thumbnail: thumbnail.toDataURL() }
    if (type === 'screen') screens.push(item)
    else windows.push({ ...item, pid: owners.get(Number(number)) })
  }
  return { screens, windows, apps }
}

handle('sources', sources)
handle('choose', id => {
  selection = undefined
  if (!available.has(id)) throw new Error('Выберите окно или экран ещё раз.')
  selection = { source: available.get(id), expires: Date.now() + 10000 }
})

function mediaPermissions(ses) {
  function allow(contents, permission, details) {
    if (!isLocal(contents) || details.isMainFrame === false) return false
    if (permission === 'media') {
      // Microphone and camera are requested separately by getUserMedia.
      // Neither starting a voice call nor enumerating devices starts a camera.
      const types = details.mediaTypes ?? [details.mediaType]
      return types.length === 1 && (types[0] === 'audio' || types[0] === 'video')
    }
    if (permission === 'display-capture') {
      return !!selection && selection.expires > Date.now() && !details.mediaTypes?.includes('audio')
    }
    return ['speaker-selection', 'clipboard-sanitized-write', 'fullscreen', 'screen-wake-lock'].includes(permission)
  }
  ses.setPermissionCheckHandler((contents, permission, _origin, details) => allow(contents, permission, details))
  ses.setPermissionRequestHandler((contents, permission, reply, details) => reply(allow(contents, permission, details)))
  ses.setDisplayMediaRequestHandler((request, reply) => {
    const chosen = selection
    selection = undefined
    if (!chosen || chosen.expires <= Date.now() || !request.videoRequested || request.audioRequested ||
        !win || win.isDestroyed() || request.frame !== win.webContents.mainFrame || !isLocal(win.webContents)) {
      return reply(null)
    }
    // Audio always comes from the separately selected process, never system loopback.
    reply({ video: chosen.source })
  })
}

function stopAudio() {
  const current = audio
  audio = undefined
  current?.cancel()
}

function startAudio(pid) {
  if (!Number.isSafeInteger(pid) || !audioPids.has(pid)) throw new Error('Выберите приложение из списка.')
  stopAudio()
  return new Promise((resolve, reject) => {
    const child = spawn(helper, ['capture', String(pid)], { stdio: ['ignore', 'pipe', 'pipe'] })
    let ready = false, message = '', tail = Buffer.alloc(0)
    const timeout = setTimeout(() => {
      reject(new Error('Приложение не ответило. Проверьте доступ к записи экрана.'))
      stopAudio()
    }, 12000)
    audio = {
      child,
      cancel() {
        clearTimeout(timeout)
        if (!ready) reject(new Error('Захват звука отменён.'))
        child.kill('SIGTERM')
        setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
        }, 2000).unref()
      },
    }
    createInterface({ input: child.stderr }).on('line', line => {
      if (audio?.child !== child) return
      if (line === 'READY') {
        ready = true
        clearTimeout(timeout)
        resolve()
      } else if (line.trim()) message = line.trim().slice(0, 300)
    })
    child.stdout.on('data', chunk => {
      if (audio?.child !== child || !isLocal(win.webContents)) return
      // A pipe read can split either of the two Float32 samples in a frame.
      const bytes = tail.length ? Buffer.concat([tail, chunk]) : chunk
      const end = bytes.length - (bytes.length % 8)
      tail = bytes.subarray(end)
      if (end) win.webContents.send('pcm', Uint8Array.from(bytes.subarray(0, end)))
    })
    function ended() {
      clearTimeout(timeout)
      if (audio?.child !== child) return
      audio = undefined
      const reason = message || 'Захват звука приложения остановлен.'
      if (!ready) reject(new Error(reason))
      else if (isLocal(win.webContents)) win.webContents.send('audio-error', reason)
    }
    child.once('error', ended)
    child.once('close', ended)
  })
}
handle('start-audio', startAudio)
handle('stop-audio', stopAudio)

async function post(route, data) {
  const body = JSON.stringify(data)
  if (!body || Buffer.byteLength(body) > 256 * 1024) throw new Error('Неверный размер сообщения.')
  const response = await fetch(api + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body, redirect: 'error', signal: AbortSignal.timeout(20000),
  })
  return response.json()
}
handle('signal', data => post('signal', data))
handle('room', data => post('room', data))

function inCall(active) {
  if (active === true && sleepBlocker === undefined) {
    sleepBlocker = powerSaveBlocker.start('prevent-display-sleep')
  } else if (active === false && sleepBlocker !== undefined) {
    powerSaveBlocker.stop(sleepBlocker)
    sleepBlocker = undefined
  }
}
handle('in-call', inCall)
handle('fullscreen', active => {
  if (typeof active === 'boolean') win.setFullScreen(active)
})
handle('privacy', name => {
  if (!['microphone', 'camera', 'screen'].includes(name)) throw new Error('Неизвестный раздел настроек.')
  const panel = { screen: 'ScreenCapture', microphone: 'Microphone', camera: 'Camera' }[name]
  return shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_' + panel)
})

function reset() {
  inCall(false)
  stopAudio()
  listening = false
  selection = undefined
  available.clear()
  audioPids.clear()
}

app.whenReady().then(() => {
  mediaPermissions(session.defaultSession)
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'editMenu', label: 'Правка' },
    { label: 'Окно', submenu: [{ role: 'minimize' }, { role: 'togglefullscreen' }, { role: 'close' }] },
  ]))
  win = new BrowserWindow({
    width: 1140, height: 760, minWidth: 880, minHeight: 620,
    title: 'Echo WSJ', backgroundColor: '#151619', titleBarStyle: 'hiddenInset', show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      backgroundThrottling: false, spellcheck: false,
    },
  })
  const wc = win.webContents
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-frame-navigate', event => event.preventDefault())
  wc.on('will-attach-webview', event => event.preventDefault())
  wc.on('did-start-navigation', ({ isSameDocument, isMainFrame }) => {
    if (isMainFrame && !isSameDocument) reset()
  })
  wc.on('render-process-gone', reset)
  win.on('closed', reset)
  win.once('ready-to-show', () => win.show())
  return win.loadURL(page)
})
app.on('before-quit', reset)
app.on('window-all-closed', () => app.quit())
