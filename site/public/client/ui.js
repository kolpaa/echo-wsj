import {icon} from './icons.js'
export const $ = id=>document.getElementById(id)
export const all = (selector,fn)=>document.querySelectorAll(selector).forEach(fn)
export const mac = window.echoWSJ
if (mac) document.body.classList.add('mac')
const defaults = {theme:'day',name:'',avatar:0,input:'',output:'',camera:'',noise:true,autoGain:true,
  mirror:true,ptt:false,motion:true,fxMuted:false,fxLevel:40,gameMuted:false,quality:'auto',gainVoice:100,gainMovie:85}
export const prefs = {}
for (const [k,v] of Object.entries(defaults)) {
  const saved = localStorage.getItem('echo.'+k)
  prefs[k] = saved == null ? v : typeof v==='number' ? Number(saved) : typeof v==='boolean' ? saved==='true' : saved
}
export function save(k,value) {
  prefs[k]=value
  localStorage.setItem('echo.'+k,String(value))
}
export function avatar(el,n) {
  el.style.backgroundPosition = (n%4)*100/3+'% '+(n>3?100:0)+'%'
}
export function element(type,cls,text) {
  const node=document.createElement(type)
  if (cls) node.className=cls
  if (text) node.textContent=text
  return node
}
let timer
export function notify(message) {
  const toast=$('toast')
  const target=document.querySelector('dialog[open]') || document.body
  target.append(toast)
  toast.textContent=message
  toast.hidden=false
  clearTimeout(timer)
  timer=setTimeout(()=>toast.hidden=true,4000)
}
export function ask(question,yes,perform,alternative,altAction) {
  const modal=$('confirm')
  $('question').textContent=question
  $('yes').textContent=yes
  $('yes').onclick=()=>{modal.close();perform()}
  $('cancel').textContent=alternative || 'Отмена'
  $('cancel').onclick=()=>{modal.close();altAction?.()}
  modal.showModal()
  $('cancel').focus()
}
all('[data-close]',b=>b.onclick=()=>b.closest('dialog').close())
all('dialog',d=>{
  d.addEventListener('close',()=>{if (d.contains($('toast'))) document.body.append($('toast'))})
  d.onclick=e=>{
    if (e.target!==d) return
    const box=d.getBoundingClientRect()
    if (e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom) d.close()
  }
})
const dark=matchMedia('(prefers-color-scheme: dark)')
function theme(value) {
  const night=value==='night'||(value==='system'&&dark.matches)
  document.documentElement.classList.toggle('night',night)
  $('theme').value=value
  all('[data-theme]',b=>{
    icon(b.firstElementChild,night?'sun':'moon')
    b.title=night?'Светлая тема':'Тёмная тема'
    b.onclick=()=>theme(night?'day':'night')
  })
  save('theme',value)
}
dark.onchange=()=>theme(prefs.theme)
$('theme').onchange=e=>theme(e.target.value)
theme(prefs.theme)
for (const key of ['motion','mirror']) {
  $(key).checked=prefs[key]
  $(key).onchange=()=>{
    save(key,$(key).checked)
    document.body.classList.toggle(key,prefs[key])
  }
  $(key).onchange()
}
export function showMedia(el,...tracks) {
  const live=tracks.filter(Boolean)
  const before=el.srcObject?.getTracks()||[]
  if (before.length===live.length && before.every(t=>live.includes(t))) return
  el.srcObject=live.length?new MediaStream(live):null
  if (live.length) el.play().catch(e=>{ if(e.name==='NotAllowedError'&&!el.muted) $('listen').hidden=false })
}
