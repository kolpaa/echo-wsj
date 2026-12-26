import {icon} from './icons.js'
import { $, all, prefs, save, notify, avatar, ask, mac, showMedia } from './ui.js'
import {Group, invite, parseInvite} from './group.js'
import {Stage,output} from './stage.js'
import {Conference} from './conference.js'
import {microphone, camera, meter, capture, applyQuality} from './media.js'
import {play, stopEffects} from './sounds.js'
import {cameraClick,microphoneClick,resetPoke,clearProps} from './mischief.js'

const devices=navigator.mediaDevices
const qualities = [['auto','Авто · до 1080p / 60'],['1080','1080p / 30'],['720fast','720p / 60'],['720','720p / 30'],['540','540p / 24']]
let session, invited, cam, mic, trialCam, trialMic, stopMeter, muted=false, holding=false, micBusy=false, camBusy=false
const quiet = ()=>muted || (prefs.ptt && !holding)
const faces=['Смайлик в наушниках','Пришелец','Кот','Смайлик в очках','Кубик','Робот','Звезда','Чертёнок']
const lights=document.querySelector('#preview .lights')
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)')
const sparks=document.querySelector('#preview .sparks')
// Move on twos and threes, like a small sprite sheet. Each face has its own entrance.
const entrances=[
  ['Алло!',  'scale(.5)', 'scale(1.13) rotate(9deg)'],
  ['Зззип!', 'translateY(-80%) scaleX(.3)', 'translateY(12%) scaleY(.85)'],
  ['Мрр!',   'translateY(100%) rotate(-24deg)', 'translateY(-6%) rotate(9deg)'],
  ['Йо!',    'translateX(65%) rotate(34deg)', 'translateX(-7%) rotate(-10deg)'],
  ['Бум!',   'rotate(-90deg) scale(.5)', 'rotate(11deg) scale(1.11)'],
  ['Бип!',   'scaleY(.08)', 'scaleY(1.08)'],
  ['Дзынь!', 'rotate(165deg) scale(.15)', 'rotate(-16deg) scale(1.07)'],
  ['Хе-хе!', 'translateY(64%) scale(1.3,.5)', 'translateY(-11%) scale(.9,1.1)']
]
function greet(index){
  if (cam) return
  resetPoke()
  play(['cuckoo','bubbles','meow','duck','bonk','robot','ding','fart'][index])
  if (!prefs.motion || reducedMotion.matches) return
  const [sound,from,over]=entrances[index]
  const face=$('myFace')
  const callout=sparks.querySelector('b')
  // The speech sheet follows the same 4 by 2 ordering as the face sheet.
  avatar(callout,index)
  callout.textContent=sound
  for (const el of [face,...sparks.children]) {
    for (const a of el.getAnimations()) if (!a.animationName) a.cancel()
  }
  face.animate([
    {transform:from,backgroundImage:'url(./cast-talk.webp)'},
    {transform:over,offset:.55,backgroundImage:'url(./cast-talk.webp)'},
    {transform:'none',backgroundImage:'url(./cast.webp)'}
  ],{duration:420,easing:'steps(8)'})
  callout.animate([
    {transform:'rotate(12deg) scale(.3)',opacity:0},
    {transform:'rotate(-10deg) scale(1.15)',opacity:1,offset:.16},
    {transform:'rotate(-6deg)',opacity:1,offset:.83},
    {transform:'translateY(-12px) rotate(6deg)',opacity:0}
  ],{delay:135,duration:900,easing:'steps(14)'})
  for (const [i,el] of [...sparks.querySelectorAll('i')].entries()) {
    const end=['translate(-92px,-51px)','translate(-80px,36px)','translate(94px,30px)'][i]
    el.animate([{transform:'scale(.4)',opacity:1},{transform:end+' rotate(120deg)',opacity:0}],
      {delay:80+i*40,duration:510,easing:'steps(8)'})
  }
}
for (let i=0;i<faces.length;i++) lights.append(document.createElement('b'))
function profile(delta=0) {
  const current=faces[prefs.avatar] ? prefs.avatar : 0
  const index=(current+delta+faces.length)%faces.length
  save('avatar',index)
  avatar($('myFace'),index)
  $('myFace').textContent=faces[index]+', '+(index+1)+' из '+faces.length
  if (delta) greet(index)
  for (const [id,offset] of [['prev',-1],['next',1]]) {
    const neighbor=(index+offset+faces.length)%faces.length
    avatar($(id).querySelector('.avatar'),neighbor)
    $(id).title=faces[neighbor]
  }
  lights.querySelector('.selected')?.classList.remove('selected')
  lights.children[index].classList.add('selected')
}
profile()
$('prev').onclick=()=>profile(-1)
$('next').onclick=()=>profile(1)
$('preview').onkeydown=e=>{
  if (e.altKey||e.ctrlKey||e.metaKey||e.shiftKey) return
  if (e.key==='ArrowLeft'||e.key==='ArrowRight') {
    e.preventDefault()
    profile(e.key==='ArrowLeft'?-1:1)
  }
}
$('name').value=prefs.name
function displayButtons() {
  all('[data-mic]',b=>{
    const off=quiet()
    icon(b.firstElementChild,off?'off':'mic')
    b.classList.toggle('on',!off)
    b.title=prefs.ptt?'Удерживайте пробел для разговора':(off?'Включить':'Выключить')+' микрофон (M)'
    b.setAttribute('aria-pressed',String(!off))
    b.querySelector('span').textContent=prefs.ptt?'Пробел':(!muted?'Микрофон':'Без звука')
    b.disabled=micBusy
  })
  all('[data-camera]',b=>{
    icon(b.firstElementChild,cam?'cam':'camOff')
    b.title=(cam?'Выключить':'Включить')+' камеру (V)'
    b.setAttribute('aria-pressed',String(!!cam))
    b.classList.toggle('on',!!cam)
    b.disabled=camBusy
  })
  for (const id of ['myFace','prev','next']) $(id).hidden=!!cam
  lights.hidden=!!cam
  $('selfCam').hidden=!cam
  showMedia($('selfCam'),session?null:cam)
}
displayButtons()

