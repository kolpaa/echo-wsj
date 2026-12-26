import { Room, RoomEvent, Track, VideoQuality, VideoPreset, VideoPresets,
  LocalAudioTrack, DisconnectReason } from 'livekit-client'

const sources = {
  voice: Track.Source.Microphone, sound: Track.Source.ScreenShareAudio,
  camera: Track.Source.Camera, video: Track.Source.ScreenShare,
}
const hints = { voice:'speech', sound:'music', camera:'motion', video:'motion' }
const modes = {
  auto:    [1920,1080,60,11_000_000],
  1080:    [1920,1080,30, 7_000_000],
  '720fast':[1280,720,60, 6_000_000],
  720:     [1280, 720,30, 4_000_000],
  540:     [960,  540,24, 2_000_000],
}
const topic = 'echo.chat.v1'
const maxBytes = 12 * 1024
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const noop = ()=>{}

function publishOptions(kind) {
  const options = {name:kind,source:sources[kind]}
  if (kind === 'voice') return {...options,stream:'person',forceStereo:false,red:true,dtx:true,
    audioPreset:{maxBitrate:64_000,priority:'high'}}
  if (kind === 'sound') return {...options,stream:'movie',forceStereo:true,red:false,dtx:false,
    audioPreset:{maxBitrate:160_000,priority:'medium'}}
  // VP8 simulcast lets the SFU switch layers separately for each viewer.
  const video = {...options,simulcast:true,videoCodec:'vp8',degradationPreference:'balanced'}
  if (kind === 'camera') return {...video,stream:'person',videoEncoding:VideoPresets.h720.encoding,
    videoSimulcastLayers:[VideoPresets.h180,VideoPresets.h360]}
  return {...video,stream:'movie',
    screenShareEncoding:{maxBitrate:modes.auto[3],maxFramerate:60,priority:'medium'},
    screenShareSimulcastLayers:[
      new VideoPreset(480,270,440_000,20,'medium'),
      new VideoPreset(960,540,1_850_000,30,'medium'),
    ]}
}

// A quality choice is an upper bound. Never force a bitrate floor or turn
// layers on behind dynacast's back. Keep the high layer of small windows 1:1.
export function screenEncodings(mode, {width=0,height=0}, count) {
  const [w,h,fps,bps] = modes[mode]
  const scale = Math.max(1,Math.max(width,height)/w,Math.min(width,height)/h)
  return Array.from({length:count}, (_,i)=>{
    const step = count-i-1
    return {
      scaleResolutionDownBy:scale*2**step,
      maxFramerate:Math.min(fps,[60,30,20][step]),
      maxBitrate:step === 0 ? bps : Math.floor(Math.min(step === 1 ? 1_850_000 : 440_000,bps/3**step)),
    }
  })
}

function snapshot(participant) {
  let profile
  try { profile = JSON.parse(participant.metadata) } catch { /* guest without metadata */ }
  const avatar = profile?.avatar
  const tracks = {}
  for (const [kind,source] of Object.entries(sources)) {
    const pub = participant.getTrackPublication(source)
    const raw = pub?.track?.mediaStreamTrack
    tracks[kind] = raw?.readyState === 'live' && !pub.isMuted && !pub.track.isUpstreamPaused ? raw : null
  }
  return {
    id:participant.identity, local:participant.isLocal, name:participant.name || 'Гость',
    host:profile?.host === true, avatar:Number.isInteger(avatar) && avatar>=0 && avatar<=7 ? avatar : 0,
    quality:participant.connectionQuality, speaking:!!tracks.voice && participant.isSpeaking, tracks,
  }
}

export function linkStats(report, previous, sending) {
  const rows = [...report.values()]
  const transport = rows.find(row=>row.type === 'transport' && row.selectedCandidatePairId)
  const pair = report.get(transport?.selectedCandidatePairId) ||
    rows.find(row=>row.type === 'candidate-pair' && row.nominated && row.state === 'succeeded')
  const direction = sending ? 'outbound-rtp' : 'inbound-rtp'
  const bytes = sending ? 'bytesSent' : 'bytesReceived'
  // Several simulcast RIDs may be active. A paused RID retains its last size.
  const streams = rows.filter(row=>row.type === direction && row.kind === 'video' &&
    row.active !== false && (!previous?.has(row.id) || row[bytes] > previous.get(row.id)[bytes]))
  const main = streams.sort((a,b)=>(b.frameWidth || 0)-(a.frameWidth || 0))[0]
  let bitrate = 0
  for (const row of streams) {
    const last = previous?.get(row.id)
    if (last && row.timestamp > last.timestamp) bitrate += 8*(row[bytes]-last[bytes])/(row.timestamp-last.timestamp)
  }
  const remote = report.get(main?.remoteId)
  const before = previous?.get(main?.id)
  const lost = Math.max(0,main?.packetsLost-before?.packetsLost)
  const received = main?.packetsReceived-before?.packetsReceived
  const loss = sending ? remote?.fractionLost || 0 : lost/(lost+received) || 0
  return {
    width:main?.frameWidth || 0,height:main?.frameHeight || 0,fps:Math.round(main?.framesPerSecond || 0),
    bitrate:Math.round(bitrate), loss:Math.round(1000*loss)/10,
    rtt:Math.round(1000*(pair?.currentRoundTripTime ?? remote?.roundTripTime ?? 0)),
  }
}

