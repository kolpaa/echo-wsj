import { $, prefs, save } from './ui.js'
import { icon } from './icons.js'

// Local Foley. Start and length in ms, with 45 ms of silence between clips.
const bank={
  click:[0,159],drop:[204,220],spring:[469,410],rattle:[924,380],
  duck:[1349,310],bonk:[1704,340],fart:[2089,273],squeak:[2407,214],
  ding:[2666,381],bubbles:[3092,340],cuckoo:[3477,518],switch:[4040,551],
  chicken:[4636,693],squawk:[5374,564],meow:[5983,1083],robot:[7111,648],flap:[7804,691]
}
let ctx, decoded, playing, suppressed=false, request=0
// XHR also works with the file: URL of the packaged, offline Mac app.
const data=new Promise(resolve=>{
  const xhr=new XMLHttpRequest()
  xhr.open('GET','./effects.wav')
  xhr.responseType='arraybuffer'
  xhr.onload=()=>resolve(xhr.response)
  xhr.onerror=()=>resolve(null)
  xhr.send()
})

export function stopEffects(){
  request++
  if (!playing) return
  const {source,gain}=playing
  playing=null
  gain.gain.setTargetAtTime(0,ctx.currentTime,.004)
  source.stop(ctx.currentTime+.02)
}

// Never put interface sounds in a microphone, share track or remote player.
export function quietEffects(quiet){
  suppressed=quiet
  if (quiet) stopEffects()
}

export async function play(name,rate=1,level=1){
  if (suppressed || prefs.fxMuted || !prefs.fxLevel || document.hidden) return
  const ticket=++request
  const since=performance.now()
  try {
    ctx??=new AudioContext({latencyHint:'interactive'})
    if (ctx.state!=='running') await ctx.resume()
    if (ctx.setSinkId && ctx.sinkId!==prefs.output) await ctx.setSinkId(prefs.output)
    decoded??=data.then(bytes=>bytes && ctx.decodeAudioData(bytes))
    const buffer=await decoded
    // Rapid input may overtake decoding or an output switch. Discard old cues.
    if (!buffer || ticket!==request || performance.now()-since>450) return
    const [offset,length]=bank[name]
    const source=ctx.createBufferSource(), gain=ctx.createGain()
    source.buffer=buffer
    source.playbackRate.value=rate
    gain.gain.value=Math.min(1,Math.max(0,prefs.fxLevel/100))*level
    source.connect(gain).connect(ctx.destination)
    source.onended=()=>{
      if (playing?.source===source) playing=null
      source.disconnect()
      gain.disconnect()
    }
    stopEffects()
    playing={source,gain}
    source.start(0,offset/1000,length/1000)
  } catch {
    // A denied audio device must not interrupt a call or a UI action.
  }
}

function updateSound(){
  const button=$('effectsToggle')
  const muted=prefs.fxMuted||!prefs.fxLevel
  if (muted) stopEffects()
  icon(button.firstElementChild,muted?'quiet':'volume')
  button.title=muted?'Включить звуки интерфейса':'Выключить звуки интерфейса'
  button.setAttribute('aria-pressed',String(!muted))
  $('effectsLevel').value=muted?0:prefs.fxLevel
  $('effectsValue').value=$('effectsLevel').value+'%'
}
$('effectsToggle').onclick=()=>{
  save('fxMuted',!!prefs.fxLevel && !prefs.fxMuted)
  if (!prefs.fxLevel) save('fxLevel',40)
  updateSound()
  play('bubbles')
}
$('effectsLevel').oninput=e=>{
  save('fxLevel',Number(e.target.value))
  save('fxMuted',prefs.fxLevel===0)
  updateSound()
}
$('effectsLevel').onchange=()=>play('bubbles')
document.addEventListener('visibilitychange',()=>{if(document.hidden) stopEffects()})
window.addEventListener('pagehide',stopEffects)
updateSound()
