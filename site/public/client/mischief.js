import { $, prefs } from './ui.js'
import { play } from './sounds.js'

const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const moving=()=>prefs.motion && !reduced.matches
const active=new Map()

// Each prop owns one short scene. Another tap restarts just that prop.
function animate(el,frames,duration,delay=0){
  if (!moving()) return
  active.get(el)?.cancel()
  const a=el.animate(frames,{duration,delay,easing:'steps('+Math.ceil(duration/48)+')'})
  active.set(el,a)
  a.onfinish=()=>{if (active.get(el)===a) active.delete(el)}
}
export function clearProps(){
  for (const a of active.values()) a.cancel()
  active.clear()
  hits=0
}
reduced.addEventListener('change',clearProps)
$('motion').addEventListener('change',clearProps)

function bubble(el,delay){
  animate(el,[
    {opacity:0,transform:'rotate(18deg) scale(.25)'},
    {opacity:1,transform:'rotate(-9deg) scale(1.16)',offset:.15},
    {opacity:1,transform:'rotate(5deg)',offset:.76},
    {opacity:0,transform:'translateY(-8px) rotate(9deg)'}
  ],630,delay)
}

const logo=document.querySelector('.logo')
const hen=$('hen'), bird=$('bird'), orb=$('orb')
const antenna=document.querySelector('.antenna')
let squawks=0
$('squeeze').onclick=()=>{
  const take=squawks++%3
  play(['chicken','squawk','chicken'][take],[1,.87,.66][take])
  if (!moving()) return
  const box=logo.parentElement.getBoundingClientRect()
  const room=logo.offsetTop+box.top+logo.offsetHeight*.24
  const narrow=box.width<=410
  const size=Math.max(50,Math.min(narrow?box.width*.25:170,room-4))
  const left=box.width*(narrow?[.34,.3,.38]:[.34,.24,.44])[take]
  hen.style.width=size+'px'
  hen.style.top=logo.offsetHeight*.24-size+'px'
  hen.style.left=left+'px'
  // Fit the painted squawk between the two corners of the toolbar.
  const edge=document.querySelector('.top').getBoundingClientRect().left
  hen.lastElementChild.style.left=box.left+left+1.5*size>edge?'-38%':'76%'
  animate(logo,[
    {rotate:'0deg'}, {rotate:'5deg',translate:'0 7%'}, {rotate:'-6deg'},
    {rotate:'3deg'}, {rotate:'-2deg'}, {rotate:'0deg',translate:'0'}
  ],630)
  animate(document.querySelector('.cord'),{scale:['1','1 .6','1 1.15','1']},610)
  const pose=(offset,y,frame,turn)=>({
    offset,backgroundPosition:frame*50+'% 0',transform:'translateY('+y+'%) rotate('+turn+'deg)'
  })
  animate(hen.firstElementChild,[
    pose(0,101,0,0),pose(.12,9,0,-6),pose(.12,3,1,-2),pose(.26,0,1,7),
    pose(.36,6,1,-4),pose(.45,1,1,5),pose(.45,2,2,8),pose(.7,3,2,-3),
    pose(.7,4,0,-5),pose(.85,8,0,5),pose(1,104,0,0)
  ],1450)
  bubble(hen.lastElementChild,150)
}

let hits=0
export function resetPoke(){
  hits=0
  for (const el of [$('myFace'),$('fish'),$('pow')]) active.get(el)?.cancel()
}
$('poke').onclick=()=>{
  if ($('myFace').hidden) return
  const hit=hits++%3
  play(['squeak','spring','bonk'][hit],hit===1?1.27:1)
  if (!moving()) return
  const face=$('myFace')
  for (const el of [face,...document.querySelector('.sparks').children]){
    for (const a of el.getAnimations()) if (!a.animationName) a.cancel()
  }
  active.get($('fish'))?.cancel()
  const poses=[
    ['none','scale(1.18,.54) translateY(36%)','scale(.76,1.22) rotate(-8deg)','scale(1.06,.9)','none'],
    ['none','scaleY(.5)','rotate(130deg) scale(.83)','rotate(310deg) scale(1.12)','rotate(360deg)'],
    ['none','none','translateX(-22%) rotate(-31deg) scale(.75,1.1)','rotate(14deg)','none']
  ]
  const length=[475,660,680][hit]
  animate(face,poses[hit].map((transform,i)=>({
    transform,backgroundImage:'url(./cast-'+(i===2?'blink':'talk')+'.webp)',easing:'steps(3)'
  })),length)
  if (hit===2){
    animate($('fish'),[
      {transform:'translate(215%,-80%) rotate(29deg)',opacity:1},
      {transform:'translate(1%,0) rotate(-24deg)',opacity:1,offset:.36},
      {transform:'translate(-77%,-52%) rotate(-87deg)',opacity:1,offset:.63},
      {transform:'translate(-138%,210%) rotate(-200deg)',opacity:1}
    ],680)
  }
  bubble($('pow'),hit===2?190:0)
}

