import { $, all, prefs, save, notify, avatar, element, mac, showMedia, ask } from './ui.js'
import {icon} from './icons.js'
import {play,quietEffects,stopEffects} from './sounds.js'
import {Arcade} from './arcade.js'

// Keep the emoji on the wire so clients with older artwork can still react.
const reactions=['👍','❤️','😂','🔥','👏','😮']
const reactionNames=['Класс','Любовь','Смешно','Огонь','Аплодисменты','Ого']
function sticker(emoji){
  const n=reactions.indexOf(emoji)
  const sprite=element('b','sticker',emoji)
  sprite.dataset.gesture=['nod','beat','laugh','flame','clap','gasp'][n]
  sprite.style.backgroundPosition=n*20+'% 0'
  sprite.setAttribute('role','img')
  sprite.setAttribute('aria-label',reactionNames[n])
  return sprite
}
function face(person) {
  const view=element('div','avatar')
  avatar(view,person.avatar)
  return view
}
function symbol(name) {
  const i=element('i')
  icon(i,name)
  return i
}
function button(name,title,fn,cls) {
  const b=element('button',cls)
  b.setAttribute('aria-label',title)
  b.title=title
  b.append(symbol(name))
  b.onclick=fn
  return b
}
export function audioElements() {
  return [$('screen'),...$('audioPlayers').children]
}
export async function output(id) {
  if (!$('screen').setSinkId) return
  const players=audioElements()
  try {
    await Promise.all(players.map(el=>el.setSinkId(id)))
    save('output',id)
  } catch {
    await Promise.allSettled(players.map(el=>el.setSinkId('')))
    save('output','')
    $('output').value=''
    notify('Выбранный выход недоступен. Используется системный звук.')
  }
}

function tile(person,pin) {
  const view=element('div','tile')
  const camera=element('video')
  camera.autoplay=camera.muted=camera.playsInline=true
  camera.hidden=true
  const tag=element('div','tag')
  tag.append(symbol('mic'),element('span',null,person.name+(person.local?' · вы':'')))
  view.classList.toggle('local',person.local)
  const focus=button('pin','Закрепить',()=>pin(person.id),'pin')
  view.append(face(person),camera,tag,focus)
  const voice=element('audio')
  if (!person.local) {
    voice.autoplay=true
    voice.muted=true
    $('audioPlayers').append(voice)
  }
  $('tiles').append(view)
  return {view,camera,voice,focus,tag}
}

function channels(person,id,onGain) {
  const row=element('div','level')
  const label=element('label')
  const out=element('output')
  const input=element('input')
  label.htmlFor=input.id='gain-'+id
  label.append(face(person),element('span',null,person.name))
  input.type='range'
  input.min=0
  input.max=100
  input.value=100
  out.value='100%'
  input.oninput=()=>{
    out.value=input.value+'%'
    onGain(Number(input.value)/100)
  }
  row.append(label,out,input)
  $('individual').append(row)
  return row
}

