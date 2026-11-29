import { describe, expect, it } from 'vitest'
import { fmtBytes, fmtClock, sseEvents } from './api'

function sseResponse(chunks: string[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
      controller.close()
    },
  })
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
}

describe('sseEvents', () => {
  it('parses named events with JSON payloads across chunk boundaries', async () => {
    const events = []
    for await (const event of sseEvents(
      sseResponse(['event: avatar\ndata: {"a":1}\n\nevent: stage\ndata: {"l":', '"x"}\n\n']),
    )) {
      events.push(event)
    }
    expect(events).toEqual([
      { event: 'avatar', data: { a: 1 } },
      { event: 'stage', data: { l: 'x' } },
    ])
  })

  it('defaults the event name to message and keeps non-JSON data as text', async () => {
    const events = []
    for await (const event of sseEvents(sseResponse(['data: plain text\n\nevent: x\ndata: not json\n\n']))) {
      events.push(event)
    }
    expect(events).toEqual([
      { event: 'message', data: 'plain text' },
      { event: 'x', data: 'not json' },
    ])
  })

  it('skips comment keep-alives and empty blocks', async () => {
    const events = []
    for await (const event of sseEvents(sseResponse([': connected\n\n\n\nevent: a\ndata: {}\n\n']))) {
      events.push(event)
    }
    expect(events).toEqual([{ event: 'a', data: {} }])
  })
})

describe('formatters', () => {
  it('formats clocks as m:ss', () => {
    expect(fmtClock(0)).toBe('0:00')
    expect(fmtClock(95)).toBe('1:35')
    expect(fmtClock(3599)).toBe('59:59')
  })

  it('formats sizes in MiB', () => {
    expect(fmtBytes(1048576)).toBe('1 МиБ')
  })
})