const clean = error=>/[а-яё]/i.test(error?.message)?error.message:'Не удалось подключиться. Проверьте соединение и повторите попытку.'

function enter(key) {
  if (session) return
  invited=key
  $('start').lastElementChild.textContent=key?'Присоединиться':'Создать звонок'
  $('join').hidden=!!key
  $('deepLink').hidden=!key||!!mac
  $('back').hidden=!key
  if (key) $('deepLink').href='echowsj://join/'+key
}
function readHash() {
  if (!location.hash) return
  const key=parseInvite(location.hash.slice(1))
  history.replaceState(null,'',location.pathname)
  if (key) enter(key)
  else notify('Проверьте ссылку на звонок.')
}
readHash()
window.onhashchange=readHash
mac?.onInvite(enter)
$('back').onclick=()=>enter()
$('entry').onsubmit=e=>{e.preventDefault();start(invited)}
$('join').onclick=()=>{ $('url').value=''; $('joinDialog').showModal() }
$('joinForm').onsubmit=e=>{
  e.preventDefault()
  const key=parseInvite($('url').value)
  if (!key) {
    play('bonk',.55,.65)
    if (prefs.motion && !reducedMotion.matches) $('url').animate({translate:['0','-7px','6px','-3px','0']},270)
    return notify('Вставьте полную ссылку из «Эхо ВСЖ».')
  }
  $('joinDialog').close()
  start(key)
}
$('address').onclick=e=>e.target.select()
$('copy').onclick=$('copyLink').onclick=async()=>{
  try { await navigator.clipboard.writeText($('address').value) }
  catch {
    $('address').select()
    if (!document.execCommand('copy')) return notify('Скопируйте ссылку с помощью ⌘C.')
  }
  play('bonk',.8,.65)
  if (!$('waiting').hidden && prefs.motion && !reducedMotion.matches) {
    const stamp=document.querySelector('#waiting .stamp')
    for (const animation of stamp.getAnimations()) animation.cancel()
    stamp.animate([
      {opacity:0,transform:'rotate(-12deg) scale(2)'},
      {opacity:1,transform:'rotate(-8deg) scale(.92)',offset:.08},
      {opacity:1,transform:'rotate(-8deg)',offset:.13},
      {opacity:1,transform:'rotate(-8deg)',offset:.85},
      {opacity:0,transform:'rotate(-8deg)'}
    ],{duration:1750,easing:'steps(28)'})
  }
  notify('Ссылка скопирована. Отправьте её друзьям.')
}

