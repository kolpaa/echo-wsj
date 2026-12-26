import {chromium} from 'playwright-core'
import {readFileSync, mkdirSync, copyFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
const source=readFileSync('desktop/icon.svg','utf8').replace('../site/public/client/faces.webp',
  'data:image/webp;base64,'+readFileSync('site/public/client/faces.webp').toString('base64'))
const path='build/Echo.iconset'
mkdirSync(path,{recursive:true})
const chrome=await chromium.launch({channel:'chrome'})
try {
  const page=await chrome.newPage({viewport:{width:1024,height:1024}})
  await page.setContent('<style>body{margin:0}</style>'+source)
  const full=path+'/icon_512x512@2x.png'
  await page.screenshot({path:full,omitBackground:true})
  for (const size of [16,32,128,256,512]) for (const scale of [1,2]) {
    const file=path+'/icon_'+size+'x'+size+(scale===2?'@2x':'')+'.png'
    if(file!==full) execFileSync('sips',['-Z',String(size*scale),full,'--out',file])
  }
  execFileSync('iconutil',['-c','icns',path,'-o','desktop/Echo.icns'])
  copyFileSync(path+'/icon_32x32@2x.png','site/public/client/mark.png')
} finally { await chrome.close() }
