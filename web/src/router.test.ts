import { describe, expect, it } from 'vitest'
import { match } from './router'

describe('match', () => {
  it('extracts path parameters', () => {
    expect(match('/app/conversations/:id', '/app/conversations/abc')).toEqual({ id: 'abc' })
  })

  it('decodes URI-encoded parameters', () => {
    expect(match('/app/conversations/:id', '/app/conversations/ab%20c%2Fd')).toEqual({ id: 'ab c/d' })
  })

  it('ignores the query string', () => {
    expect(match('/app/conversations/:id', '/app/conversations/abc?tab=transcript')).toEqual({ id: 'abc' })
  })

  it('rejects a different segment count', () => {
    expect(match('/app/conversations/:id', '/app/conversations/abc/marks')).toBeNull()
    expect(match('/app/conversations/:id', '/app/conversations')).toBeNull()
  })

  it('rejects a different static segment', () => {
    expect(match('/app/conversations/:id', '/app/bookmarks/abc')).toBeNull()
  })
})
