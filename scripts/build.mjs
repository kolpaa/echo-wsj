import {packager} from '@electron/packager'
import {execFileSync} from 'node:child_process'
import {cpSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'

const name = 'Echo WSJ'
const info = JSON.parse(readFileSync('package.json'))
const command = (cmd,...args)=>execFileSync(cmd,args,{stdio:'inherit'})
const dir = resolve('build/runtime')
rmSync(dir,{recursive:true,force:true})
mkdirSync(dir,{recursive:true})
for (const path of ['desktop','site/public/client']) cpSync(path,dir+'/'+path,{recursive:true})
delete info.devDependencies
delete info.scripts
writeFileSync(dir+'/package.json', JSON.stringify(info))
const [output] = await packager({
  dir, name, platform:'darwin', arch:'arm64', out:'out', overwrite:true, prune:false,
  asar:true, electronVersion:JSON.parse(readFileSync('node_modules/electron/package.json')).version,
  icon:'desktop/Echo.icns', appBundleId:'app.kolpaa.echowsj', appCategoryType:'public.app-category.social-networking',
  extraResource:['build/echo-audio'], osxSign:false,
  protocols:[{name:'Echo WSJ',schemes:['echowsj']}],
  extendInfo:{
    LSMinimumSystemVersion:'14.0',
    NSMicrophoneUsageDescription:'Голос будет слышен только собеседнику в звонке.',
    NSAudioCaptureUsageDescription:'Передача звука выбранного плеера при показе экрана.',
    NSScreenCaptureUsageDescription:'Показ выбранного окна или экрана другу во время звонка.',
    NSLocalNetworkUsageDescription:'Прямое соединение с собеседником по локальной сети.'
  }
})
const app = output+'/'+name+'.app'
command('codesign','--force','--deep','--sign','-',app)
command('codesign','--verify','--deep','--strict',app)
command('ditto','-c','-k','--sequesterRsrc','--keepParent',app,'out/Echo-WSJ-mac-arm64.zip')
