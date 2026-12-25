import { _electron as electron } from 'playwright-core'
import { resolve } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
const profile=mkdtempSync(tmpdir()+'/echo-pcm-')
const desktop=await electron.launch({
  executablePath:resolve('out/Echo WSJ-darwin-arm64/Echo WSJ.app/Contents/MacOS/Echo WSJ'),
  args:['--mute-audio','--user-data-dir='+profile],
})
try {
  const page=await desktop.firstWindow()
  await page.waitForSelector('body.mac #start svg')
  const access=await desktop.evaluate(({systemPreferences})=>systemPreferences.getMediaAccessStatus('screen'))
  console.log('macOS screen permission:',access)
  // Exercise the file:// worklet from the actual signed bundle. There is no
  // microphone or screen recording. Inject 48 kHz stereo PCM in the renderer.
  const peaks=await page.evaluate(async()=>{
    const ctx = new AudioContext({sampleRate:48000})
    await ctx.audioWorklet.addModule('./stereo.js')
    const node=new AudioWorkletNode(ctx,'stereo-input',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2]})
    const dest=ctx.createMediaStreamDestination()
    node.connect(dest)
    await ctx.resume()
    const source=ctx.createMediaStreamSource(dest.stream)
    const splitter=ctx.createChannelSplitter(2)
    source.connect(splitter)
    const levels=[0,1].map(i=>{
      const analyser=ctx.createAnalyser()
      splitter.connect(analyser,i)
      return analyser
    })
    const test = new Float32Array(2*4800)
    for (let i=0;i<4800;i++) test[i*2+1]=Math.sin(i*0.25)
    const maxima=[0,0]
    for(let i=0;i<100 && maxima[1]<0.9;i++){
      node.port.postMessage(new Uint8Array(test.buffer))
      await new Promise(resolve=>setTimeout(resolve,30))
      levels.forEach((meter,c)=>{
        const amplitudes=new Float32Array(meter.fftSize)
        meter.getFloatTimeDomainData(amplitudes)
        maxima[c]=Math.max(maxima[c],...amplitudes)
      })
    }
    await ctx.close()
    return maxima
  })
  console.log('Worklet, per-channel peaks',peaks)
  assert.ok(peaks[0]===0 && peaks[1]>0.8)
} finally {
  await desktop.close()
  rmSync(profile,{recursive:true,force:true})
}