export class Conference {
  constructor({onPeople=noop,onMessage=noop,onState=noop,onError=noop,onStats=noop}={}) {
    Object.assign(this,{onPeople,onState,onError,onStats})
    this.pending = new Map()
    this.queue = new Map()
    this.mode = 'auto'
    this.focus = null
    this.muted = false
    this.closed = false
    // The UI owns capture and attaches raw tracks itself. LiveKit's element
    // visibility detection would otherwise pause all of the remote videos.
    const room = this.room = new Room({adaptiveStream:false,dynacast:true,
      disconnectOnPageLeave:false,stopLocalTrackOnUnpublish:false})
    for (const event of [RoomEvent.ParticipantConnected,RoomEvent.ParticipantDisconnected,
      RoomEvent.ParticipantMetadataChanged,RoomEvent.ParticipantNameChanged,
      RoomEvent.LocalTrackPublished,RoomEvent.LocalTrackUnpublished,
      RoomEvent.TrackSubscribed,RoomEvent.TrackUnsubscribed,RoomEvent.TrackUnpublished,
      RoomEvent.TrackMuted,RoomEvent.TrackUnmuted,RoomEvent.ActiveSpeakersChanged,
      RoomEvent.ConnectionQualityChanged]) room.on(event,()=>this._changed())
    room.on(RoomEvent.TrackSubscriptionFailed,()=>onError('Не удалось получить один из потоков звонка.'))
    room.on(RoomEvent.DataReceived,(data,participant,_,channel)=>{
      if (this.closed || !participant || participant.isLocal || channel!==topic || data.byteLength>maxBytes) return
      let message
      try { message=JSON.parse(decoder.decode(data)) } catch { return }
      if (message && typeof message==='object' && !Array.isArray(message)) onMessage(message,participant.identity)
    })
    for (const event of [RoomEvent.Reconnecting,RoomEvent.SignalReconnecting]) {
      room.on(event,()=>this._state('reconnecting'))
    }
    room.on(RoomEvent.Reconnected,()=>{
      this._state('connected')
      this._changed()
      this.setQuality(this.mode).catch(()=>onError('Не удалось восстановить качество показа.'))
    })
    room.on(RoomEvent.Disconnected,reason=>this._finished(DisconnectReason[reason]))
  }

  _state(value,reason) {
    if (this.state===value || this.state==='closed') return
    this.state=value
    this.onState(value,reason)
  }

  _changed() {
    if (this.updating || !this.ready || this.closed) return
    this.updating = true
    queueMicrotask(()=>{
      this.updating = false
      if (this.closed) return
      const remote = [...this.room.remoteParticipants.values()]
      const people = [this.room.localParticipant,...remote].map(snapshot)
      this._subscriptions(people)
      this.onPeople(people)
    })
  }

  setFocus(id=null) {
    if (this.closed || id===this.focus) return
    this.focus=id
    if (this.ready) {
      this._subscriptions([this.room.localParticipant,...this.room.remoteParticipants.values()].map(snapshot))
    }
  }

  _subscriptions(people) {
    const cameras = people.filter(p=>p.tracks.camera)
    const focused = cameras.some(p=>p.id===this.focus)
    // Spend the downlink on the film or pinned camera while other cameras
    // are thumbnails. Restore grid quality if the pinned participant leaves.
    const quality = focused || people.some(p=>p.tracks.video) || cameras.length>8 ?
      VideoQuality.LOW : cameras.length>3 ? VideoQuality.MEDIUM : VideoQuality.HIGH
    for (const participant of this.room.remoteParticipants.values()) {
      const pub = participant.getTrackPublication(sources.camera)
      if (pub?.track) pub.setVideoQuality(participant.identity===this.focus ? VideoQuality.HIGH : quality)
    }
  }

  async connect({url,jwt,iceServers}) {
    if (this.closed || this.state) throw Error('Для нового звонка создайте новое подключение.')
    this._state('connecting')
    try {
      await this.room.connect(url,jwt,iceServers?.length ? {rtcConfig:{iceServers}} : {})
      if (this.closed) return
      this.ready = true
      await Promise.all([...this.pending].map(([kind,track])=>this.setTrack(kind,track)))
      this.pending.clear()
      if (this.closed) return
      this.timer=setInterval(()=>this._sample(),2200)
      this._state('connected')
      this._changed()
    } catch (e) {
      this.close()
      throw e
    }
  }

