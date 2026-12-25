import {icon} from './icons.js'
import {Call} from './rtc.js'
import {newKey, invite, parseInvite, Mailbox} from './mailbox.js'
import {microphone, meter, capture} from './media.js'

const $ = id => document.getElementById(id)
const all = (sel,fn) => document.querySelectorAll(sel).forEach(fn)
const mac = window.echoWSJ
if (mac) document.body.classList.add('mac')
const devices = navigator.mediaDevices
const screens = [$('voice'),$('screen')]
const prefs = {}
for (const [name,value] of Object.entries({input:'',output:'',quality:'auto',gainVoice:100,gainMovie:85})) {
  prefs[name] = localStorage.getItem('echo.'+name) ?? value
}
function remember(name,value) {
  prefs[name] = value
  localStorage.setItem('echo.'+name,value)
}
let session, invited, silent = false, trial, stopMeter, notifyTimer, idleTimer
function notify(text) {
  const toast = $('toast')
  const target = document.querySelector('dialog[open]') || document.body
  target.append(toast)
  toast.textContent = text
  toast.hidden = false
  clearTimeout(notifyTimer)
  notifyTimer = setTimeout(()=>toast.hidden = true,5500)
}

function enter(key) {
  if (session) return
  invited = key
  $('heading').textContent = key ? 'Вас ждут в звонке' : 'Смотреть вместе'
  $('lead').textContent = key ? 'Проверьте звук и подключайтесь, когда будете готовы.' : 'Создайте звонок и отправьте ссылку другу.'
  $('start').querySelector('span').textContent = key ? (mac ? 'Присоединиться' : 'Войти в браузере') : 'Создать звонок'
  $('enter').hidden = !!key
  $('deepLink').hidden = !key || !!mac
  $('back').hidden = !key
  if (key) $('deepLink').href = 'echowsj://join/'+key
  $('url').value = ''
  $('join').disabled = true
}
$('url').oninput = () => $('join').disabled = !$('url').value.trim()
$('back').onclick = ()=>enter()
$('start').onclick = ()=>start(invited)
$('joinForm').onsubmit = e=>{
  e.preventDefault()
  const key = parseInvite($('url').value)
  if (key) start(key)
  else notify('Вставьте полную ссылку из Echo WSJ.')
}
function readHash() {
  if (!location.hash) return
  const key = parseInvite(location.hash.slice(1))
  history.replaceState(null,'',location.pathname)
  if (key) enter(key)
  else notify('Проверьте ссылку на звонок.')
}
readHash()
window.onhashchange = readHash
mac?.onInvite(enter)
$('address').onclick = e=>e.target.select()
$('copy').onclick = async()=>{
  const text = $('address').value
  try { await navigator.clipboard.writeText(text) }
  catch {
    $('address').select()
    if (!document.execCommand('copy')) return notify('Скопируйте выделенную ссылку сочетанием ⌘C.')
  }
  const button = $('copy')
  icon(button.firstElementChild,'check')
  button.lastElementChild.textContent = 'Готово'
  setTimeout(()=>{
    icon(button.firstElementChild,'copy')
    button.lastElementChild.textContent = 'Скопировать'
  },1800)
}

function updateMic() {
  all('[data-mic]',button=>{
    icon(button.firstElementChild,silent?'off':'mic')
    button.classList.toggle('muted',silent)
    button.title = (silent?'Включить':'Выключить')+' микрофон (M)'
    button.setAttribute('aria-pressed',String(!silent))
    button.lastElementChild.textContent = silent ? 'Без микрофона' : 'Микрофон'
  })
}
async function setMic(s, id) {
  const next = await microphone(id)
  if (s !== session) return next.stop()
  next.enabled = !silent
  try { await s.call.setTrack('voice',next) }
  catch(e) { next.stop(); throw e }
  if (s !== session) return next.stop()
  s.mic?.stop()
  s.mic = next
  next.onended = ()=>{
    if (session !== s || s.mic !== next) return
    s.mic = null
    silent = true
    updateMic()
    sendState()
    notify('Микрофон отключён. Выберите другой в настройках звука.')
  }
  if ($('settings').open) showMeter()
}
function micError() {
  $('micPrivacy').hidden = !mac
  notify('Микрофон недоступен. Проверьте разрешения или выберите другое устройство в настройках звука.')
}
async function toggleMic() {
  silent = !silent
  updateMic()
  if (!session) return
  if (session.mic) session.mic.enabled = !silent
  else if (!silent) {
    try { await setMic(session,prefs.input) }
    catch { silent = true; updateMic(); micError() }
  }
  sendState()
}
all('[data-mic]',b=>b.onclick = toggleMic)
updateMic()