async function listDevices() {
  const items=await devices?.enumerateDevices().catch(()=>[])||[]
  for (const [id,type] of [['input','audioinput'],['output','audiooutput'],['camera','videoinput']]) {
    const select=$(id)
    select.replaceChildren(new Option('Как в системе',''))
    for (const dev of items.filter(d=>d.kind===type&&d.deviceId&&d.deviceId!=='default')) {
      select.add(new Option(dev.label||'Устройство '+select.length,dev.deviceId))
    }
    select.value=[...select.options].some(o=>o.value===prefs[id])?prefs[id]:''
  }
  const supported=!!$('screen').setSinkId
  $('output').disabled=!supported
  $('outputNote').hidden=supported&&$('output').length>1
  $('outputNote').textContent=supported?'Для доступа к списку устройств проверьте микрофон.':'Выберите выход звука в настройках системы.'
}
devices?.addEventListener('devicechange',listDevices)
$('output').onchange=e=>output(e.target.value)
function permission(kind) {
  const video=kind==='camera'
  $(video?'camPrivacy':'micPrivacy').hidden=!mac
  notify((video?'Камера недоступна.':'Микрофон недоступен.')+' Проверьте разрешения или выберите другое устройство.')
}
$('micPrivacy').onclick=()=>mac.openPrivacy('microphone')
$('camPrivacy').onclick=()=>mac.openPrivacy('camera')
$('screenPrivacy').onclick=()=>mac.openPrivacy('screen')
const stop=t=>t?.stop()
function settingsPreview() {
  stopMeter?.()
  stopMeter=null
  const sound=mic||trialMic
  const audio=$('settings').open&&!$('audioTab').hidden
  const image=$('settings').open&&!$('visualTab').hidden?(cam||trialCam):null
  $('meter').hidden=!sound||!audio
  if (sound&&audio) stopMeter=meter(sound,$('meter').firstElementChild)
  $('testMic').hidden=!!mic
  $('testMic').textContent=trialMic?'Остановить проверку':'Проверить микрофон'
  $('camTest').hidden=!image
  showMedia($('camTest'),image)
  $('testCam').hidden=!!cam
  $('testCam').textContent=trialCam?'Остановить проверку':'Проверить камеру'
}
function stopTests() {
  stop(trialCam); stop(trialMic)
  trialCam=trialMic=null
  settingsPreview()
}
function settings(tab='audio') {
  if (!$('settings').open) $('settings').showModal()
  all('[data-tab]',b=>{
    const active=b.dataset.tab===tab
    $(b.dataset.tab+'Tab').hidden=!active
    b.classList.toggle('pushed',active)
    b.setAttribute('aria-pressed',String(active))
  })
  stopTests()
  listDevices()
}
all('[data-tab]',b=>b.onclick=()=>settings(b.dataset.tab))
all('[data-settings]',b=>b.onclick=()=>settings())
$('settings').onclose=stopTests
$('connection').onclick=$('filmQuality').onclick=()=>settings('visual')
async function checkDevice(video) {
  const existing=video?trialCam:trialMic
  if (existing) { stopTests(); return }
  const button=$(video?'testCam':'testMic')
  button.disabled=true
  try {
    const track=await acquire(video)
    if (!$('settings').open||$(video?'visualTab':'audioTab').hidden) return track.stop()
    if (video) trialCam=track
    else trialMic=track
    settingsPreview()
    listDevices()
  } catch {permission(video?'camera':'microphone')}
  finally {button.disabled=false}
}
$('testMic').onclick=()=>checkDevice(false)
$('testCam').onclick=()=>checkDevice(true)

