import test from 'node:test'
import assert from 'node:assert/strict'
import { Call, stereoSDP, VideoQuality, readStats } from '../site/public/client/rtc.js'

const sdp = [
  'v=0',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111',
  'a=rtpmap:111 opus/48000/2',
  'a=fmtp:111 minptime=10;useinbandfec=1',
  'm=video 9 UDP/TLS/RTP/SAVPF 96',
  'a=rtpmap:96 VP8/90000',
  'm=audio 9 UDP/TLS/RTP/SAVPF 109',
  'a=rtpmap:109 opus/48000/2',
  'a=fmtp:109 stereo=0;minptime=10;useinbandfec=1;maxaveragebitrate=32000',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  '',
].join('\r\n')

test('Stereo is requested only for movie audio, preserving voice and FEC', () => {
  const tuned = stereoSDP(sdp)
  assert.equal(tuned, sdp.replace('stereo=0;', '').replace('maxaveragebitrate=32000',
    'stereo=1;sprop-stereo=1;maxaveragebitrate=160000'))
  assert.equal(stereoSDP(tuned), tuned)
  assert.equal(stereoSDP(sdp.replace(/^a=fmtp:109 .*\r\n/m, '')).includes('a=fmtp:109 stereo=1;'), true)
  assert.equal(stereoSDP(sdp.replace('109 opus', '109 other')), sdp.replace('109 opus', '109 other'))
})

test('Quality responds to persistent congestion and recovers more slowly', () => {
  const q = new VideoQuality()
  const source = { width: 3840, height: 2160 }
  assert.equal(q.encoding(source).scaleResolutionDownBy, 2)
  assert.equal(q.encoding(source).maxFramerate, 60)
  assert.equal(q.update(1_000_000, 10), false)
  assert.equal(q.update(9_000_000, 0), false)
  for (let i = 0; i < 4; i++) q.update(1_000_000, 1)
  assert.equal(q.encoding(source).scaleResolutionDownBy, 3)
  assert.equal(q.encoding(source).maxFramerate, 30)
  for (let i = 0; i < 3; i++) assert.equal(q.update(9_000_000, 0), false)
  assert.equal(q.update(9_000_000, 0), true)
  assert.equal(q.encoding(source).scaleResolutionDownBy, 2)
  for (let i = 0; i < 10; i++) q.update(9_000_000, 7)
  assert.equal(q.encoding(source).scaleResolutionDownBy, 6)
  assert.equal(q.encoding({ width: 320, height: 180 }).scaleResolutionDownBy, 1)
})

test('720p mode is a ceiling on wide and portrait screens', () => {
  const q = new VideoQuality('720')
  for (let i = 0; i < 15; i++) q.update(30_000_000, 0)
  assert.equal(q.encoding({ width: 2560, height: 1080 }).scaleResolutionDownBy, 2)
  assert.equal(q.encoding({ width: 1080, height: 1920 }).scaleResolutionDownBy, 1.5)
})

test('1080p mode preserves full HD with a lower frame rate ceiling than auto', () => {
  const q = new VideoQuality('1080')
  const encoding = q.encoding({ width: 1920, height: 1080 })
  assert.equal(encoding.maxFramerate, 30)
  assert.equal(encoding.scaleResolutionDownBy, 1)
})

test('Statistics select the active pair and report interval rates and loss', () => {
  const previous = new Map([
    ['v', { bytesSent: 10_000, timestamp: 1000 }],
    ['in', { bytesReceived: 50_000, timestamp: 1000, packetsReceived: 300, packetsLost: 60 }],
  ])
  const report = new Map([
    ['t', { type: 'transport', selectedCandidatePairId: 'active' }],
    ['old', { type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 0.3 }],
    ['active', { type: 'candidate-pair', currentRoundTripTime: 0.056, availableOutgoingBitrate: 5_000_000 }],
    ['v', { type: 'outbound-rtp', id: 'v', remoteId: 'r', kind: 'video', bytesSent: 1_010_000,
      timestamp: 3000, frameWidth: 1920, frameHeight: 1080, framesPerSecond: 29.97 }],
    ['r', { type: 'remote-inbound-rtp', fractionLost: 0.025 }],
    ['in', { type: 'inbound-rtp', id: 'in', kind: 'video', bytesReceived: 550_000, timestamp: 3000,
      packetsReceived: 399, packetsLost: 61 }],
  ])
  const outgoing = readStats(report, previous, true)
  assert.deepEqual(outgoing.stats, { rtt: 56, bitrate: 4000, width: 1920, height: 1080, fps: 30, loss: 2.5 })
  assert.equal(outgoing.available, 5_000_000)
  const incoming = readStats(report, previous, false)
  assert.equal(incoming.stats.loss, 1)
  assert.equal(incoming.stats.bitrate, 2000)
  assert.equal(readStats(report, undefined, false).stats.bitrate, 0)
})