async function listDevices() {
  const items = await devices?.enumerateDevices().catch(()=>[]) || []
  for (const kind of ['input','output']) {
    const select = $(kind)
    select.replaceChildren(new Option('Как в системе',''))
    for (const item of items.filter(d=>d.kind === 'audio'+kind && d.deviceId && d.deviceId !== 'default')) {
      select.add(new Option(item.label || 'Устройство '+select.length,item.deviceId))
    }
    select.value = [...select.options].some(o=>o.value===prefs[kind]) ? prefs[kind] : ''
  }
  const supported = !!$('voice').setSinkId
  $('output').disabled = !supported
  $('outputNote').hidden = supported && $('output').length > 1
  $('outputNote').textContent = supported ? 'Проверьте микрофон, чтобы открыть список доступных устройств.' : 'В этом браузере выход выбирается в системных настройках.'
}
devices?.addEventListener('devicechange',listDevices)
function showMeter() {
  stopMeter?.()
  const track = session?.mic || trial
  $('meter').hidden = !track
  if (track) stopMeter = meter(track,$('meter').firstElementChild)
  $('testMic').textContent = trial?'Остановить проверку':'Проверить микрофон'
  $('testMic').hidden = !!session?.mic
}
function stopTrial() {
  stopMeter?.()
  stopMeter = null
  trial?.stop()
  trial = null
}
$('testMic').onclick = async()=>{
  if (trial) { stopTrial(); showMeter(); return }
  try {
    const track = await microphone(prefs.input)
    if (!$('settings').open) return track.stop()
    trial = track
    $('micPrivacy').hidden = true
    showMeter()
    await listDevices()
  } catch { micError() }
}
$('input').onchange = async e=>{
  const id = e.target.value
  try {
    if (session?.mic) await setMic(session,id)
    if (trial) {
      const track = await microphone(id)
      stopTrial()
      if (!$('settings').open) return track.stop()
      trial = track
      showMeter()
    }
    remember('input',id)
  } catch { e.target.value = prefs.input; micError() }
}
async function output(id) {
  if (!$('voice').setSinkId) return
  try {
    await Promise.all(screens.map(el=>el.setSinkId(id)))
    remember('output',id)
  } catch {
    await Promise.allSettled(screens.map(el=>el.setSinkId('')))
    remember('output','')
    $('output').value = ''
    notify('Выбранный выход недоступен. Звук идёт через системное устройство.')
  }
}
$('output').onchange = e=>output(e.target.value)
$('quality').value = prefs.quality
$('quality').onchange = e=>{
  remember('quality',e.target.value)
  session?.call.setQuality(prefs.quality)
}
for (const [name,player] of [['gainVoice',$('voice')],['gainMovie',$('screen')]]) {
  const range = $(name)
  range.value = prefs[name]
  range.oninput = () => {
    player.volume = Number(range.value)/100
    range.nextElementSibling.textContent = range.value+'%'
    remember(name,range.value)
  }
  range.oninput()
}
$('micPrivacy').onclick = ()=>mac.openPrivacy('microphone')
$('screenPrivacy').onclick = ()=>mac.openPrivacy('screen')
all('[data-settings]',b=>b.onclick=()=>{
  $('settings').showModal()
  showMeter()
  listDevices()
})
$('settings').onclose = stopTrial
all('[data-close]',b=>b.onclick=()=>b.closest('dialog').close())
all('dialog',d=>d.onclick=e=>{
  if (e.target !== d) return
  const rect = d.getBoundingClientRect()
  if (e.clientX<rect.left || e.clientX>rect.right || e.clientY<rect.top || e.clientY>rect.bottom) d.close()
})

