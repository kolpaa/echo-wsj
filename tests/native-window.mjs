// Only the fixture window selected by PID and window ID may be captured.
// The test never opens a call, saves a thumbnail, or sends media to the network.
import { _electron as electron } from 'playwright-core'
import { build } from 'esbuild'
import { resolve } from 'node:path'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync, spawn } from 'node:child_process'
import assert from 'node:assert/strict'

// The signed app bundles media.js into echo.js. Keep the fixture entry point
// in memory so the shipping renderer needs no test hooks or extra files.
const bundle=await build({
  entryPoints:['site/public/client/media.js'],bundle:true,format:'iife',
  globalName:'FixtureMedia',target:'es2022',write:false,
})
const captureSource='(() => {\n'+bundle.outputFiles[0].text+'\nreturn FixtureMedia.capture\n})()'
const profile=mkdtempSync(tmpdir()+'/echo-window-')
const fixture=profile+'/Echo Pattern.app/Contents'
mkdirSync(fixture+'/MacOS',{recursive:true})
writeFileSync(fixture+'/Info.plist','<plist version="1.0"><dict><key>CFBundleExecutable</key><string>Pattern</string><key>CFBundleName</key><string>Echo Pattern</string><key>CFBundleIdentifier</key><string>dev.fixture.echo-pattern</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>')
execFileSync('swiftc',['tests/Fixture.swift','-o',fixture+'/MacOS/Pattern'])
const player=spawn(fixture+'/MacOS/Pattern',[],{stdio:'inherit'})
let desktop
try {
  desktop=await electron.launch({
    executablePath:resolve('out/Echo WSJ-darwin-arm64/Echo WSJ.app/Contents/MacOS/Echo WSJ'),
    args:['--user-data-dir='+profile],
  })
  const access=await desktop.evaluate(({systemPreferences})=>systemPreferences.getMediaAccessStatus('screen'))
  assert.equal(access,'granted','Allow Screen Recording for Echo WSJ first')
  const page=await desktop.firstWindow()
  await page.waitForSelector('body.mac #start svg')
  const capture=await page.evaluateHandle(captureSource)
  const result=await page.evaluate(async ({pid,capture})=>{
    await new Promise(r=>setTimeout(r,1400))
    const {windows,apps}=await window.echoWSJ.sources()
    const ownApp=apps.find(a=>a.pid===pid)
    const source=windows.find(w=>w.pid===pid && ownApp?.windows.includes(Number(w.id.split(':')[1])))
    if(!ownApp || !source) return {app:!!ownApp, window:!!source, hasAudio:apps.length>0,hasWindows:windows.length>0, fixtureKnown:windows.some(w=>w.name.includes('Echo WSJ Test Pattern')), mapped:windows.some(w=>!!w.pid)}
    let warning
    const media=await capture({id:source.id,pid,quality:'auto',warn:message=>warning=message,ended:()=>{}})
    const video=document.createElement('video')
    video.muted=true
    video.srcObject=new MediaStream([media.video])
    await video.play()
    const ctx=new AudioContext({sampleRate:48000})
    const input=ctx.createMediaStreamSource(new MediaStream([media.sound]))
    const split=ctx.createChannelSplitter(2)
    input.connect(split)
    const meters=[0,1].map(i=>{
      const meter=ctx.createAnalyser()
      split.connect(meter,i)
      return meter
    })
    await ctx.resume()
    const peaks=[0,0]
    for(let i=0;i<35;i++){
      await new Promise(resolve=>setTimeout(resolve,80))
      meters.forEach((meter,c)=>{
        const amplitudes=new Float32Array(meter.fftSize)
        meter.getFloatTimeDomainData(amplitudes)
        peaks[c]=Math.max(peaks[c],...amplitudes)
      })
    }
    const frames=video.getVideoPlaybackQuality().totalVideoFrames
    const {width,height}=media.video.getSettings()
    media.stop()
    await ctx.close()
    return {width,height,frames,peaks,warning,ended:media.video.readyState}
  },{pid:player.pid,capture})
  await capture.dispose()
  console.log('Isolated pattern results',result)
  assert.ok(result.frames>5)
  assert.equal(result.ended,'ended')
  assert.ok(result.peaks[1]>0.00005 && result.peaks[0] < result.peaks[1]*0.1)
} finally {
  player.kill()
  await desktop?.close()
  rmSync(profile,{recursive:true,force:true})
}
