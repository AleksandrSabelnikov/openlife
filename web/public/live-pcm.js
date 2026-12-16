// Prefer a short quiet gap after two seconds; never discard quiet speech.
class LivePCM extends AudioWorkletProcessor {
    constructor() {
        super()
        this.buf = new DataView(new ArrayBuffer(160000))
        this.n = 0
        this.peak = this.power = this.quiet = 0
        this.paused = false
        this.done = false
        this.port.onmessage = ({data}) => {
            if (data === 'pause') { this.paused = true; this.flush(); return }
            if (data === 'resume') { this.paused = false; return }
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
        this.peak = this.power = this.quiet = 0
    }

    process(inputs) {
        if (this.done) return false
        if (this.paused) return true
        const ch = inputs[0]?.[0]
        if (ch) for (const sample of ch) {
            const x = Math.max(-1, Math.min(1, sample))
            this.buf.setInt16(2 * this.n++, Math.round(x * (x < 0 ? 32768 : 32767)), true)
            this.power += x*x
            if (this.n % 320 === 0) {
                this.peak = Math.max(this.peak, this.power)
                this.quiet = this.power <= this.peak / 500 ? this.quiet + 1 : 0
                this.power = 0
                if (this.n === 80000 || (this.n >= 32000 && this.quiet >= 10)) this.flush()
            }
        }
        return true
    }
}

registerProcessor('openlife-pcm', LivePCM)