function sendState() {
  const s = session
  if (s) s.call?.send({type:'state', mic:!!s.mic?.enabled, sharing:!!s.share, sound:!!s.share?.sound})
}
function updateRoom() {
  const s = session
  if (!s) return
  const watching = s.remote.sharing
  const active = watching || !!s.share
  $('waiting').hidden = $('scene').hidden = active
  $('expand').hidden = $('screen').hidden = $('badge').hidden = !active
  $('invitation').hidden = !s.linkReady || s.paired
  $('share').disabled = s.busy || (!s.share && (!s.connected || watching || !devices?.getDisplayMedia))
  $('share').classList.toggle('active',!!s.share)
  icon($('share').firstElementChild,s.share?'stop':'screen')
  $('share').lastElementChild.textContent = s.share?'Остановить показ':'Показать экран'
  $('connection').classList.toggle('live',s.connected)
  $('connection').lastElementChild.textContent = s.connected ?
    (s.remote.mic?'На связи':'Друг без микрофона') : s.paired?'Соединяем…':'Ожидание'
  $('status').textContent = s.connected ? 'Вы на связи' : s.paired ? 'Соединяем вас…' : s.linkReady ? 'Пригласите друга' : 'Готовим звонок…'
  $('hint').textContent = s.connected ? 'Откройте видео и нажмите «Показать экран».' : s.paired ? 'Проверяем соединение.' : s.linkReady ? 'Отправьте ссылку другу. По ней сможет войти только один человек.' : ''
  $('badge').textContent = (watching?'Экран друга':'Вы показываете экран')+
    ((watching?s.remote.sound:s.share?.sound)?'':' · без звука видео')
  if (watching && $('picker').open) $('picker').close()
  if (!active && $('room').classList.contains('cinema')) fullscreen(false)
}
function play(el) {
  el.play().catch(e=>{ if (e.name === 'NotAllowedError') $('listen').hidden = false })
}
$('listen').onclick = ()=>{
  $('listen').hidden = true
  for (const el of screens) if (el.srcObject) play(el)
}
function showMovie() {
  const s = session
  const el = $('screen')
  const tracks = s.remote.sharing ? [s.tracks.video,s.tracks.sound].filter(Boolean) : s.share ? [s.share.video] : []
  el.muted = !s.remote.sharing
  el.srcObject = tracks.length ? new MediaStream(tracks) : null
  if (tracks.length) play(el)
  requestAnimationFrame(wake)
}
function track(kind, media) {
  session.tracks[kind] = media
  if (kind === 'voice') {
    $('voice').srcObject = new MediaStream([media])
    play($('voice'))
  } else if (session.remote.sharing) showMovie()
}
function message(data) {
  const s = session
  if (!s) return
  if (data.type === 'bye') return leave('Друг завершил звонок.')
  if (data.type !== 'state') return
  // In case both select at once, the initiator keeps the screen.
  if (data.sharing && s.share && s.host) return
  const before = s.remote.sharing
  s.remote = {sharing:data.sharing===true, sound:data.sound===true, mic:data.mic===true}
  if (s.remote.sharing && !s.host && s.share) stopSharing()
  if (before !== s.remote.sharing) showMovie()
  updateRoom()
}
function stats({rtt,width,height,fps,bitrate,loss}) {
  const {share,remote} = session
  const values = [rtt+' мс']
  if ((share || remote.sharing) && width) {
    values.push(width+' × '+height, fps+' кадр/с',bitrate+' кбит/с','потери '+loss+'%')
    $('badge').textContent = $('badge').textContent.split('  •  ')[0]+'  •  '+height+'p'
  }
  $('stats').hidden = false
  $('stats').textContent = values.join(' · ')
}
function state(s,value) {
  if (session !== s) return
  if (value === 'connected') {
    clearTimeout(s.timeout)
    s.connected = true
    s.paired = true
    sendState()
    updateRoom()
    // The WebRTC control channel now owns the call. Retire the mailbox.
    s.box.close(false)
    if (s.host) setTimeout(()=>s.box.erase(),3000)
  } else if (value === 'disconnected') {
    s.connected = false
    updateRoom()
    clearTimeout(s.timeout)
    s.timeout = setTimeout(()=>leave('Связь прервалась. Создайте новый звонок.'),18000)
  } else if (value === 'failed' || value === 'closed') {
    leave(s.connected?'Звонок завершён.':'Соединение прервалось. Проверьте сеть и перезвоните.')
  }
}
async function start(key) {
  if (session) return
  if (!window.RTCPeerConnection || !crypto.subtle) return notify('Для звонка нужен современный браузер с WebRTC и HTTPS.')
  const s = session = {host:!key, remote:{},tracks:{}, paired:!!key, connected:false}
  s.key = key || newKey()
  $('toast').hidden = true
  $('lobby').hidden = true
  $('room').hidden = false
  $('address').value = invite(s.key)
  updateRoom()
  s.box = new Mailbox(s.key,s.host, msg=>s.call.receive(msg),async iceServers=>{
    if (session !== s) return
    s.paired = true
    updateRoom()
    s.timeout = setTimeout(()=>leave('Не удалось связаться с другом. Попробуйте другую сеть.'),45000)
    if (iceServers?.length) s.call.pc.setConfiguration({...s.call.pc.getConfiguration(),iceServers})
    await s.call.start()
  },reason=>{if (session === s && !s.connected) leave(reason)})
  try {
    s.call = new Call({host:s.host,signal:msg=>s.box.send(msg),onTrack:track,
      onState:value=>state(s,value), onMessage:message,onStats:stats})
    if (!silent) {
      try { await setMic(s,prefs.input) }
      catch {
        if (session !== s) return
        silent = true
        micError()
        updateMic()
      }
    }
    if (session !== s) return
    if (prefs.output) await output(prefs.output)
    await s.call.setQuality(prefs.quality)
    await s.box.open()
    if (session !== s) return
    s.linkReady = s.host
    updateRoom()
  } catch (e) {
    if (session === s) leave(e.message?.match(/[а-я]/i) ? e.message : 'Нет связи с сервером. Проверьте интернет и повторите попытку.')
  }
}
function leave(reason) {
  const s = session
  if (!s) return
  session = null
  clearTimeout(s.timeout)
  s.call?.send({type:'bye'})
  s.box.close()
  s.call?.close()
  s.mic?.stop()
  s.share?.stop()
  screens.forEach(el=>{el.srcObject=null})
  all('dialog[open]',d=>d.close())
  if ($('room').classList.contains('cinema')) fullscreen(false)
  $('room').hidden = $('listen').hidden = $('stats').hidden = true
  $('lobby').hidden = false
  $('address').value = ''
  enter()
  if (reason) notify(reason)
}
$('hangup').onclick = ()=>leave()
window.addEventListener('pagehide',()=>leave())