export class Stage {
  constructor(group,conf,onConflict) {
    this.group=group
    this.conf=conf
    this.onConflict=onConflict
    this.items=new Map()
    this.people=[]
    this.deaf=false
    this.unread=0
    this.alive=true
    this.arcade=new Arcade(this)
    this.bind()
    this.volume()
    this.lock()
    this.tab(null)
    this.update([])
  }
  bind() {
    for(const id of ['gainVoice','gainMovie','quickGain']) {
      const input=$(id)
      input.oninput=()=>{
        save(id==='quickGain'?'gainMovie':id,Number(input.value))
        this.volume()
      }
    }
    $('deafen').onclick=()=>{
      this.deaf=!this.deaf
      this.volume()
    }
    $('lock').onclick=async()=>{
      const next=!this.group.locked
      $('lock').disabled=true
      try {
        await this.group.request(next?'lock':'unlock')
        this.group.locked=next
        this.lock()
        notify(next?'Вход для новых участников закрыт.':'Теперь можно подключаться по ссылке.')
      } catch(e) { notify(e.message) }
      finally { $('lock').disabled=false }
    }
    $('listen').onclick=()=>{
      $('listen').hidden=true
      for (const el of audioElements()) if (el.srcObject) el.play().catch(()=>notify('Проверьте устройство вывода.'))
    }
    all('[data-panel]',b=>b.onclick=()=>this.tab(this.panel===b.dataset.panel?null:b.dataset.panel))
    $('hidePanel').onclick=()=>this.tab(null)
    $('expand').onclick=$('screen').ondblclick=()=>this.fullscreen()
    $('react').onclick=()=>$('stickers').hidden=!$('stickers').hidden
    $('stickers').replaceChildren()
    for (const emoji of reactions) {
      const b=element('button')
      b.append(sticker(emoji))
      b.title=reactionNames[reactions.indexOf(emoji)]
      b.onclick=()=>{
        $('stickers').hidden=true
        this.post({type:'reaction',emoji})
      }
      $('stickers').append(b)
    }
    $('chatForm').onsubmit=async e=>{
      e.preventDefault()
      const text=$('message').value.trim()
      if (!text) return
      $('message').value=''
      if (!(await this.post({type:'chat',text})) && !$('message').value) $('message').value=text
      $('message').focus()
    }
    $('message').onkeydown=e=>{
      if (e.key==='Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        $('chatForm').requestSubmit()
      }
    }
    $('stage').onpointermove=()=>this.wake()
    $('room').onpointerdown=e=>{
      this.wake()
      if (!$('reactBox').contains(e.target)) $('stickers').hidden=true
    }
    document.onfullscreenchange=()=>{
      if (!document.fullscreenElement && !mac) $('room').classList.remove('cinema')
    }
  }

  level(person,item) {
    if (person.local) return
    item.gain=1
    item.level=channels(person,person.id,gain=>{item.gain=gain;this.volume()})
    if (prefs.output && item.voice.setSinkId) {
      item.voice.setSinkId(prefs.output).catch(()=>output('')).finally(()=>{
        if (this.alive) { item.routed=true; this.volume() }
      })
    } else item.routed=true
  }

  volume() {
    quietEffects(this.deaf || !!this.sharing)
    this.arcade.audioButton()
    const {gainVoice,gainMovie}=prefs
    for (const item of this.items.values()) {
      if (item.gain===undefined) continue
      item.voice.volume=item.gain*gainVoice/100
      item.voice.muted=this.deaf || !item.routed
    }
    $('screen').volume=gainMovie/100
    $('screen').muted=this.deaf || !this.sharing || this.sharing.local
    for (const key of ['gainVoice','gainMovie']) {
      $(key).value=prefs[key]
      $(key).previousElementSibling.value=prefs[key]+'%'
    }
    $('quickGain').value=gainMovie
    icon($('deafen').firstElementChild,this.deaf?'quiet':'headphones')
    icon($('mix').firstElementChild,this.deaf?'quiet':'sliders')
    $('deafen').lastElementChild.textContent=this.deaf?'Включить звук':'Отключить звук'
  }

  person(person) {
    const row=element('div','person')
    const identity=element('div','identity')
    const role=person.host?'Организатор':'Участник'
    const label=element('span',null,person.name+(person.local?' · вы':''))
    label.title=person.name+' — '+role
    identity.append(label)
    if (person.host) identity.append(symbol('crown'))
    const record=element('span','record')
    record.hidden=true
    record.title='Хламопад · рекорд в этом звонке'
    const status=symbol('off')
    row.append(face(person),identity,record,status)
    if (!person.local && this.group.host) {
      row.append(button('x','Исключить из звонка',()=>{
        ask('Исключить участника «'+person.name+'»?','Исключить',async()=>{
          try {
            await this.group.request('remove',{target:person.id})
            notify('Участник исключён. Чтобы никто не вошёл по старой ссылке, закройте вход.')
          } catch(e) { notify(e.message) }
        })
      }))
    }
    $('participants').append(row)
    return {row,status,record}
  }