async function acquire(video,id=prefs[video?'camera':'input']) {
  const request=value=>video?camera(value):microphone(value,prefs)
  try {return await request(id)}
  catch(e) {
    if (id && ['OverconstrainedError','NotFoundError'].includes(e.name)) {
      const replacement=await request('')
      save(video?'camera':'input','')
      notify('Устройство отключено. Используется системное.')
      return replacement
    }
    throw e
  }
}
const sequence={camera:0,voice:0}
async function setSource(video) {
  const s=session
  const kind=video?'camera':'voice'
  const version=++sequence[kind]
  const stale=()=>s!==session || version!==sequence[kind]
  let track
  try { track=await acquire(video) }
  catch(e) { if (!stale()) throw e; return }
  // An old permission prompt or device switch must never turn video back on.
  if (stale()) return track.stop()
  if (!video) track.enabled=!quiet()
  try {
    if (s) await s.conf.setTrack(kind,track)
  } catch (e) {track.stop();throw e}
  if (stale()) return track.stop()
  if (video) {stop(cam);cam=track}
  else {stop(mic);mic=track}
  track.onended=()=>{
    if ((video?cam:mic)!==track) return
    session?.conf.setTrack(kind,null).catch(()=>{})
    if (video) cam=null
    else {mic=null;muted=true}
    displayButtons()
    permission(video?'camera':'microphone')
  }
  displayButtons()
  if ($('settings').open) settingsPreview()
}
async function changeDevice(video,id) {
  const key=video?'camera':'input'
  const previous=prefs[key]
  save(key,id)
  try {
    if (video?cam:mic) await setSource(video)
    else if (video?trialCam:trialMic) { stopTests();await checkDevice(video) }
  } catch {
    save(key,previous)
    $(key).value=previous
    permission(video?'camera':'microphone')
  }
}
$('input').onchange=e=>changeDevice(false,e.target.value)
$('camera').onchange=e=>changeDevice(true,e.target.value)
for(const name of ['noise','autoGain','ptt']) {
  $(name).checked=prefs[name]
  $(name).onchange=()=>{
    save(name,$(name).checked)
    if (name==='ptt') {holding=false; muted=!prefs.ptt; syncMic()}
    else changeDevice(false,prefs.input)
  }
}
async function syncMic() {
  const s=session
  displayButtons()
  if (!s) return
  try {
    if (mic) mic.enabled=!quiet()
    await s.conf.setMuted(quiet())
    if (s===session&&!quiet()&&!mic&&!micBusy) {
      micBusy=true
      displayButtons()
      await setSource(false)
      if (s===session && mic) {
        mic.enabled=!quiet()
        await s.conf.setMuted(quiet())
      }
    }
  } catch {
    if (session===s) {muted=true;permission('microphone')}
  } finally {micBusy=false;displayButtons()}
}
function toggleMic() {
  if (micBusy) return
  if (prefs.ptt) {
    notify('Для разговора удерживайте пробел. Изменить режим можно в настройках звука.')
    return
  } else muted=!muted
  microphoneClick(muted)
  syncMic()
}
async function toggleCamera() {
  if (camBusy) return
  camBusy=true
  const wasOn=!!cam
  displayButtons()
  try {
    if (cam) {
      sequence.camera++
      stop(cam)
      cam=null
      await session?.conf.setTrack('camera',null)
    } else await setSource(true)
    if (!!cam!==wasOn) {
      resetPoke()
      cameraClick(!!cam)
    }
  } catch {permission('camera')}
  finally {camBusy=false;displayButtons()}
}
all('[data-mic]',b=>b.onclick=toggleMic)
all('[data-camera]',b=>b.onclick=toggleCamera)

