import { DeviceManager, SimulatedPendant } from '../src/services/devices/omi'

test('wrap, duplicate, lost continuation and next intact frame', () => {
  const got: number[][] = []
  const d = new DeviceManager((f) => got.push([...f.payload]))
  d.attach(21, 51)
  const send = (n: number, i: number, b: number) => d.notify(Uint8Array.of(n & 255, n >> 8, i, b))
  send(65534, 0, 1)
  send(65535, 1, 2)
  send(65535, 1, 2)
  send(0, 0, 3)
  expect(got).toEqual([[1, 2]])
  send(2, 2, 4)
  send(3, 0, 5)
  send(4, 0, 6)
  expect(got).toEqual([[1, 2], [5]])
  expect(d.dropped).toBe(1)
  d.disconnect()
  expect(() => send(5, 1, 7)).toThrow('not_connected')
  expect(() => d.attach(77, 0)).toThrow('unsupported_codec')
})
test('simulator reconnect drains bounded backlog, mute survives reconnection', () => {
  const frames: number[][] = []
  const d = new DeviceManager((f) => frames.push([...f.payload]))
  const sim = new SimulatedPendant(d)
  sim.recording = true
  for (let i = 0; i < 130; i++) sim.sample()
  expect(sim.pending).toBe(256)
  expect(sim.overflow).toBe(4)
  sim.recording = false
  sim.connect()
  sim.sync()
  sim.sync()
  sim.sample()
  expect(frames).toHaveLength(127)
  expect(frames[0]).toEqual([1, 0, 2, 0])
  sim.disconnect()
  sim.connect()
  expect(sim.recording).toBe(false)
})
