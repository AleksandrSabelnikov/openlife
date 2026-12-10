import {v2} from './api'

// The recorder owns the original audio. Caption windows are transient and
// best effort: a slow ASR must never block capture or grow an unbounded queue.
export class LiveCaptions {
    private ctx?: AudioContext
    private node?: AudioWorkletNode
    private frames: ArrayBuffer[] = []
    private queue: Blob[] = []
    private sending = false
    private stopped = false
    private controller = new AbortController()
    constructor(private token: string, private update: (text: string, status: string) => void) {}

    async start(stream: MediaStream) {
        try {
            const ctx = this.ctx = new AudioContext({sampleRate: 16000})
            await ctx.audioWorklet.addModule('/live-pcm.js')
            if (this.stopped) return
            const node = this.node = new AudioWorkletNode(ctx, 'openlife-pcm', {numberOfOutputs: 0})
            node.port.onmessage = ({data}) => {
                if (data) this.frames.push(data)
                if (this.frames.length >= 4 || data === null) this.flush()
                if (data === null) void ctx.close()
            }
            ctx.createMediaStreamSource(stream).connect(node)
        } catch {
            if (!this.stopped) this.update('', 'Предпросмотр недоступен. Запись звука продолжается.')
        }
    }
    pause() { if (this.ctx?.state === 'running') void this.ctx.suspend() }
    resume() { if (this.ctx?.state === 'suspended') void this.ctx.resume() }
    stop() {
        this.stopped = true
        if (this.node) this.node.port.postMessage('stop')
        else if (this.ctx && this.ctx.state !== 'closed') void this.ctx.close()
    }
    cancel() {
        this.controller.abort()
        this.queue = []
        if (!this.stopped) this.stop()
    }
    private flush() {
        if (!this.frames.length) return
        const blob = new Blob(this.frames, {type: 'application/octet-stream'})
        this.frames = []
        if (this.controller.signal.aborted) return
        if (this.queue.length >= 3) {
            this.update('', 'Распознавание отстаёт. Полная запись сохранится.')
            return
        }
        this.queue.push(blob)
        void this.send()
    }
    private async send() {
        if (this.sending) return
        this.sending = true
        while (this.queue.length && !this.controller.signal.aborted) {
            try {
                const {text} = await v2<{text:string}>(this.token, '/realtime/preview', {
                    method: 'POST', body: this.queue.shift(), signal: this.controller.signal,
                })
                if (!this.controller.signal.aborted) this.update(text, '')
            } catch {
                if (!this.controller.signal.aborted) this.update('', 'Не удалось распознать фрагмент. Аудио сохранено в записи.')
            }
        }
        this.sending = false
    }
}