function setQualityUI() {
  for (const id of ['quality','shareQuality']) $(id).value=prefs.quality
  $('filmQuality').lastElementChild.textContent=prefs.quality==='auto'?'Авто':$('quality').selectedOptions[0].text
}
for(const id of ['quality','shareQuality']) {
  for (const [value,name] of qualities) $(id).add(new Option(name,value))
  $(id).onchange=async e=>{
    const mode=e.target.value
    const s=session
    const before=prefs.quality
    try {
      if (s?.share) await applyQuality(s.share.video,mode)
      if (s) await s.conf.setQuality(mode)
      save('quality',mode)
    } catch {
      if (s?.share) await applyQuality(s.share.video,before).catch(()=>{})
      notify('Не удалось изменить качество показа.')
    }
    setQualityUI()
  }
}
setQualityUI()

function shareButton() {
  const s=session
  if (!s) return
  const watching=s.stage.sharing&&!s.stage.sharing.local
  $('share').disabled=!!s.busy||(!s.share&&(!s.ready||!!watching||!devices?.getDisplayMedia))
  $('share').classList.toggle('blue',!!s.share)
  icon($('share').firstElementChild,s.share?'stop':'screen')
  $('share').lastElementChild.textContent=s.share?'Остановить':'Показ экрана'
  $('share').title=s.share?'Остановить показ (S)':watching?'Уже идёт демонстрация':'Показать экран (S)'
  if (watching && $('picker').open) $('picker').close()
}
async function stopSharing() {
  const s=session
  if (!s?.share) return
  const media=s.share
  s.share=null
  s.busy=true
  media.stop()
  shareButton()
  await Promise.allSettled([s.conf.setTrack('video',null),s.conf.setTrack('sound',null)])
  s.busy=false
  shareButton()
}
async function publish(id,pid) {
  const s=session
  if (!s?.ready || s.stage.sharing || s.busy) return
  s.busy=true
  shareButton()
  let media
  try {
    media=await capture({id,pid,quality:prefs.quality,warn:notify,ended:()=>{
      if (session===s&&media&&media===s.share) stopSharing()
    }})
    if (session!==s || s.stage.sharing) return media.stop()
    s.share=media
    await s.conf.setQuality(prefs.quality)
    await s.conf.setTrack('video',media.video)
    if (s.share===media && media.sound) await s.conf.setTrack('sound',media.sound)
  } catch (e) {
    if (session!==s) return
    if (media) await stopSharing()
    if (mac || e.name!=='NotAllowedError') notify(/[а-я]/i.test(e.message)?e.message:'Не удалось начать показ. Проверьте разрешение на запись экрана.')
  } finally {s.busy=false;shareButton()}
}
function sourceHint() {
  $('audioHelp').textContent=$('sourceAudio').value ?
    'Будут слышны все окна и вкладки выбранного приложения. Голоса участников звонка исключены.' :
    'Для звука выберите плеер или браузер. Без выбора передаётся только изображение.'
  if ($('sourceAudio').length===1) $('audioHelp').textContent='Нет источников звука. Проверьте доступ к записи экрана и звука в macOS, затем обновите список.'
}
$('sourceAudio').onchange=sourceHint
async function picker() {
  const s=session
  const list=$('sources')
  const audio=$('sourceAudio')
  const dialog=$('picker')
  if (!dialog.open) dialog.showModal()
  $('refreshRow').hidden=list.hidden=$('appAudio').hidden=!mac
  $('publish').disabled=!!mac
  $('screenPrivacy').hidden=true
  if (!mac) {
    $('audioHelp').textContent='Для показа со звуком выберите вкладку с видео и включите её звук в следующем окне. При показе всего экрана передаётся только изображение.'
    $('publish').onclick=()=>{ dialog.close();publish() }
    return
  }
  $('refresh').disabled=true
  $('audioHelp').textContent=''
  const loading=document.createElement('p')
  loading.textContent='Загружаем окна и экраны…'
  list.replaceChildren(loading)
  try {
    const {screens,windows,apps}=await mac.sources()
    if (session!==s || !dialog.open) return
    if (!screens.length && !windows.length) throw Error()
    list.replaceChildren()
    audio.replaceChildren(new Option('Без звука видео',''))
    for (const app of apps) audio.add(new Option(app.name,app.pid))
    for (const item of [...windows,...screens]) {
      const button=document.createElement('button')
      const img=document.createElement('img')
      img.src=item.thumbnail
      img.alt=''
      button.append(img,item.name)
      button.title=item.name
      button.onclick=()=>{
        list.querySelector('.selected')?.classList.remove('selected')
        button.classList.add('selected')
        audio.value=item.pid||''
        sourceHint()
        $('publish').disabled=false
        $('publish').onclick=()=>{dialog.close();publish(item.id,Number(audio.value))}
      }
      list.append(button)
    }
    sourceHint()
  } catch {
    loading.textContent='Разрешите приложению запись экрана и звука в настройках macOS и перезапустите его.'
    $('screenPrivacy').hidden=false
  } finally { $('refresh').disabled=false }
}
$('refresh').onclick=picker
$('picker').onclose=()=>$('sources').replaceChildren()
$('share').onclick=()=>session?.share?stopSharing():picker()

