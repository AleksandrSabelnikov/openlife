import {expect, it} from 'vitest'
import {localMediaUrl} from './local-media'

it.each([
    ['audio/wav', 'audio/wav'],
    ['video/mp4', 'video/mp4'],
    ['text/html', 'application/octet-stream'],
    ['image/svg+xml', 'application/octet-stream'],
    ['', 'application/octet-stream'],
])('local preview preserves bytes without exposing a document type: %s', async (type, expected) => {
    const file = new File([new Uint8Array([0, 1, 128, 255])], 'recording.wav', {type})
    const url = localMediaUrl(file)
    try {
        const preview = await fetch(url)
        expect(preview.headers.get('content-type')).toBe(expected)
        expect(await preview.arrayBuffer()).toEqual(await file.arrayBuffer())
        expect(file.type).toBe(type)
    } finally {
        URL.revokeObjectURL(url)
    }
})
