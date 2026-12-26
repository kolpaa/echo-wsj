import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'

// Use the built client and fake devices. No signaling service is needed.
const url='https://echo.invalid/'
const browser=await chromium.launch({channel:'chrome',args:[
  '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio'
]})
try {
  const page=await browser.newPage({reducedMotion:'reduce'})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('requestfailed',request=>errors.push(request.url()))
  await page.route('**/*',route=>{
    const target=new URL(route.request().url())
    if (target.origin!==new URL(url).origin) return route.abort()
    const file=target.pathname.slice(1)||'index.html'
    return route.fulfill({path:resolve('build/client',file)})
  })
  await page.goto(url)
  assert.equal(await page.title(),'Эхо ВСЖ')
  assert.match(await page.locator('#squeeze').getAttribute('aria-label'),/Эхо ВСЖ/)
  assert.equal(await page.locator('#room header .miniLogo img').getAttribute('alt'),'Эхо ВСЖ')
  assert.match(await page.locator('meta[name="description"]').getAttribute('content'),/Эхо ВСЖ/)
  const face=page.locator('#myFace')
  const prev=page.locator('#prev'),next=page.locator('#next')
  const position=el=>el.evaluate(n=>n.style.backgroundPosition)
  await page.locator('#start svg').waitFor()
  const start=page.getByRole('button',{name:'Создать звонок'})
  await start.waitFor()
  await page.getByRole('button',{name:'Войти по ссылке'}).waitFor()
  await page.getByRole('textbox',{name:'Ваше имя'}).waitFor()
  const drawing=selector=>page.locator(selector).evaluate(node=>getComputedStyle(node).backgroundPosition)
  assert.notEqual(await drawing('.switches [data-mic] svg'),await drawing('.switches [data-camera] svg'))
  assert.notEqual(await drawing('#start svg'),await drawing('#join svg'))
  const first=await position(face)
  const last=await position(prev.locator('.avatar'))
  assert.notEqual(first,last)
  await prev.click()
  assert.equal(await position(face),last)
  assert.equal(await position(next.locator('.avatar')),first)
  assert.ok(await page.locator('.lights .selected:last-child').count())
  await prev.press('ArrowRight')
  assert.equal(await position(face),first)
  await prev.press('Shift+ArrowLeft')
  assert.equal(await position(face),first)
  await next.click()
  const second=await position(face)
  assert.notEqual(second,first)
  await page.reload()
  await page.locator('#start svg').waitFor()
  assert.equal(await position(face),second)
  const animations=()=>page.locator('#lobby').evaluate(el=>el.getAnimations({subtree:true}).length)
  assert.equal(await animations(),0)
  await page.emulateMedia({reducedMotion:'no-preference'})
  await start.hover()
  assert.ok(await page.locator('.logo').evaluate(el=>el.getAnimations().some(a=>a.animationName==='ring')))
  const reactions=await page.evaluate(()=>{
    const sounds=[]
    for (let i=0;i<8;i++) {
      document.getElementById('next').click()
      const callout=document.querySelector('.sparks b')
      if (callout.getAnimations().length===1) {
        if (callout.style.backgroundPosition!==document.getElementById('myFace').style.backgroundPosition) {
          throw Error('Wrong callout selected')
        }
        sounds.push(callout.style.backgroundPosition)
      }
    }
    return sounds
  })
  assert.equal(new Set(reactions).size,8)
  assert.equal(await position(face),second)
  await page.click('#lobby [data-settings]')
  await page.click('[data-tab=general]')
  await page.uncheck('#motion')
  await page.click('#settings .done')
  await page.reload()
  await page.locator('#start svg').waitFor()
  await next.click()
  await prev.click()
  assert.equal(await animations(),0)
  await page.emulateMedia({reducedMotion:'reduce'})
  const camera=page.locator('#lobby [data-camera]')
  await camera.click()
  await page.waitForSelector('#selfCam')
  assert.equal(await page.locator('#preview :is(.avatar,.arrow,.lights):visible').count(),0)
  await camera.click()
  await face.waitFor()
  assert.equal(await position(face),second)
  for (const hash of ['', '#1234567890abcdefghijklmnopqrstuv']) {
    await page.goto(url+hash)
    await page.locator(hash?'#deepLink':'#join').waitFor()
    for (const [width,height] of [[320,568],[390,844],[540,720],[740,800],[880,620],[1140,760],[1440,900]]) {
      await page.setViewportSize({width,height})
      await page.evaluate(()=>document.fonts.ready)
      const bounds=await page.locator('.console').boundingBox()
      assert.ok(bounds.x>=0&&bounds.x+bounds.width<=width,'console width '+width)
      if (height>=700||width>760) assert.ok(bounds.y+bounds.height<=height,'console height '+height)
      assert.ok(await page.locator('#entry').evaluate(el=>el.scrollWidth===el.clientWidth))
    }
  }
  assert.deepEqual(errors,[])
  console.log('OK: painted labels, handset, avatar and speech frames, keyboard, motion preferences, camera, saved selection and layout')
} finally { await browser.close() }
