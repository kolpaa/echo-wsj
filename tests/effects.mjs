import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'

const url='https://echo.invalid/'
const browser=await chromium.launch({channel:'chrome',args:[
  '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio'
]})
try {
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'no-preference'})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.route('**/*',route=>{
    const target=new URL(route.request().url())
    if (target.origin!==new URL(url).origin) return route.abort()
    return route.fulfill({path:resolve('build/client',target.pathname.slice(1)||'index.html')})
  })
  // Observe real playback and short-lived animations without replacing either.
  await page.addInitScript(()=>{
    window.clips=[]
    window.animated=[]
    const start=AudioBufferSourceNode.prototype.start,animate=Element.prototype.animate
    AudioBufferSourceNode.prototype.start=function(...args){
      const result=start.apply(this,args)
      clips.push({offset:args[1],duration:args[2],length:this.buffer.duration})
      return result
    }
    Element.prototype.animate=function(...args){
      const animation=animate.apply(this,args)
      animated.push(this)
      return animation
    }
  })
  const toggle=page.locator('#effectsToggle')
  const count=()=>page.evaluate(()=>clips.length)
  const moved=selector=>page.evaluate(s=>animated.some(el=>el.matches(s)),selector)
  async function tap(selector,motion,sound=true){
    const before=await count()
    await page.evaluate(()=>{animated.length=0})
    await page.click(selector)
    if(sound) await page.waitForFunction(n=>clips.length>n,before)
    assert.equal(await count(),before+Number(sound),selector+' playback')
    if(motion) assert.ok(await moved(motion),selector+' should animate '+motion)
    else assert.equal(await moved('*'),false,selector+' should respect reduced motion')
    if(sound){
      const clip=await page.evaluate(()=>clips.at(-1))
      assert.ok(clip.offset>=0 && clip.duration>0 && clip.offset+clip.duration<=clip.length)
      return clip.offset
    }
  }
  await page.goto(url,{waitUntil:'networkidle'})
  assert.equal(await count(),0)
  await tap('#squeeze','#hen div')
  const pokes=[]
  for(let i=1;i<=3;i++){
    pokes.push(await tap('#poke','#pow'))
    assert.equal(await moved('#fish'),i===3,'fish only on the third poke')
  }
  assert.equal(new Set(pokes).size,3)
  await tap('#knock','#worm')
  await tap('#orb','#skyQuack')
  await tap('#bird','#splat')
  await tap('#lobby [data-theme] svg','#orb')
  assert.ok(await page.locator('html.night').count())
  const face=page.locator('#myFace'),initial=await face.textContent()
  await tap('#next','.sparks b')
  assert.notEqual(await face.textContent(),initial)

  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-pressed'),'false')
  await page.reload({waitUntil:'networkidle'})
  assert.equal(await toggle.getAttribute('aria-pressed'),'false')
  await tap('#knock','#worm',false)
  await page.click('#lobby [data-settings]')
  const slider=page.locator('#effectsLevel')
  assert.equal(await slider.inputValue(),'0')
  assert.equal(await count(),0)
  await slider.press('ArrowRight')
  await page.waitForFunction(()=>clips.length>0)
  assert.equal(await slider.inputValue(),'1')
  assert.equal(await page.locator('#effectsValue').textContent(),'1%')
  assert.equal(await toggle.getAttribute('aria-pressed'),'true')
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.reload({waitUntil:'networkidle'})
  assert.equal(await slider.inputValue(),'1')
  assert.equal(await count(),0)
  await tap('#squeeze',null)
  await tap('#next',null)
  assert.deepEqual(errors,[])
  console.log('OK: local sound clips, props, fish, avatar, volume, mute persistence and reduced motion')
} finally { await browser.close() }
