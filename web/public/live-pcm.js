// AudioWorklet: ordered PCM16LE frames. Flush the last partial second on stop.
class LivePCM extends AudioWorkletProcessor {
    constructor() {
        super()
        this.buf = new DataView(new ArrayBuffer(32000))
        this.n = 0
        this.done = false
        this.port.onmessage = () => {
            this.done = true
            this.flush()
            this.port.postMessage(null)
        }
    }

    flush() {
        if (!this.n) return
        const data = this.buf.buffer.slice(0, this.n * 2)
        this.port.postMessage(data, [data])
        this.n = 0
    }

    process(inputs) {
        if (this.done) return false
        const ch = inputs[0]?.[0]
        if (ch) for (const sample of ch) {
            const x = Math.max(-1, Math.min(1, sample))
            this.buf.setInt16(2 * this.n++, Math.round(x * (x < 0 ? 32768 : 32767)), true)
            if (this.n === 16000) this.flush()
        }
        return true
    }
}

registerProcessor('openlife-pcm', LivePCM)