class Peer {
  transceivers = []
  ice = []
  createDataChannel() {
    return { readyState: 'connecting', close() {}, send(data) { this.sent = data } }
  }
  addTransceiver(track, init) {
    const kind = typeof track === 'string' ? track : track.kind
    const transceiver = {
      direction: init?.direction || 'recvonly',
      sender: {
        track: typeof track === 'string' ? null : track,
        streams: init?.streams,
        setStreams(...streams) { this.streams = streams },
        async replaceTrack(track) { this.track = track },
        getParameters() { return { encodings: [{}] } },
        async setParameters(params) { this.params = params },
      },
      receiver: { track: { kind } },
    }
    this.transceivers.push(transceiver)
    return transceiver
  }
  getTransceivers() { return this.transceivers }
  async createOffer() { return { type: 'offer', sdp } }
  async createAnswer() { return { type: 'answer', sdp } }
  async setLocalDescription(local) {
    this.localDescription = local
    if (local.type === 'answer') this.currentRemoteDescription = this.remoteDescription
  }
  async setRemoteDescription(remote) {
    this.remoteDescription = remote
    if (remote.type === 'offer') {
      for (const kind of ['audio', 'video', 'audio']) this.addTransceiver(kind)
    } else this.currentRemoteDescription = remote
    for (const transceiver of this.transceivers) {
      this.ontrack({ transceiver, track: transceiver.receiver.track })
    }
  }
  async addIceCandidate(candidate) {
    assert.ok(this.remoteDescription)
    this.ice.push(candidate)
  }
  close() {}
}

test('Both peers reserve three slots, can switch sources and stay on one offer', async t => {
  globalThis.RTCPeerConnection = Peer
  globalThis.MediaStream = class {}
  t.after(() => {
    delete globalThis.RTCPeerConnection
    delete globalThis.MediaStream
  })
  const states = []
  const inbound = []
  const signals = []
  const host = new Call({ host: true, signal: msg => signals.push(msg), onState: s => states.push(s) })
  const guest = new Call({ host: false, signal: msg => signals.push(msg), onTrack: slot => inbound.push(slot) })
  t.after(() => { guest.close(); host.close() })
  const mic = { kind: 'audio' }
  await guest.setTrack('voice', mic)
  await Promise.all([host.start(), guest.start()])
  const candidate = { candidate: '1' }
  await guest.receive({ candidate })
  assert.equal(guest.pc.ice.length, 0)
  await guest.receive(signals[0])
  assert.deepEqual(guest.pc.ice, [candidate])
  await host.receive(signals[1])
  assert.equal(guest.senders.voice.track, mic)
  assert.deepEqual(inbound, ['voice', 'video', 'sound'])
  for (const call of [host, guest]) {
    assert.ok(call.pc.transceivers.every(t => t.direction === 'sendrecv'))
    assert.equal(call.senders.video.streams[0], call.senders.sound.streams[0])
    assert.notEqual(call.senders.video.streams[0], call.senders.voice.streams[0])
    assert.equal(call.senders.voice.params.encodings[0].priority, 'high')
    assert.match(call.pc.localDescription.sdp, /;stereo=1;/)
    assert.match(call.pc.remoteDescription.sdp, /;stereo=1;/)
  }
  host.pc.connectionState = 'connected'
  host.pc.onconnectionstatechange()
  assert.equal(host.send({ testing: true }), false)
  assert.deepEqual(states, ['connecting'])
  host.channel.readyState = 'open'
  host.channel.onopen()
  assert.equal(host.send({ testing: true }), true)
  assert.deepEqual(JSON.parse(host.channel.sent), { testing: true })
  const screen = { kind: 'video', getSettings: () => ({ width: 1920, height: 1080 }) }
  await host.setQuality('720')
  await host.setTrack('video', screen)
  assert.equal(host.senders.video.params.encodings[0].scaleResolutionDownBy, 1.5)
  await host.setTrack('video', null)
  await host.setTrack('voice', mic)
  assert.equal(host.senders.video.track, null)
  assert.equal(host.senders.voice.track, mic)
  await assert.rejects(() => host.setTrack('voice', screen))
  assert.equal(signals.length, 2)
  host.close()
  host.close()
  assert.deepEqual(states, ['connecting', 'connected', 'closed'])
})