async function stopSharing() {
  const s = session
  if (!s?.share) return
  const source = s.share
  s.share = null
  source.stop()
  sendState()
  showMovie()
  updateRoom()
  await Promise.allSettled([s.call.setTrack('video',null),s.call.setTrack('sound',null)])
}
async function publish(id,pid) {
  const s = session
  if (!s?.connected || s.remote.sharing || s.busy) return
  s.busy = true
  updateRoom()
  let media
  try {
    media = await capture({id,pid,quality:prefs.quality,warn:notify,ended:()=>{
      if (session === s && media && media === s.share) stopSharing()
    }})
    if (session !== s || s.remote.sharing) return media.stop()
    s.share = media
    await Promise.all([s.call.setTrack('video',media.video),s.call.setTrack('sound',media.sound||null)])
    if (session === s && s.share === media) {
      showMovie()
      sendState()
    }
  } catch (e) {
    if (session !== s) return
    if (media) await stopSharing()
    if (mac || e.name !== 'NotAllowedError') notify(/[а-я]/i.test(e.message) ? e.message : 'Не удалось начать показ. Проверьте разрешение на запись экрана.')
  } finally {
    if (session === s) { s.busy = false; updateRoom() }
  }
}
function sourceHint() {
  if ($('sourceAudio').length === 1) {
    $('audioHelp').textContent = 'Приложения со звуком не найдены. Проверьте доступ к записи экрана и звука в macOS, затем обновите список.'
    return
  }
  $('audioHelp').textContent = $('sourceAudio').value ?
    'Будут слышны все окна и вкладки выбранного приложения. Голос друга в показ не попадёт.' :
    'Передаётся только изображение. Чтобы друг слышал видео, выберите плеер или браузер.'
}
$('sourceAudio').onchange = sourceHint
async function picker() {
  const s = session
  const list = $('sources')
  const audio = $('sourceAudio')
  const dialog = $('picker')
  if (!dialog.open) dialog.showModal()
  $('refresh').disabled = true
  $('publish').disabled = true
  $('screenPrivacy').hidden = true
  $('appAudio').hidden = true
  $('audioHelp').textContent = ''
  const loading = document.createElement('p')
  loading.textContent = 'Загружаем окна и экраны…'
  list.replaceChildren(loading)
  try {
    const {screens,windows,apps} = await mac.sources()
    if (session !== s || !dialog.open) return
    if (!screens.length && !windows.length) throw Error()
    list.replaceChildren()
    $('appAudio').hidden = false
    audio.replaceChildren(new Option('Без звука видео',''))
    for (const app of apps) audio.add(new Option(app.name, app.pid))
    for (const item of [...windows,...screens]) {
      const button = document.createElement('button')
      const img = document.createElement('img')
      img.src = item.thumbnail
      img.alt = ''
      button.append(img,item.name)
      button.title = item.name
      button.onclick = ()=>{
        list.querySelector('.selected')?.classList.remove('selected')
        button.classList.add('selected')
        audio.value = item.pid || ''
        sourceHint()
        $('publish').disabled = false
        $('publish').onclick = ()=>{
          dialog.close()
          publish(item.id,Number(audio.value))
        }
      }
      list.append(button)
    }
    sourceHint()
  } catch {
    loading.textContent = 'Разрешите Echo WSJ запись экрана и звука в настройках macOS и перезапустите приложение.'
    $('screenPrivacy').hidden = false
  } finally { $('refresh').disabled = false }
}
$('refresh').onclick = picker
$('picker').onclose = ()=>$('sources').replaceChildren()
$('share').onclick = ()=>{
  if (!session) return
  if (session.share) stopSharing()
  else if (mac) picker()
  else publish()
}

