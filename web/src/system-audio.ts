// Only the mixed MediaStream goes to the existing recorder and captions.
// Neither source is routed to the speakers.
export class SystemMix {
  private readonly id = crypto.randomUUID()
  private readonly ctx = new AudioContext()
  private readonly destination = this.ctx.createMediaStreamDestination()
  private readonly gain = this.ctx.createGain()
  private readonly scheduled = new Set<AudioBufferSourceNode>()
  private next = 0
  private paused = false
  private closed = false
  private timer?: number
  private epoch = 0

  constructor(private readonly mic:MediaStream, private readonly lost:()=>void) {
    this.gain.gain.value = 0.65
    this.gain.connect(this.destination)
    this.ctx.createMediaStreamSource(mic).connect(this.gain)
    mic.getAudioTracks()[0].onended = () => this.fail()
  }

  private command(action:string) {
    return window.__TAURI_INTERNALS__!.invoke('system_audio',{id:this.id,action})
  }

  async start() {
    await this.ctx.resume()
    if (this.closed) throw Error('closed')
    await this.command('start')
    const deadline = performance.now() + 45000
    while (!this.closed && performance.now() < deadline) {
      const packet = await this.command('read')
      if (this.closed) break
      if (new DataView(packet).getUint32(0,true)) {
        this.timer = window.setTimeout(()=>void this.pull(),30)
        return this.destination.stream
      }
      await new Promise(resolve=>window.setTimeout(resolve,80))
    }
    throw Error('not_ready')
  }

  private async pull() {
    const epoch = this.epoch
    try {
      const packet = await this.command('read')
      if (this.closed) return
      if (!this.paused && epoch===this.epoch && packet.byteLength>4) {
        if (this.ctx.state !== 'running') throw Error('audio_stalled')
        // Bound latency when the input and output devices have different clocks.
        if (this.next > this.ctx.currentTime + 0.25) this.flush()
        const samples = new Float32Array(packet,4)
        const rate = new DataView(packet).getUint32(0,true)
        const buffer = this.ctx.createBuffer(1,samples.length,rate)
        buffer.copyToChannel(samples,0)
        const source = this.ctx.createBufferSource()
        source.buffer = buffer
        source.connect(this.gain)
        this.scheduled.add(source)
        source.onended = () => this.scheduled.delete(source)
        const now = this.ctx.currentTime
        if (this.next < now) this.next = now + 0.045
        source.start(this.next)
        this.next += buffer.duration
      }
      this.timer = window.setTimeout(()=>void this.pull(),30)
    } catch { this.fail() }
  }

  private flush() {
    for (const source of this.scheduled) source.stop()
    this.scheduled.clear()
    this.next = 0
  }

  pause(paused:boolean) {
    this.paused = paused
    this.epoch++
    this.flush()
    void this.command(paused?'pause':'resume').catch(()=>this.fail())
  }

  private fail() {
    if (!this.closed) this.lost()
  }

  close() {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.timer)
    this.mic.getTracks().forEach(t=>t.stop())
    this.destination.stream.getTracks().forEach(t=>t.stop())
    void this.ctx.close()
    void this.command('stop').catch(()=>{})
  }
}