  lock() {
    $('lock').hidden=!this.group.host
    const locked=this.group.locked
    $('lock').lastElementChild.textContent=locked?'Открыть вход':'Закрыть вход'
    icon($('lock').firstElementChild,locked?'lock':'unlock')
    $('copy').disabled=$('copyLink').disabled=locked
    $('waiting').querySelector('h2').textContent=locked?'Вход закрыт':'Звонок создан'
    $('waiting').querySelector('p').textContent=locked?'Организатор может открыть вход в разделе участников.':'Отправьте друзьям ссылку на вход'
    $('waiting').querySelector('.inviteBox').hidden=locked
  }

  update(people) {
    this.people=people
    const ids=new Set(people.map(p=>p.id))
    for (const [id,item] of this.items) {
      if (ids.has(id)) continue
      showMedia(item.camera)
      showMedia(item.voice)
      item.view.remove()
      item.row.remove()
      item.level?.remove()
      item.voice.remove()
      this.items.delete(id)
    }
    const presenters=people.filter(p=>p.tracks.video).sort((a,b)=>a.id<b.id?-1:1)
    if (presenters.length>1 && presenters.slice(1).some(p=>p.local)) this.onConflict()
    this.sharing=presenters[0]
    if (this.focus && (!ids.has(this.focus)||this.sharing||people.length===1)) {
      this.focus=null
      this.conf.setFocus(null)
    }
    for (const p of people) {
      let item=this.items.get(p.id)
      if (!item) {
        item={...tile(p,id=>this.pin(id)),...this.person(p)}
        this.items.set(p.id,item)
        this.level(p,item)
      }
      if (!p.local) showMedia(item.voice,p.tracks.voice)
      showMedia(item.camera,p.tracks.camera)
      item.camera.hidden=!p.tracks.camera
      item.view.firstElementChild.hidden=!!p.tracks.camera
      item.view.classList.toggle('talking',p.speaking)
      item.row.classList.toggle('talking',p.speaking)
      item.view.classList.toggle('muted',!p.tracks.voice)
      for (const i of [item.status,item.tag.firstElementChild]) icon(i,p.tracks.voice?'mic':'off')
      const pinned=this.focus===p.id
      item.view.classList.toggle('pinned',pinned)
      item.focus.classList.toggle('active',pinned)
      item.focus.title=pinned?'Открепить':'Закрепить'
    }
    const n=people.length
    const grid=$('tiles').style
    // Use two grid tracks per tile to centre an incomplete last row.
    for (const [mode,cols] of [['wide',n<3?Math.max(n,1):n<5?2:n<10?3:4],['compact',n<4?1:n<9?2:3]]) {
      grid.setProperty('--cols-'+mode,2*cols)
      const rest=n%cols
      let i=0
      for (const {view} of this.items.values()) {
        view.style.setProperty('--start-'+mode,i++===n-rest ? 1+cols-rest : 'auto')
      }
    }
    grid.setProperty('--side',Math.max(n-1,1))
    $('count').textContent=n
    this.arcade.update(people)
    const alone=n===1&&!this.sharing
    $('waiting').hidden=!alone
    $('stage').classList.toggle('solo',alone)
    $('stage').classList.toggle('focused',!!this.focus)
    this.movie()
    this.volume()
  }

  pin(id) {
    this.focus=this.focus===id?null:id
    this.conf.setFocus(this.focus)
    this.update(this.people)
  }

  movie() {
    const owner=this.sharing
    const screen=$('screen')
    $('movie').hidden=!owner
    $('stage').classList.toggle('sharing',!!owner)
    if (owner) {
      // Only remote movie audio enters a player. A presenter sees a silent preview.
      const {video,sound}=owner.tracks
      screen.muted=this.deaf||owner.local
      showMedia(screen,video,owner.local?null:sound)
      $('filmVolume').hidden=owner.local||!sound
      $('filmQuality').hidden=!owner.local
      $('presenter').textContent=(owner.local?'Ваш экран':'Экран · '+owner.name)+(sound?'':' · без звука')
      if (this.lastPresenter!==owner.id) this.wake()
    } else {
      showMedia(screen)
      $('stats').hidden=true
      $('resolution').textContent=''
      if (this.cinema) this.fullscreen(false)
    }
    this.lastPresenter=owner?.id
  }

