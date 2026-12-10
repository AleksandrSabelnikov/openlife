import { audioSignal, meterLevel } from '../src/services/audio/meter'

afterEach(() => audioSignal.setMode('idle'))

it('maps dBFS to a bounded visual level without treating silence as speech', () => {
  expect(meterLevel(-160)).toBe(0)
  expect(meterLevel(-38)).toBe(0.5)
  expect(meterLevel(-10)).toBe(1)
  expect(meterLevel(0)).toBe(1)
  expect(meterLevel(NaN)).toBe(0)
  expect(meterLevel(null)).toBe(0)
})

it('sends real readings only while recording and honours unsubscribe', () => {
  const listener = jest.fn()
  const unsubscribe = audioSignal.subscribeMeter(listener)
  try {
    audioSignal.setMode('recording')
    audioSignal.pushMetering(-38)
    audioSignal.pushMetering(null)
    audioSignal.setMode('paused')
    audioSignal.pushMetering(0)
    expect(listener.mock.calls).toEqual([[0.5], [0]])

    unsubscribe()
    audioSignal.setMode('recording')
    audioSignal.pushMetering(0)
    expect(listener).toHaveBeenCalledTimes(2)
  } finally { unsubscribe() }
})
