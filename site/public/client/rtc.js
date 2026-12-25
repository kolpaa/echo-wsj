// Fixed order in both SDPs. The screen and its soundtrack share a stream ID
// for A/V sync. They can come and go without renegotiating the voice call.
const slots = ['voice', 'video', 'sound']
const mediaKind = slot => slot === 'video' ? 'video' : 'audio'
const defaultIce = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
]

// Opus is mono unless the receiving peer requests stereo (RFC 7587).
// Advertise it only on the movie m-line, retaining the browser's other fmtp.
export function stereoSDP(sdp) {
  let audio = 0
  return sdp.split(/(?=^m=)/m).map(section => {
    if (!section.startsWith('m=audio ') || ++audio !== 2) return section
    const opus = section.match(/^a=rtpmap:(\d+) opus\/48000\/2\s*$/im)
    if (!opus) return section
    const prefix = 'a=fmtp:' + opus[1] + ' '
    const lines = section.trimEnd().split(/\r?\n/)
    const index = lines.findIndex(line => line.startsWith(prefix))
    const params = index < 0 ? [] : lines[index].slice(prefix.length).split(';')
      .map(value => value.trim()).filter(value => !/^(?:stereo|sprop-stereo|maxaveragebitrate)=/i.test(value))
    params.push('stereo=1', 'sprop-stereo=1', 'maxaveragebitrate=160000')
    lines[index < 0 ? lines.length : index] = prefix + params.join(';')
    return lines.join('\r\n') + '\r\n'
  }).join('')
}

// Leave the instantaneous rate to WebRTC congestion control. Adjust ceilings
// only after consecutive samples, with extra headroom for a quality increase.
const levels = [
  { height: 360,  fps: 20, budget: 0,       max: 1_500_000 },
  { height: 540,  fps: 24, budget: 950_000, max: 2_800_000 },
  { height: 720,  fps: 30, budget: 1_800_000, max: 5_000_000 },
  { height: 1080, fps: 30, budget: 3_600_000, max: 8_500_000 },
  { height: 1080, fps: 60, budget: 6_500_000, max: 13_000_000 },
]

export class VideoQuality {
  constructor(mode = 'auto') {
    this.max = mode === '720' ? 2 : mode === '1080' ? 3 : levels.length - 1
    this.level = this.max
    this.streak = 0
  }

  update(available, loss, cpu) {
    const lowRate = available > 0 && available < levels[this.level].budget
    const next = levels[this.level + 1]
    if (this.level > 0 && (lowRate || loss >= 5 || cpu)) {
      this.streak = Math.min(0, this.streak) - 1
    } else if (this.level < this.max && !cpu && loss < 2 &&
               (!available || available >= next.budget * 1.15)) {
      this.streak = Math.max(0, this.streak) + 1
    } else {
      this.streak = 0
    }
    if (this.streak > -2 && this.streak < 4) return false
    this.level += Math.sign(this.streak)
    this.streak = 0
    return true
  }

  encoding({ width = 0, height = 0 }) {
    const level = levels[this.level]
    return {
      maxBitrate: level.max,
      maxFramerate: level.fps,
      scaleResolutionDownBy: Math.max(1, Math.min(width, height) / level.height,
        Math.max(width, height) / (level.height * 16 / 9)),
    }
  }
}

