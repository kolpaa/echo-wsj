import { $,prefs,save,avatar,element } from './ui.js'
import { icon } from './icons.js'
import { play } from './sounds.js'
import { Gravity } from './gravity.js'
import { GameArt } from './game-art.js'
import { Records } from './records.js'

const keys={ArrowLeft:'left',ArrowRight:'right',ArrowDown:'down',ArrowUp:'cw',KeyZ:'ccw',KeyX:'cw'}
const moves=new Map([...document.querySelectorAll('[data-move]')].map(b=>[b.dataset.move,b]))
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const cabinet=$('cabinet')

export class Arcade {
  mode='ready'
  people=[]
  held=new Map()
  events=new AbortController()
  constructor(stage){
    this.stage=stage
    this.records=new Records(stage.group.me,msg=>stage.conf.send(msg),(id,score)=>{
      const badge=stage.items.get(id)?.record
      if(badge){
        badge.hidden=false
        badge.textContent=score
      }
      if(!cabinet.hidden)this.rank()
    })
    const listen=(target,type,fn)=>target.addEventListener(type,fn,{signal:this.events.signal})
    listen($('gameClose'),'click',()=>{stage.tab(null);$('arcade').focus()})
    listen($('gamePause'),'click',()=>this.toggle())
    listen($('gameStart'),'click',()=>this.start())
    for(const id of ['scrap','shaft'])listen($(id),'load',()=>{
      if(this.art&&!cabinet.hidden)this.art.draw(this.game)
    })
    listen($('boss'),'click',()=>{
      this.sound('meow',.7+Math.random()*.9)
      if(prefs.motion&&!reduced.matches)
        $('boss').animate({transform:['none','rotate(-17deg) scale(1.35,.8)','rotate(15deg) scale(.8,1.3)','none']},
          {duration:480,easing:'steps(9)'})
      $('gameStart').focus({preventScroll:true})
    })
    listen($('dustbin'),'click',()=>{ this.cheer(); this.sound('fart',.85) })
    listen($('gameMute'),'click',()=>{
      save('gameMuted',!prefs.gameMuted)
      this.audioButton()
      this.sound('bubbles',1.25)
    })
    listen($('effectsLevel'),'input',()=>this.audioButton())
    listen(window,'blur',()=>this.pause())
    listen(document,'visibilitychange',()=>{if(document.hidden)this.pause()})
    listen(document,'focusin',e=>{if(e.target.closest('dialog'))this.pause()})
    listen(document,'keyup',e=>this.release(e.code))
    for(const [move,button] of moves){
      listen(button,'pointerdown',e=>{
        if(e.button!==0 || this.mode!=='playing')return
        e.preventDefault()
        button.setPointerCapture(e.pointerId)
        this.press(e.pointerId,move)
      })
      listen(button,'lostpointercapture',e=>this.release(e.pointerId))
      listen(button,'contextmenu',e=>e.preventDefault())
      listen(button,'click',e=>{
        if(e.detail===0 && this.mode==='playing'){
          this.press('click',move)
          this.release('click')
        }
      })
    }
    $('arcade').disabled=true
    this.audioButton()
  }
  audioButton(){
    const silent=this.stage.deaf||this.stage.sharing
    const disabled=!!(silent||prefs.fxMuted||!prefs.fxLevel)
    const muted=disabled||prefs.gameMuted
    const button=$('gameMute')
    if(this.lastMuted===muted && this.lastDisabled===disabled && this.silent===!!silent)return
    this.silent=!!silent
    this.lastMuted=muted
    this.lastDisabled=disabled
    icon(button.firstElementChild,muted?'quiet':'volume')
    button.disabled=disabled
    button.title=silent?'Эффекты временно отключены':disabled?'Звуки интерфейса отключены в настройках':muted?'Включить звуки игры':'Выключить звуки игры'
    button.setAttribute('aria-pressed',String(!muted))
  }
  sound(cue,speed=1){
    if(!prefs.gameMuted)play(cue,speed,.46)
  }
  update(people){
    const previous=this.people
    this.people=people
    if(people.length===previous.length && people.every((p,i)=>{
      const old=previous[i]
      return old.id===p.id && old.name===p.name && old.avatar===p.avatar
    }))return
    this.records.update(people)
    if(!cabinet.hidden)this.rank()
  }
  rank(){
    const scores=this.records.best
    const score=p=>scores.get(p.id)||0
    const order=this.people.slice().sort((a,b)=>score(b)-score(a)||a.id.localeCompare(b.id))
    const list=$('standings')
    const scroll=list.scrollTop
    let place=1
    list.replaceChildren(...order.map((p,i)=>{
      const item=element('li',p.local?'mine':'')
      const face=element('span','avatar')
      avatar(face,p.avatar)
      const name=element('span','player',p.local?'Вы':p.name)
      name.title=p.name
      if(i && score(p)!==score(order[i-1]))place=i+1
      item.append(element('span','rank',score(p)?String(place):'·'),face,name,element('b','points',String(score(p)||'—')))
      return item
    }))
    list.scrollTop=scroll
  }
  show(open){
    $('arcade').setAttribute('aria-expanded',String(open))
    $('arcade').classList.toggle('pushed',open)
    cabinet.hidden=!open
    if(!open){this.pause();return}
    this.art??=new GameArt($('chute'),$('upNext'),$('scrap'),$('shaft'))
    this.rank()
    this.display()
    this.render()
    $('gameStart').focus({preventScroll:true})
  }
  display(){
    const mode=this.mode
    cabinet.dataset.mode=mode
    for(const b of moves.values())b.disabled=mode!=='playing'
    const pause=$('gamePause')
    pause.disabled=mode==='ready'||mode==='over'
    pause.title=mode==='paused'?'Продолжить (P)':'Пауза (P)'
    pause.setAttribute('aria-label',mode==='paused'?'Продолжить':'Пауза')
    icon(pause.firstElementChild,mode==='paused'?'resume':'pause')
    if(mode==='playing')return
    $('gameStatus').textContent=mode==='over'?'Бак забит!':mode==='paused'?'Пауза':''
    $('gameHint').textContent=mode==='ready'?'Заполняй ряды без дыр!':'Очки: '+this.game.score
    $('gameStart').textContent=mode==='over'?'Ещё раз':mode==='paused'?'Продолжить':'Пуск!'
  }
  start(){
    if(cabinet.hidden||this.mode==='playing')return
    if(this.mode!=='paused')this.game=new Gravity()
    this.mode='playing'
    this.display()
    this.render()
    this.sound('switch',1.6)
    this.last=performance.now()
    this.frame=requestAnimationFrame(t=>this.tick(t))
  }
  pause(){
    if(this.mode!=='playing')return
    this.stop()
    this.mode='paused'
    this.display()
  }
  toggle(){
    if(this.mode==='playing'){
      this.pause()
      $('gameStart').focus({preventScroll:true})
    }
    else if(this.mode==='paused')this.start()
  }
  stop(){
    cancelAnimationFrame(this.frame)
    for(const key of this.held.keys())this.release(key)
  }
  key(e){
    if(cabinet.hidden || !this.stage.alive || e.shiftKey)return false
    const action=keys[e.code]
    if(e.code==='KeyP'){
      if(!e.repeat)this.toggle()
    }else if(action&&this.mode==='playing'){
      if(!e.repeat)this.press(e.code,action)
    }else return false
    e.preventDefault()
    return true
  }
  press(key,action){
    this.held.set(key,action)
    moves.get(action).classList.add('held')
    const g=this.game
    if(action==='left'||action==='right'){
      this.dir=action
      this.repeatIn=240
      g.move(action==='left'?-1:1)
    }else if(action==='down'){
      if(this.soft)return
      this.soft=true
      this.afterStep(g.tapDown())
      return
    }else if(g.rotate(action==='cw'?1:-1))this.sound('click',1.5)
    this.render()
  }
  release(key){
    const action=this.held.get(key)
    if(!action)return
    this.held.delete(key)
    const held=[...this.held.values()]
    this.soft=held.includes('down')
    if(!held.includes(action))moves.get(action).classList.remove('held')
    if(this.dir===action)this.dir=held.reverse().find(x=>x==='left'||x==='right')
  }
  tick(time){
    if(this.mode!=='playing')return
    const dt=Math.max(0,Math.min(time-this.last,100))
    this.last=time
    const g=this.game
    let dirty=false
    if(this.dir && (this.repeatIn-=dt)<=0){
      this.repeatIn+=95
      dirty=g.move(this.dir==='left'?-1:1)
    }
    const before=g.active?.y
    const land=g.step(dt,this.soft)
    if(dirty||land||g.active?.y!==before||g.over)this.afterStep(land)
    if(this.mode==='playing')this.frame=requestAnimationFrame(t=>this.tick(t))
  }
  afterStep(land){
    const g=this.game
    if(land){
      this.art.land(g.board)
      if(land.rows){
        this.cheer(true)
        this.sound(land.rows>1?'cuckoo':'ding',1+land.rows*.08)
      }else if(!g.over)this.sound('drop',.76)
    }
    this.render()
    if(g.over){
      this.mode='over'
      this.stop()
      this.display()
      this.sound('squawk',.73)
      $('gameStart').focus({preventScroll:true})
    }
  }
  render(){
    this.art.draw(this.game)
    const {score=0,lines=0,level=1}=this.game||{}
    if(score!==this.score){
      this.score=score
      $('gameScore').textContent=score
      this.records.record(this.stage.group.me,score)
    }
    $('gameLines').textContent=lines
    $('gameLevel').textContent=level
  }
  cheer(crush=false){
    const bin=$('dustbin')
    clearTimeout(this.cheerTimer)
    bin.classList.add('cheering')
    bin.classList.toggle('crushing',crush)
    this.cheerTimer=setTimeout(()=>bin.classList.remove('cheering','crushing'),790)
    if(prefs.motion&&!reduced.matches){
      for(const a of bin.getAnimations())a.cancel()
      bin.animate({transform:['none','scale(1.13,.77)','translateY(-21%) rotate(9deg)','rotate(-8deg)','none']},
        {duration:485,easing:'steps(11)'})
    }
  }
  destroy(){
    this.show(false)
    this.stop()
    this.events.abort()
    this.records.destroy()
    clearTimeout(this.cheerTimer)
    $('dustbin').classList.remove('cheering','crushing')
    $('standings').replaceChildren()
    $('arcade').disabled=true
  }
}
