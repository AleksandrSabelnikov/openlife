// OpenLife implementation of the CV1 GATT frame contract (see docs/convergence).
// No native BLE imports: software qualification cannot assert radio availability.
export type Codec = 0 | 1 | 20 | 21
export type Frame = { codec: Codec; payload: Uint8Array }
export class DeviceManager {
  connected = false
  battery: number | null = null
  codec: Codec | null = null
  dropped = 0
  received = 0
  private last: number | null = null
  private parts: Uint8Array[] = []
  private length = 0
  private nextPart = 0
  constructor(private readonly deliver: (f: Frame) => void) {}
  attach(codec: number, battery: number | null) {
    if (![0, 1, 20, 21].includes(codec)) throw Error('unsupported_codec')
    if (battery !== null && (!Number.isInteger(battery) || battery < 0 || battery > 100))
      throw Error('invalid_battery')
    this.disconnect()
    this.codec = codec as Codec
    this.battery = battery
    this.connected = true
  }
  private reset() {
    this.parts = []
    this.length = 0
    this.nextPart = 0
  }
  disconnect() {
    this.connected = false
    this.codec = null
    this.battery = null
    this.last = null
    this.reset()
  }
  notify(data: Uint8Array) {
    if (!this.connected || this.codec === null) throw Error('not_connected')
    if (data.length <= 3 || data.length > 517) throw Error('invalid_notification')
    const sequence = data[0] + 256 * data[1],
      part = data[2]
    if (this.last !== null) {
      const advance = (sequence - this.last + 65536) % 65536
      if (advance === 0 || advance >= 32768) return // duplicate or stale
      if (advance !== 1) {
        this.dropped += advance - 1
        this.reset()
      }
    }
    this.last = sequence
    // The first fragment of the NEXT frame is the only unambiguous end marker.
    if (part === 0 && this.parts.length) {
      const payload = new Uint8Array(this.length)
      let at = 0
      for (const p of this.parts) {
        payload.set(p, at)
        at += p.length
      }
      this.reset()
      if (this.codec !== 0 || payload.length % 2 === 0) {
        this.deliver({ codec: this.codec, payload })
        this.received++
      }
    }
    if (part !== this.nextPart || this.length + data.length - 3 > 65536) {
      this.reset()
      return
    }
    this.parts.push(data.slice(3))
    this.length += data.length - 3
    this.nextPart++
  }
}

/** Transport simulator only. Its bounded RAM backlog is not firmware flash. */
export class SimulatedPendant {
  private seq = 65534
  private backlog: Uint8Array[] = []
  overflow = 0
  recording = false
  constructor(readonly manager: DeviceManager) {}
  discover() {
    return [{ id: 'sim:omi-cv1', name: 'Omi · симулятор' }]
  }
  connect() {
    this.manager.attach(0, 83)
  }
  disconnect() {
    this.manager.disconnect()
  }
  toggleRecording() {
    this.recording = !this.recording
  }
  sample() {
    if (!this.recording) return
    for (let i = 0; i < 2; i++) {
      const p = Uint8Array.of(this.seq & 255, this.seq >> 8, i, i + 1, 0)
      this.seq = (this.seq + 1) & 65535
      if (this.manager.connected && !this.backlog.length) this.manager.notify(p)
      else {
        if (this.backlog.length === 256) {
          this.backlog.shift()
          this.overflow++
        }
        this.backlog.push(p)
      }
    }
  }
  sync() {
    if (!this.manager.connected) throw Error('not_connected')
    for (const p of this.backlog) this.manager.notify(p)
    this.backlog = []
  }
  get pending() {
    return this.backlog.length
  }
}