export function readStats(report, previous, sharing) {
  const all = [...report.values()]
  const transport = all.find(row => row.type === 'transport' && row.selectedCandidatePairId)
  const pair = report.get(transport?.selectedCandidatePairId) ||
    all.find(row => row.type === 'candidate-pair' && row.nominated && row.state === 'succeeded')
  const direction = sharing ? 'outbound-rtp' : 'inbound-rtp'
  const video = all.find(row => row.type === direction && row.kind === 'video' && !row.isRemote)
  const remote = report.get(video?.remoteId)
  const before = previous?.get(video?.id)
  const bytes = sharing ? 'bytesSent' : 'bytesReceived'
  const delta = video?.[bytes] - before?.[bytes]
  const ms = video?.timestamp - before?.timestamp
  const lost = Math.max(0, video?.packetsLost - before?.packetsLost)
  const received = video?.packetsReceived - before?.packetsReceived
  const loss = sharing ? (remote?.fractionLost || 0) : lost / (lost + received) || 0
  return {
    stats: {
      rtt: Math.round(1000 * (pair?.currentRoundTripTime ?? remote?.roundTripTime ?? 0)),
      bitrate: ms > 0 && delta > 0 ? Math.round(8 * delta / ms) : 0,
      width: video?.frameWidth || 0,
      height: video?.frameHeight || 0,
      fps: Math.round(video?.framesPerSecond || 0),
      loss: Math.round(1000 * loss) / 10,
    },
    available: pair?.availableOutgoingBitrate,
    cpu: video?.qualityLimitationReason === 'cpu',
  }
}

const noop = () => {}