function connection(state,quality) {
  const active=state==='connected'
  const node=$('connection')
  node.classList.toggle('live',active)
  node.lastElementChild.textContent=active
    ? (['poor','lost'].includes(quality)?'Слабая связь':'На связи')
    : state==='reconnecting'?'Восстанавливаем связь…':'Подключение…'
  node.title=node.lastElementChild.textContent+' · Статистика связи'
}
function stats({rtt,width,height,fps,bitrate,loss}) {
  if (!session?.stage.sharing) return
  const values=[rtt+' мс']
  if (width) values.push(width+' × '+height,fps+' кадр/с',bitrate+' кбит/с','потери '+loss+'%')
  $('stats').hidden=false
  $('stats').textContent=values.join(' · ')
  $('resolution').textContent=height?height+'p · '+fps+' fps':''
}
async function refresh(s) {
  if (session!==s || s.refreshing) return
  s.refreshing=true
  try {
    const reply=await s.group.request('refresh')
    if (session!==s) return
    s.group.locked=reply.locked
    s.stage.lock()
  } catch(e) {
    if (session!==s) return
    if (e.code==='forbidden'||e.code==='expired') leave(e.message)
    else notify('Временная ошибка сети. Проверяем соединение.')
  } finally {s.refreshing=false}
}
function endReason(reason) {
  switch(reason) {
    case 'ROOM_CLOSED':case 'ROOM_DELETED':return 'Организатор завершил звонок.'
    case 'PARTICIPANT_REMOVED':return 'Организатор исключил вас из звонка.'
    default:return 'Связь прервалась. Попробуйте войти снова.'
  }
}
async function start(key) {
  if (session || camBusy) return
  sequence.camera++
  if (!window.RTCPeerConnection || !crypto.subtle) return notify('Для звонка нужен современный браузер с WebRTC и HTTPS.')
  play('cuckoo',.86,.8)
  const name=$('name').value.trim()
  save('name',name)
  const group=new Group(key)
  const s=session={group,ready:false,closed:false}
  s.conf=new Conference({
    onPeople:people=>{
      if (session!==s) return
      s.stage.update(people)
      shareButton()
      if (s.ready) connection('connected',people.find(p=>p.local)?.quality)
    },
    onMessage:(msg,id)=>{ if (session===s) s.stage.message(msg,id) },
    onState:(state,reason)=>{
      if (session!==s) return
      if (state==='closed') {
        if (s.started) leave(s.ending?'Звонок завершён.':endReason(reason),!!s.ending)
        return
      }
      s.ready=state==='connected'
      $('arcade').disabled=!s.ready
      if (s.ready) {
        s.started=true
        s.stage.arcade.records.sync()
      } else s.stage?.arcade.pause()
      connection(state)
      shareButton()
    },
    onError:notify,onStats:stats,
  })
  $('toast').hidden=true
  $('start').disabled=true
  $('start').lastElementChild.textContent='Подключение…'
  try {
    const info=await group.open(name||'Гость',prefs.avatar)
    if (s!==session) { group.request('leave').catch(()=>{});return }
    s.stage=new Stage(group,s.conf,()=>{
      stopSharing()
      notify('Другой участник уже начал показ.')
    })
    $('address').value=invite(group.key)
    $('lobby').hidden=true
    clearProps()
    stopEffects()
    $('room').hidden=false
    $('time').textContent='00:00'
    connection('connecting')
    shareButton()
    mac?.inCall(true)
    displayButtons()
    if (!quiet()) {
      try { await setSource(false) }
      catch {if (session===s) {muted=true;permission('microphone')}}
    }
    if (session!==s) return
    displayButtons()
    await s.conf.setMuted(quiet())
    if (cam) await s.conf.setTrack('camera',cam)
    await s.conf.setQuality(prefs.quality)
    if (prefs.output) await output(prefs.output)
    await s.conf.connect(info)
    if (session!==s) return
    const since=Date.now()
    s.timer=setInterval(()=>{
      const seconds=Math.floor((Date.now()-since)/1000)
      $('time').textContent=[Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':')
    },1000)
    s.heartbeat=setInterval(()=>refresh(s),45000)
  } catch(e) {
    if (session===s) leave(clean(e))
  } finally { $('start').disabled=false }
}
function leave(reason,ended=false) {
  const s=session
  if (!s) return
  session=null
  clearInterval(s.timer)
  clearInterval(s.heartbeat)
  mac?.inCall(false)
  s.conf.close()
  if (s.group.me&&!ended) s.group.request('leave').catch(()=>{})
  s.share?.stop()
  sequence.camera++
  sequence.voice++
  stop(mic)
  stop(cam)
  mic=cam=null
  holding=false
  s.stage?.destroy()
  stopTests()
  all('dialog[open]',d=>d.close())
  $('room').hidden=true
  $('lobby').hidden=false
  $('start').disabled=false
  $('address').value=''
  enter(reason&&!s.group.creating&&!s.started?s.group.key:undefined)
  displayButtons()
  if (reason) notify(reason)
}
$('hangup').onclick=()=>{
  const s=session
  if (!s) return
  if (s.group.host&&s.stage?.people.length>1) {
    ask('Завершить звонок?','Завершить для всех',async()=>{
      try {
        s.ending=true
        await s.group.request('end')
        if (session===s) leave('Звонок завершён.',true)
      } catch(e) { if (session===s) notify(e.message) }
    },'Выйти только мне',()=>leave())
  } else {
    if (s.group.host&&s.stage?.people.length===1) s.group.request('end').catch(()=>{})
    leave(undefined,s.group.host&&s.stage?.people.length===1)
  }
}
function releaseTalk() {
  if (!holding) return
  holding=false
  syncMic()
}
window.onblur=releaseTalk
window.addEventListener('pagehide',()=>{
  leave()
  sequence.camera++
  stop(cam);cam=null
  stopTests()
  displayButtons()
})
document.addEventListener('visibilitychange',()=>{
  if (!document.hidden && session?.ready) refresh(session)
})
document.onkeyup=e=>{if(e.code==='Space')releaseTalk()}
document.onkeydown=e=>{
  if (e.metaKey||e.altKey||e.ctrlKey||!session?.ready||document.querySelector('dialog[open]')) return
  const stage=session.stage
  if (e.code==='Escape') {
    if (!$('stickers').hidden) $('stickers').hidden=true
    else if (stage.cinema) stage.fullscreen(false)
    else stage.tab(null)
    return
  }
  if (['TEXTAREA','INPUT','SELECT'].includes(e.target.tagName)||e.isComposing) return
  if (stage.arcade.key(e)) return
  if (e.code==='Space'&&prefs.ptt) {
    e.preventDefault()
    if (!e.repeat) {holding=true;muted=false;syncMic()}
    return
  }
  if (e.repeat) return
  switch(e.code) {
    case 'KeyM':toggleMic();break
    case 'KeyV':toggleCamera();break
    case 'KeyS':$('share').click();break
    case 'KeyD':$('deafen').click();break
    case 'KeyF':stage.fullscreen();break
    case 'KeyT':e.preventDefault();$('chat').click();break
    case 'KeyG':e.preventDefault();$('arcade').click();break
  }
}
