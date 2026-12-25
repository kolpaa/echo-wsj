const bridge = window.echoWSJ
export async function microphone(id) {
  const constraints = { echoCancellation:true, noiseSuppression:true, autoGainControl:true,
    sampleRate:{ ideal:48000 }, channelCount:1 }
  if (id) constraints.deviceId = {exact:id}
  const stream = await navigator.mediaDevices.getUserMedia({video:false,audio:constraints})
  return stream.getAudioTracks()[0]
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
  const low = quality === '720'
  const fps = quality === 'auto' ? 60 : 30
  if (bridge) await bridge.choose(id)
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video:{width:{max:low?1280:1920},height:{max:low?720:1080},frameRate:{ideal:fps,max:fps}},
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