export class Call {
  constructor({ host, signal, onTrack = noop, onState = noop, onMessage = noop,
                onStats = noop, iceServers = defaultIce }) {
    this.host = host
    this.signal = signal
    this.onState = onState
    this.onStats = onStats
    this.quality = new VideoQuality()
    this.tracks = { voice: null, video: null, sound: null }
    this.senders = {}
    this.voice = new MediaStream()
    this.movie = new MediaStream()
    this.outbox = Promise.resolve()
    this.inbox = Promise.resolve()
    this.candidates = []
    const pc = this.pc = new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' })
    pc.onicecandidate = ({ candidate }) => {
      if (candidate?.candidate) this._post({ candidate: candidate.toJSON() })
    }
    pc.ontrack = ({ transceiver, track }) => {
      const slot = slots[pc.getTransceivers().indexOf(transceiver)]
      if (!this.closed && slot && track.kind === mediaKind(slot)) onTrack(slot, track)
    }
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState
      if (state === 'connected') {
        if (this.channel.readyState === 'open') this._state(state)
      } else if (state !== 'new') this._state(state)
    }
    // Both endpoints create the same reliable, ordered control channel.
    const channel = this.channel = pc.createDataChannel('control', { negotiated: true, id: 0 })
    channel.onopen = () => this._state('connected')
    channel.onclose = () => this._state('closed')
    channel.onerror = () => this._state('failed')
    channel.onmessage = ({ data }) => {
      if (this.closed || typeof data !== 'string' || data.length > 16384) return
      let message
      try { message = JSON.parse(data) } catch { return }
      if (message && typeof message === 'object' && !Array.isArray(message)) onMessage(message)
    }
  }

  _state(state) {
    if (this.closed || this.state === state) return
    this.state = state
    if (state === 'connected' && !this.timer) {
      this.timer = setInterval(() => this._sample(), 2000)
    }
    this.onState(state)
  }

  _post(message) {
    this.outbox = this.outbox.then(() => {
      if (!this.closed) return this.signal(message)
    }).catch(() => {
      // A late STUN candidate may arrive after signaling has been retired.
      if (this.channel.readyState !== 'open') this._state('failed')
    })
    return this.outbox
  }

  async start() {
    if (this.closed || this.started) return
    this.started = true
    this._state('connecting')
    if (!this.host) return
    for (const slot of slots) {
      const { sender } = this.pc.addTransceiver(this.tracks[slot] || mediaKind(slot), {
        direction: 'sendrecv', streams: [slot === 'voice' ? this.voice : this.movie],
      })
      this.senders[slot] = sender
    }
    await this._describe(await this.pc.createOffer())
  }

  async _describe(description) {
    // Both sides must install the same format locally as well as signaling it.
    // Otherwise Chromium sends stereo but decodes the movie into mono.
    const stereo = { type: description.type, sdp: stereoSDP(description.sdp) }
    try {
      await this.pc.setLocalDescription(stereo)
    } catch (error) {
      // Some engines require an unmodified local SDP. Keep calls working in mono.
      if (stereo.sdp === description.sdp || this.closed) throw error
      await this.pc.setLocalDescription(description)
      return this._post({ description })
    }
    await this._post({ description: stereo })
  }

  receive(message) {
    this.inbox = this.inbox.then(() => this._receive(message))
    return this.inbox
  }

  async _receive({ description, candidate }) {
    if (this.closed) return
    const pc = this.pc
    if (candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(candidate)
      else this.candidates.push(candidate)
      return
    }
    if (pc.remoteDescription || description?.type !== (this.host ? 'answer' : 'offer')) return
    await pc.setRemoteDescription(description)
    if (!this.host) {
      const transceivers = pc.getTransceivers()
      if (transceivers.length !== slots.length) throw new Error('Несовместимая версия звонка')
      for (const [index, slot] of slots.entries()) {
        const transceiver = transceivers[index]
        transceiver.direction = 'sendrecv'
        const sender = this.senders[slot] = transceiver.sender
        sender.setStreams?.(slot === 'voice' ? this.voice : this.movie)
        if (this.tracks[slot]) await sender.replaceTrack(this.tracks[slot])
      }
      await this._describe(await pc.createAnswer())
    }
    for (const queued of this.candidates.splice(0)) await pc.addIceCandidate(queued)
    await Promise.all(slots.map(slot => this._configure(slot)))
  }

  async setTrack(slot, track) {
    if (!slots.includes(slot) || (track && track.kind !== mediaKind(slot))) {
      throw new TypeError('Неверная звуковая или видеодорожка')
    }
    if (this.closed) return
    if (track && 'contentHint' in track) {
      track.contentHint = { voice: 'speech', sound: 'music', video: 'motion' }[slot]
    }
    const sender = this.senders[slot]
    if (sender) await sender.replaceTrack(track)
    this.tracks[slot] = track
    if (track && sender && this.pc.currentRemoteDescription) await this._configure(slot)
  }

  async setQuality(mode) {
    this.quality = new VideoQuality(mode)
    if (this.pc.currentRemoteDescription) await this._configure('video')
  }

  async _configure(slot) {
    const sender = this.senders[slot]
    if (this.closed || !sender) return
    const parameters = sender.getParameters()
    const encoding = parameters.encodings?.[0]
    if (!encoding) return
    if (slot === 'video') {
      Object.assign(encoding, this.quality.encoding(sender.track?.getSettings() || {}))
      parameters.degradationPreference = 'balanced'
    } else {
      encoding.maxBitrate = slot === 'voice' ? 64_000 : 160_000
    }
    encoding.priority = encoding.networkPriority = { voice: 'high', sound: 'medium', video: 'low' }[slot]
    try {
      await sender.setParameters(parameters)
    } catch {
      // Some engines reject optional priority controls. Preserve media and
      // try just the bitrate ceiling before leaving adaptation to WebRTC.
      const fallback = sender.getParameters()
      if (!this.closed && fallback.encodings?.length) {
        fallback.encodings[0].maxBitrate = encoding.maxBitrate
        await sender.setParameters(fallback).catch(noop)
      }
    }
  }

  async _sample() {
    if (this.closed || this.state !== 'connected') return
    const report = await this.pc.getStats().catch(() => null)
    if (!report || this.closed) return
    const sharing = Boolean(this.senders.video?.track)
    const { stats, available, cpu } = readStats(report, this.previous, sharing)
    this.previous = report
    if (sharing && this.quality.update(available, stats.loss, cpu)) await this._configure('video')
    if (!this.closed) this.onStats(stats)
  }

  send(message) {
    if (this.closed || this.channel.readyState !== 'open') return false
    try { this.channel.send(JSON.stringify(message)); return true }
    catch { return false }
  }

  close() {
    if (this.closed) return
    this.closed = true
    clearInterval(this.timer)
    this.channel.close()
    this.pc.close()
    this.candidates.length = 0
    if (this.state !== 'closed') this.onState('closed')
  }
}