function wake() {
  $('stage').classList.remove('idle')
  clearTimeout(idleTimer)
  if (!$('screen').hidden) idleTimer = setTimeout(()=>$('stage').classList.add('idle'),2600)
}
document.addEventListener('pointermove',wake)
document.addEventListener('pointerdown',wake)
async function fullscreen(value) {
  const room = $('room')
  const active = value ?? !room.classList.contains('cinema')
  room.classList.toggle('cinema',active)
  $('expand').title = active ? 'Свернуть (Esc)' : 'На весь экран (F)'
  wake()
  try {
    if (mac) await mac.setFullScreen(active)
    else if (active) await document.documentElement.requestFullscreen()
    else if (document.fullscreenElement) await document.exitFullscreen()
  } catch { /* cinema layout works without OS fullscreen */ }
}
$('expand').onclick = $('screen').ondblclick = ()=>fullscreen()
document.onfullscreenchange = ()=>{
  if (!document.fullscreenElement && !mac) $('room').classList.remove('cinema')
}
document.onkeydown = e=>{
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || !session || document.querySelector('dialog[open]')) return
  if (e.code === 'KeyM') toggleMic()
  if (e.code === 'KeyF' && !$('screen').hidden) fullscreen()
  if (e.key === 'Escape' && $('room').classList.contains('cinema')) fullscreen(false)
}
