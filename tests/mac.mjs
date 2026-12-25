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
try {
  const page = await desktop.firstWindow()
  page.on('pageerror',e=>console.log(e.message))
  page.on('console',m=>{ if (m.type()==='error') console.log(m.text().slice(0,200)) })
  await page.waitForSelector('body.mac #start svg',{timeout:8000})
  await page.screenshot({path:'build/app.png'})
  await page.click('#start')
  await page.waitForSelector('#copy',{timeout:16000})
  const url = await page.inputValue('#address')
  assert.equal(new URL(url).protocol,'https:')
  browser = await chromium.launch({channel:'chrome', args})
  const guest = await browser.newPage()
  await guest.goto(url)
  await guest.waitForSelector('#back')
  await guest.click('#start')
  await page.waitForSelector('.live',{timeout:24000})
  await guest.waitForSelector('.live')
  await guest.waitForFunction(()=>document.querySelector('#voice').srcObject?.getAudioTracks()[0]?.muted===false,null,{timeout:10000})
  await page.click('#room [data-mic]')
  await guest.waitForFunction(()=>document.querySelector('#connection').textContent.includes('без микрофона'))
  await page.click('#room [data-mic]')
  await guest.waitForFunction(()=>document.querySelector('#connection').textContent.includes('На связи'))
  await page.click('#room [data-settings]')
  await page.waitForSelector('#meter')
  console.log('Audio devices',await page.locator('#input option').count(),await page.locator('#output option').count())
  await page.screenshot({path:'build/mac-settings.png'})
  await page.click('#settings .primary')
  await page.click('#hangup')
  await guest.waitForSelector('#lobby',{timeout:16000})
  console.log('macOS bundle → HTTPS signaling → browser, voice and controls OK')
} catch(error) {
  const page = desktop.windows()[0]
  if (page) console.log((await page.locator('body').innerText()).slice(-400))
  throw error
} finally {
  await desktop.close()
  await browser?.close()
  rmSync(profile,{recursive:true,force:true})
}
