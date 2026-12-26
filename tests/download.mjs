import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {execFileSync} from 'node:child_process'
import pkg from '../package.json' with {type:'json'}

// Run after publishing, with the exact ZIP uploaded to the release still in out/.
const site=process.env.ECHO_URL || 'https://echo-wsj.noisy-lemon-6158.chatgpt.site/'
const releases='https://github.com/kolpaa/echo-wsj/releases/'
const file='Echo-WSJ-mac-arm64.zip'
async function sha256(path) {
  const hash=createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

const browser=await chromium.launch({channel:'chrome'})
try {
  const page=await browser.newPage()
  await page.goto(site)
  const link=page.getByRole('link',{name:'Скачать для Mac'})
  const url=await link.getAttribute('href')
  assert.equal(url,releases+'latest/download/'+file)
  const redirect=await page.request.head(url,{maxRedirects:0})
  assert.equal(redirect.headers().location,releases+'download/v'+pkg.version+'/'+file)

  const [download]=await Promise.all([page.waitForEvent('download'),link.click()])
  assert.equal(download.suggestedFilename(),file)
  const path=await download.path()
  const digest=await sha256(path)
  assert.equal(digest,await sha256('out/'+file),'Downloaded ZIP differs from the release build')
  const input=execFileSync('unzip',['-p',path,'Echo WSJ.app/Contents/Info.plist'])
  const version=execFileSync('plutil',['-extract','CFBundleShortVersionString','raw','-'],{input,encoding:'utf8'}).trim()
  assert.equal(version,pkg.version)
  console.log(site,file,version,'SHA-256',digest)
} finally {
  await browser.close()
}
