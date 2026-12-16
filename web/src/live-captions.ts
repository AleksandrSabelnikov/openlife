import {v2} from './api'

export const signalNames = {
    decision:'Решение',commitment:'Обещание',task:'Задача',deadline:'Срок',question:'Вопрос',
}
type Signal = keyof typeof signalNames
export type Caption = {start:number; text:string; speaker?:number; tags?:Signal[]}
type Response = {text:string; segments?:{start:number;text:string;speaker?:string;tags?:Signal[]}[]}

// The recorder owns the original audio. Caption windows are transient and
// best effort: a slow ASR must never block capture or grow an unbounded queue.
export class LiveCaptions {
    private ctx?: AudioContext
    private node?: AudioWorkletNode
    private elapsed = 0
    private session = crypto.randomUUID()
    private speakers = new Map<string,number>()
    private queue: {body:Blob; start:number}[] = []
    private sending = false
    private stopped = false
    private paused = false
    private finished = false
    private controller = new AbortController()
    constructor(private token: string, private update: (rows: Caption[], status: string) => void) {}

    async start(stream: MediaStream) {
        try {
            const ctx = this.ctx = new AudioContext({sampleRate: 16000})
            await ctx.audioWorklet.addModule('/live-pcm.js?v=2')
            if (this.stopped) return
            const node = this.node = new AudioWorkletNode(ctx, 'openlife-pcm', {numberOfOutputs: 0})
            node.port.onmessage = ({data}) => {
                if (data) this.enqueue(data)
                else {
                    this.finished = true
                    if (!this.sending) this.release()
                    void ctx.close()
                }
            }
            if (this.paused) node.port.postMessage('pause')
            ctx.createMediaStreamSource(stream).connect(node)
        } catch {
            if (!this.stopped) this.update([], 'Предпросмотр недоступен — запись звука продолжается')
        }
    }
    pause() { this.paused=true; this.node?.port.postMessage('pause') }
    resume() { this.paused=false; this.node?.port.postMessage('resume') }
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
    private release() {
        this.speakers.clear()
        void v2(this.token,'/realtime/preview',{method:'DELETE',headers:{'X-Caption-Session':this.session}}).catch(()=>{})
    }
    private enqueue(data:ArrayBuffer) {
        if (this.controller.signal.aborted) return
        const start=this.elapsed
        this.elapsed+=data.byteLength/32000
        if (data.byteLength<6400) return
        if (this.queue.length >= 3) {
            this.update([], 'Распознавание отстаёт — полная запись сохранится')
            return
        }
        this.queue.push({body:new Blob([data], {type:'application/octet-stream'}),start})
        void this.send()
    }
    private async send() {
        if (this.sending) return
        this.sending = true
        while (this.queue.length && !this.controller.signal.aborted) {
            try {
                const {body,start}=this.queue.shift()!
                const {text,segments} = await v2<Response>(this.token, '/realtime/preview', {
                    method: 'POST', body, signal: this.controller.signal,headers:{'X-Caption-Session':this.session},
                })
                if (this.controller.signal.aborted) break
                const rows=segments?.map(row=>{
                    if(row.speaker && !this.speakers.has(row.speaker)) this.speakers.set(row.speaker,this.speakers.size+1)
                    return {start:start+row.start,text:row.text,tags:row.tags,speaker:row.speaker?this.speakers.get(row.speaker):undefined}
                }) ?? (text?[{text,start}]:[])
                this.update(rows, '')
            } catch {
                if (!this.controller.signal.aborted) this.update([], 'Не удалось распознать фрагмент — аудио сохранено в записи')
            }
        }
        this.sending = false
        if (this.finished) this.release()
    }
}