  async send(message) {
    if (this.state!=='connected') throw Error('Сначала дождитесь соединения.')
    const data = encoder.encode(JSON.stringify(message))
    if (data.byteLength>maxBytes) throw Error('Сообщение слишком длинное.')
    await this.room.localParticipant.publishData(data,{reliable:true,topic})
  }

  // Serialise device swaps, mute and removal for each publication. A failed
  // request must not lock subsequent updates out of the same slot.
  _enqueue(kind,task) {
    const next = (this.queue.get(kind) || Promise.resolve()).then(()=>{
      if (!this.closed) return task(this.room.localParticipant.getTrackPublication(sources[kind])?.track)
    })
    this.queue.set(kind,next.catch(noop))
    return next
  }

  async setTrack(kind,track) {
    if (!Object.hasOwn(sources,kind) ||
        (track && track.kind!==(['voice','sound'].includes(kind)?'audio':'video'))) {
      throw TypeError('Неверный тип дорожки.')
    }
    if (this.closed) return
    if (!this.ready) {
      this.pending.set(kind,track)
      return
    }
    return this._enqueue(kind,async current=>{
      const me = this.room.localParticipant
      if (!track) {
        if (current) await me.unpublishTrack(current,false)
      } else {
        if (track.readyState==='ended') throw Error('Источник уже отключён.')
        if ('contentHint' in track) track.contentHint = hints[kind]
        if (current) {
          if (current.mediaStreamTrack !== track) await current.replaceTrack(track,{userProvidedTrack:true})
        } else {
          // A microphone that starts muted must be muted *before* publication.
          let input = track
          if (kind==='voice' && this.muted) {
            input = new LocalAudioTrack(track,undefined,true)
            await input.mute()
          }
          if (this.closed) return
          current = (await me.publishTrack(input,publishOptions(kind))).track
        }
        if (kind==='voice' && current?.isMuted!==this.muted) {
          if (this.muted) await current?.mute()
          else await current?.unmute()
        }
        if (kind==='video') await this._limit(current)
      }
      this._changed()
    })
  }

  async setMuted(muted) {
    this.muted = Boolean(muted)
    if (!this.ready || this.closed) return
    return this._enqueue('voice',async current=>{
      if (!current) return
      if (this.muted) await current.mute()
      else await current.unmute()
      this._changed()
    })
  }

  async setQuality(mode) {
    if (!Object.hasOwn(modes,mode)) throw TypeError('Неизвестный режим качества.')
    this.mode=mode
    if (this.ready) await this._enqueue('video',track=>this._limit(track))
  }

  async _limit(track) {
    if (!track || this.closed) return
    const raw=track.mediaStreamTrack
    const sender=track.sender
    if (sender?.getParameters && sender.setParameters) {
      // Dynacast can update the active layers concurrently. Always read a
      // fresh transaction before retrying and keep each encoding's RID.
      for (let attempt=0;attempt<2;attempt++) {
        const params=sender.getParameters()
        if (!params.encodings?.length) break
        const limits=screenEncodings(this.mode,raw.getSettings(),params.encodings.length)
        params.encodings.forEach((encoding,i)=>Object.assign(encoding,limits[i]))
        try { await sender.setParameters(params); return }
        catch { if (this.closed || raw.readyState==='ended') return }
      }
    }
    // Engines with restricted RTCRtpSender parameters may still implement
    // track constraints. No re-capture or extra permission prompt is needed.
    const [width,height,fps]=modes[this.mode]
    await raw.applyConstraints({width:{max:width},height:{max:height},frameRate:{ideal:fps,max:fps}})
  }

  async _sample() {
    if (this.state!=='connected') return
    const people = [this.room.localParticipant,...this.room.remoteParticipants.values()]
    const track = people.map(p=>p.getTrackPublication(sources.video)?.track).find(Boolean)
    if (!track) { this.previous = undefined; return }
    const report = await track.getRTCStatsReport().catch(()=>null)
    if (!report || this.closed) return
    this.onStats(linkStats(report,this.previous,track.isLocal))
    this.previous=report
  }

  _finished(reason) {
    if (this.closed) return
    this.closed = true
    clearInterval(this.timer)
    this.pending.clear()
    this.queue.clear()
    this.room.removeAllListeners()
    this._state('closed',reason)
  }

  close() {
    if (this.closed) return
    this._finished('CLIENT_INITIATED')
    return this.room.disconnect(false).catch(noop)
  }
}