function worm(){
  animate($('worm'),[
    {clipPath:'inset(100% 0 0)',transform:'translateY(7px)',opacity:1},
    {clipPath:'inset(0% 0 0)',transform:'rotate(-7deg)',opacity:1,offset:.18},
    {clipPath:'inset(0% 0 0)',transform:'rotate(9deg)',opacity:1,offset:.38},
    {clipPath:'inset(0% 0 0)',transform:'rotate(-9deg)',opacity:1,offset:.55},
    {clipPath:'inset(0% 0 0)',transform:'rotate(6deg)',opacity:1,offset:.79},
    {clipPath:'inset(100% 0 0)',transform:'translateY(7px)',opacity:0}
  ],1220)
}
$('knock').onclick=()=>{
  play('cuckoo',1.22)
  worm()
}
orb.onclick=()=>{
  const asleep=document.documentElement.classList.contains('night')
  play(asleep?'robot':'duck',asleep ? .64 : 1)
  animate(orb,asleep?
    {rotate:['0deg','-100deg','-112deg','15deg','0deg'],translate:['0','0 55%','0 55%','0']}:
    {rotate:['0deg','-35deg','360deg','350deg','360deg'],scale:['1','.8','1.24','1']},910)
  if(!asleep) bubble($('skyQuack'),90)
}
bird.onclick=()=>{
  play('fart',.86)
  if (!moving()) return
  animate(bird,{rotate:['0deg','-31deg','18deg','0deg'],translate:['0','0 -32%','0']},550)
  const splat=$('splat')
  active.get(splat)?.cancel()
  const a=bird.getBoundingClientRect(),b=splat.getBoundingClientRect()
  const dx=a.x+a.width*.55-b.x-b.width/2,dy=a.y+a.height*.65-b.y-b.height/2
  animate(splat,[
    {transform:'translate('+dx+'px,'+dy+'px) scale(.22)',opacity:1},
    {transform:'translate('+dx*.35+'px,'+dy*.76+'px) scale(.36)',opacity:1,offset:.18},
    {transform:'scale(.42)',opacity:1,offset:.32},
    {transform:'scale(1.35,.86)',opacity:1,offset:.39},
    {transform:'scale(1)',opacity:1,offset:.5},
    {transform:'translateY(9%)',opacity:1,offset:.86},
    {transform:'translateY(53%) scale(.6,1.1)',opacity:0}
  ],1720)
}

$('name').addEventListener('input',()=>{
  const n=$('name').value.length
  animate(document.querySelector('.note'),{rotate:['0deg',n%2?'1deg':'-1deg','0deg']},145)
  if (n && n%5===0) worm()
})
export function microphoneClick(muted){
  if ($('lobby').hidden) return
  play('click',muted ? .66 : 1.28)
  animate(antenna,{rotate:['0deg',muted?'-24deg':'18deg','-7deg','6deg','0deg']},510)
  animate(document.querySelector('.lampStrip'),{filter:['brightness(1)','brightness(.2)','brightness(1.7)','none']},360)
}
export function cameraClick(on){
  if ($('lobby').hidden) return
  play('rattle',on?1.23:.82,.7)
  animate($('shutter'),{opacity:[0,1,1,0],scale:['1 0','1 1','1 0']},300)
}

// Keep all hover effects silent. Controls that may fail play only on success.
document.addEventListener('click',e=>{
  // The theme switch has already replaced the SVG under the pointer.
  const b=e.composedPath().find(node=>node instanceof HTMLButtonElement)
  if(!b || $('lobby').hidden) return
  if (b.matches('[data-theme]')){
    play('switch',document.documentElement.classList.contains("night") ? .82 : 1.23,.7)
    animate(orb,{rotate:['-160deg','12deg','0deg'],scale:['.22','1.1','1']},560)
  } else if (b.id==='join') play('flap',1.3,.82)
  else if (b.matches('[data-settings]')) play('rattle',.93,.7)
  else if (b.matches('[data-tab],[data-close],#back')) play('click',b.hasAttribute("data-close") ? .72 : 1.47,.56)
  else if (b.matches('.arrow')) animate(b.lastElementChild,{scale:['1','.55 1.4','1.13 .8','1']},340)
})
