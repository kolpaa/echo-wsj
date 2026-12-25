// ScreenCaptureKit and WebAudio run on separate clocks. Keep a small jitter
// buffer and drop the oldest samples on an overrun instead of drifting forever.
class StereoInput extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ring = new Float32Array(2 * 4800)
    this.read = this.write = 0
    this.live = false
    this.port.onmessage = ({ data }) => {
      const samples = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4)
      for (let i=0; i<samples.length; ++i) this.ring[this.write++ % this.ring.length] = samples[i]
      this.read = Math.max(this.read,this.write-this.ring.length)
    }
  }
  process(_, [channels]) {
    const [left,right] = channels
    if (!this.live) this.live = this.write-this.read >= 2*1440
    for (let i=0; this.live && i<left.length; i++) {
      if (this.write === this.read) { this.live = false; break }
      left[i] = this.ring[this.read++ % this.ring.length]
      right[i] = this.ring[this.read++ % this.ring.length]
    }
    return true
  }
}
registerProcessor('stereo-input',StereoInput)
