const bridge = window.echoWSJ

export async function microphone(id, options = {}) {
  const constraints = { echoCancellation:true, noiseSuppression:options.noise !== false,
    autoGainControl:options.autoGain !== false,
    sampleRate:{ ideal:48000 }, channelCount:1 }
  if (id) constraints.deviceId = {exact:id}
  const stream = await navigator.mediaDevices.getUserMedia({video:false,audio:constraints})
  return stream.getAudioTracks()[0]
}

// Only invoked when the user explicitly starts video or a camera preview.
export async function camera(id) {
  const video = { width:{ ideal:1280, max:1280 }, height:{ ideal:720, max:720 },
    frameRate:{ ideal:30, max:30 } }
  if (id) video.deviceId = {exact:id}
  const stream = await navigator.mediaDevices.getUserMedia({video,audio:false})
  return stream.getVideoTracks()[0]
}

const profiles = new Map([
  ['auto', [1920,1080,60]],
  ['1080', [1920,1080,30]],
  ['720fast', [1280,720,60]],
  ['720', [1280,720,30]],
  ['540', [960,540,24]],
])

export async function applyQuality(track, mode) {
  const [long,short,fps] = profiles.get(mode) ?? profiles.get('auto')
  const {width,height} = track.getSettings()
  // Limit the enclosing rectangle, never demand a crop or a fixed aspect ratio.
  await track.applyConstraints({
    width:{ max:height > width ? short : long },
    height:{ max:height > width ? long : short },
    frameRate:{ ideal:fps, max:fps },
    // Chromium may choose a larger native format (e.g. 720p for a 540p
    // ceiling) unless explicitly asked to scale the screen to fit.
    resizeMode:'crop-and-scale',
  })
}

export function meter(track, bar) {
  const context = new AudioContext()
  const analyser = context.createAnalyser()
  const source = context.createMediaStreamSource(new MediaStream([track]))
  source.connect(analyser)
  const data = new Float32Array(1024)
  const timer = setInterval(()=>{
    analyser.getFloatTimeDomainData(data)
    const rms = Math.sqrt(data.reduce((sum,v)=>sum+v*v,0)/data.length)
    bar.style.width = Math.min(100,480*rms) + '%'
  },80)
  return () => { clearInterval(timer); source.disconnect(); context.close() }
}

async function nativeSound(pid, error) {
  const context = new AudioContext({sampleRate:48000,latencyHint:'interactive'})
  const stop = [()=>context.close()]
  const cleanup = () => { while (stop.length) stop.pop()() }
  try {
    await context.audioWorklet.addModule('./stereo.js')
    const node = new AudioWorkletNode(context,'stereo-input',{
      numberOfInputs:0, numberOfOutputs:1, outputChannelCount:[2],
    })
    // Only the outgoing network stream is a destination. Never connect this
    // graph to speakers: the player is already playing on the host's Mac.
    const dest = context.createMediaStreamDestination()
    node.connect(dest)
    await context.resume()
    stop.push(bridge.onAudio(chunk=>node.port.postMessage(chunk)),bridge.onAudioError(error))
    await bridge.startAudio(pid)
    stop.push(()=>bridge.stopAudio())
    return {track:dest.stream.getAudioTracks()[0],cleanup}
  } catch (e) {
    cleanup()
    throw e
  }
}

export async function capture({id, pid, quality, warn, ended}) {
  if (bridge) await bridge.choose(id)
  const stream = await navigator.mediaDevices.getDisplayMedia({
    // Let the source start at full resolution so increasing quality on the same
    // track later doesn't require a second screen choice or permission prompt.
    video:{width:{max:1920},height:{max:1920},frameRate:{ideal:60,max:60}},
    audio:bridge ? false : {suppressLocalAudioPlayback:false,restrictOwnAudio:true},
    selfBrowserSurface:'exclude',systemAudio:'exclude',windowAudio:'exclude',surfaceSwitching:'exclude'
  })
  const video = stream.getVideoTracks()[0]
  const [captured] = stream.getAudioTracks()
  let native, sound
  const stop = () => {
    stream.getTracks().forEach(track=>track.stop())
    if (native) { native.track.stop(); native.cleanup() }
  }
  try { await applyQuality(video,quality) }
  catch (error) { stop(); throw error }
  if (bridge && pid) {
    try {
      native = await nativeSound(pid,()=> {
        warn('Звук приложения отключился. Выберите источник заново.')
        ended()
      })
      sound = native.track
    } catch {
      stop()
      throw Error('Нет доступа к звуку приложения. Проверьте разрешение на запись экрана и звука в macOS.')
    }
  } else if (captured) {
    // Older browsers may ignore exclusion hints. Always discard loopback
    // for an entire screen or window, even if the browser handed one back.
    if (!bridge && video.getSettings().displaySurface === 'browser') sound = captured
    else captured.stop()
  }
  if (!sound && !bridge) warn('Показ без звука. Для звука выберите вкладку с видео и включите её аудио.')
  if (video.readyState !== 'live') { stop(); throw Error('Показ экрана остановлен.') }
  video.onended = ended
  return {video,sound,stop}
}
