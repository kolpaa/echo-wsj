import { _electron as electron, chromium } from 'playwright-core'
import { resolve } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const profile = mkdtempSync(tmpdir()+'/echo-test-')
const args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio']
const desktop = await electron.launch({
  executablePath:resolve('out/Echo WSJ-darwin-arm64/Echo WSJ.app/Contents/MacOS/Echo WSJ'),
  args:[...args,'--user-data-dir='+profile],
})
let browser
const remote = '#tiles .tile:not(.local)'
async function waitForFrames(page,selector) {
  await page.waitForFunction(selector=>{
    const video = document.querySelector(selector)
    return video?.videoWidth > 0 && video.readyState >= 2 &&
      video.srcObject?.getVideoTracks().some(track=>track.readyState==='live' && !track.muted)
  },selector,{timeout:24000})
}
async function waitForVoice(page) {
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('#audioPlayers audio')).some(
    audio=>audio.srcObject?.getAudioTracks().some(track=>track.readyState==='live' && !track.muted)
  ),null,{timeout:24000})
}

try {
  const page = await desktop.firstWindow()
  page.on('pageerror',e=>console.log(e.message))
  page.on('console',m=>{ if (m.type()==='error') console.log(m.text().slice(0,200)) })
  await page.waitForSelector('#lobby #start svg',{timeout:8000})
  assert.equal(await page.evaluate(()=>typeof window.echoWSJ?.room),'function')
  assert.equal(await page.locator('#room').isVisible(),false)
  assert.equal(await page.evaluate(()=>!!document.querySelector('#selfCam').srcObject),false)
  await page.evaluate(()=>document.fonts.ready.then(()=>true))
  await page.screenshot({path:'build/app.png'})

  // Verify the settings and the quick switch both control the saved theme.
  await page.click('#lobby [data-settings]')
  await page.click('#settings [data-tab="general"]')
  assert.deepEqual(await page.locator('#theme option').evaluateAll(options=>options.map(o=>o.value).sort()),
    ['day','night','system'])
  await page.selectOption('#theme','night')
  await page.click('#settings .done')
  await page.reload()
  await page.waitForSelector('#lobby #start svg')
  await page.click('#lobby [data-settings]')
  await page.click('#settings [data-tab="general"]')
  assert.equal(await page.inputValue('#theme'),'night')
  await page.click('#settings .done')
  await page.screenshot({path:'build/app-night.png'})
  await page.click('#lobby [data-theme]')
  await page.click('#lobby [data-settings]')
  await page.click('#settings [data-tab="general"]')
  assert.equal(await page.inputValue('#theme'),'day')
  await page.click('#settings .done')

  await page.fill('#name','Ведущий')
  await page.click('#lobby [data-camera]')
  await waitForFrames(page,'#selfCam')
  await page.click('#lobby [data-camera]')
  await page.waitForFunction(()=>!document.querySelector('#selfCam').srcObject?.active)
  await page.click('#start')
  await page.waitForSelector('#room .live',{timeout:24000})
  await page.waitForSelector('#address')
  const url = await page.inputValue('#address')
  assert.equal(new URL(url).protocol,'https:')
  assert.match(new URL(url).hash,/^#[\w-]{32}$/)
  browser = await chromium.launch({channel:'chrome', args})
  const guest = await browser.newPage()
  await guest.goto(url)
  await guest.waitForSelector('#back')
  await guest.fill('#name','Собеседник')
  await guest.click('#start')
  await guest.waitForSelector('#room .live',{timeout:24000})
  await Promise.all([waitForVoice(page),waitForVoice(guest)])
  await guest.waitForSelector(remote+':not(.muted)')
  await page.click('#room [data-mic]')
  await guest.waitForSelector(remote+'.muted')
  await page.click('#room [data-mic]')
  await guest.waitForSelector(remote+':not(.muted)')
  await waitForVoice(guest)
  await page.click('#room [data-camera]')
  await waitForFrames(guest, remote+' video')
  await page.click('#room [data-settings]')
  await page.click('#settings [data-tab="audio"]')
  await page.waitForSelector('#meter')
  console.log('Audio devices',await page.locator('#input option').count(),await page.locator('#output option').count())
  await page.screenshot({path:'build/mac-settings.png'})
  await page.click('#settings .done')
  await page.click('#hangup')
  await page.click('#confirm #yes')
  await Promise.all([page,guest].map(p=>p.waitForSelector('#lobby',{timeout:16000})))
  console.log('macOS bundle → browser: themes, lobby preview, group voice, mute, camera and end for all OK')
} catch(error) {
  const page = desktop.windows()[0]
  if (page) console.log((await page.locator('body').innerText()).slice(-400))
  throw error
} finally {
  await desktop.close()
  await browser?.close()
  rmSync(profile,{recursive:true,force:true})
}
