import {build} from 'esbuild'
import {readdirSync,copyFileSync,mkdirSync,rmSync} from 'node:fs'
const dir='site/public/client/'
await build({entryPoints:[dir+'app.js'],bundle:true,format:'esm',target:'es2022',minify:true,legalComments:'eof',outfile:dir+'echo.js'})
const dist='build/client/'
rmSync(dist,{recursive:true,force:true})
mkdirSync(dist,{recursive:true})
for (const file of readdirSync(dir)) {
  if (!file.endsWith('.js') || ['echo.js','stereo.js'].includes(file)) copyFileSync(dir+file,dist+file)
}
copyFileSync('node_modules/livekit-client/LICENSE',dist+'LiveKit-LICENSE.txt')
