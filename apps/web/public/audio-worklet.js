/* PCM16, mono, 16 kHz; averaging resampling retains phase across audio frames. */
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.active = false
    this.ratio = sampleRate / 16000
    this.remaining = this.ratio
    this.sum = 0
    this.buffer = new Int16Array(80000)
    this.length = 0
    this.port.onmessage = ({ data }) => {
      if (data === 'start') {
        this.active = true; this.remaining = this.ratio; this.sum = 0; this.length = 0
      } else if (data === 'stop') {
        this.active = false
        const tail = this.buffer.slice(0, this.length)
        this.length = 0
        this.port.postMessage({ type: 'stopped', pcm: tail.buffer }, [tail.buffer])
      }
    }
  }
  process(inputs) {
    if (!this.active || !inputs[0]?.[0]) return true
    for (const value of inputs[0][0]) {
      let available = 1
      while (available > 1e-9) {
        const take = Math.min(available, this.remaining)
        this.sum += value * take; this.remaining -= take; available -= take
        if (this.remaining < 1e-9) {
          const sample = Math.max(-1, Math.min(1, this.sum / this.ratio))
          this.buffer[this.length++] = Math.round(sample * (sample < 0 ? 32768 : 32767))
          this.sum = 0; this.remaining = this.ratio
          if (this.length === this.buffer.length) {
            this.port.postMessage({ type: 'chunk', pcm: this.buffer.buffer }, [this.buffer.buffer])
            this.buffer = new Int16Array(80000); this.length = 0
          }
        }
      }
    }
    // The output remains silent; the microphone is never monitored to speakers.
    return true
  }
}
registerProcessor('pcm-capture', PcmCapture)
