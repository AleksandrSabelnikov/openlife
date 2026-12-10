import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { current, dismiss, subscribe, toast, _reset } from './toast-store'

describe('toast store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    _reset()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('pushes a toast, notifies subscribers, and auto-dismisses', () => {
    const seen: number[][] = []
    const unsub = subscribe(items => seen.push(items.map(t => t.id)))
    const id = toast('Привет')
    expect(current().map(t => t.id)).toEqual([id])
    vi.advanceTimersByTime(4200) // default duration → leaving
    expect(current().map(t => [t.id, t.leaving])).toEqual([[id, true]])
    vi.advanceTimersByTime(200) // leave fade → removed
    expect(current()).toEqual([])
    unsub()
    expect(seen.length).toBeGreaterThanOrEqual(2)
  })

  it('marks an item leaving before removing it', () => {
    const id = toast('Скоро')
    dismiss(id)
    expect(current().map(t => [t.id, t.leaving])).toEqual([[id, true]])
    vi.advanceTimersByTime(200)
    expect(current()).toEqual([])
  })

  it('caps the stack at four, dropping the oldest active toast', () => {
    const ids = [toast('1'), toast('2'), toast('3'), toast('4'), toast('5')]
    // Oldest (1) dropped; 5 waiting to leave is not counted against the cap.
    expect(current().map(t => t.id)).toEqual(ids.slice(1))
  })

  it('keeps leaving items until the fade finishes, then removes them', () => {
    const a = toast('A')
    const b = toast('B')
    dismiss(a)
    expect(current().map(t => t.id)).toEqual([a, b])
    vi.advanceTimersByTime(200)
    expect(current().map(t => t.id)).toEqual([b])
  })

  it('honors a custom duration', () => {
    const id = toast('Коротко', { duration: 500 })
    vi.advanceTimersByTime(499)
    expect(current().map(t => [t.id, t.leaving])).toEqual([[id, undefined]])
    vi.advanceTimersByTime(1) // at 500ms → leaving
    expect(current().map(t => [t.id, t.leaving])).toEqual([[id, true]])
    vi.advanceTimersByTime(200) // fade → removed
    expect(current()).toEqual([])
  })
})