  async post(msg) {
    if (this.people.length<2) { notify('Пока в звонке только вы.');return false }
    try {
      await this.conf.send(msg)
      this.message(msg,this.group.me)
      return true
    } catch { notify('Сообщение не отправлено. Проверьте соединение.');return false }
  }

  message(msg,id) {
    const person=this.people.find(p=>p.id===id)
    if (!person) return
    if (msg.type==='junkBest'||msg.type==='junkAsk') return this.arcade.records.receive(msg,id)
    if (msg.type==='reaction' && reactions.includes(msg.emoji)) {
      if (person.local) play(['drop','ding','squeak','rattle','flap','spring'][reactions.indexOf(msg.emoji)],1,.58)
      const bubble=element('div')
      bubble.append(sticker(msg.emoji),element('span',null,person.name))
      const queue=$('reactions')
      if (queue.children.length>=4) queue.firstElementChild.remove()
      queue.append(bubble)
      setTimeout(()=>bubble.remove(),3200)
    }
    if (msg.type!=='chat' || typeof msg.text!=='string' || !msg.text.trim() || msg.text.length>2000) return
    const el=element('article','message')
    const head=element('div','who')
    const time=new Date().toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'})
    head.append(face(person),element('b',null,person.local?'Вы':person.name),element('time',null,time))
    el.append(head,element('p',null,msg.text))
    $('emptyChat').hidden=true
    const log=$('messages')
    const follow=log.scrollHeight-log.scrollTop-log.clientHeight<45 || person.local
    log.append(el)
    if (log.children.length>301) log.children[1].remove()
    if (follow) log.scrollTop=log.scrollHeight
    if (this.panel!=='chat' && !person.local) {
      $('unread').hidden=false
      $('unread').textContent=Math.min(++this.unread,99)
    }
  }
  tab(name) {
    if (name && this.cinema) this.fullscreen(false)
    this.panel=name
    this.arcade.show(name==='arcade')
    $('panel').hidden=!name||name==='arcade'
    $('panelTitle').textContent=({chat:'Чат',people:'Участники',mix:'Микшер'})[name]||''
    for (const id of ['chat','people','mix']) {
      $(id+'Pane').hidden=name!==id
      $(id).classList.toggle('pushed',name===id)
    }
    if (name==='chat') {
      this.unread=0
      $('unread').hidden=true
      $('messages').scrollTop=$('messages').scrollHeight
      $('message').focus()
    }
  }
  get cinema(){return $('room').classList.contains('cinema')}
  async fullscreen(value=!this.cinema) {
    if (value && !this.sharing) return
    if (value) this.tab(null)
    $('room').classList.toggle('cinema',value)
    $('expand').title=value?'Свернуть (Esc)':'Во весь экран (F)'
    this.wake()
    try {
      if (mac) await mac.setFullScreen(value)
      else if (value) await document.documentElement.requestFullscreen()
      else if (document.fullscreenElement) await document.exitFullscreen()
    } catch { /* the in-window layout remains usable */ }
  }
  wake() {
    $('room').classList.remove('idle')
    clearTimeout(this.idle)
    if (this.sharing) this.idle=setTimeout(()=>$('room').classList.add('idle'),2800)
  }
  destroy() {
    this.alive=false
    if (this.cinema) this.fullscreen(false)
    clearTimeout(this.idle)
    this.update([])
    this.arcade.destroy()
    stopEffects()
    quietEffects(false)
    $('unread').hidden=$('listen').hidden=$('stickers').hidden=true
    $('message').value=''
    $('emptyChat').hidden=false
    $('messages').replaceChildren($('emptyChat'))
    $('reactions').replaceChildren()
    $('room').classList.remove('idle')
    document.onfullscreenchange=null
  }
}
