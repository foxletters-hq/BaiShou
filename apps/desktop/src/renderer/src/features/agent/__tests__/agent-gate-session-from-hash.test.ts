import { describe, expect, it } from 'vitest'
import { sessionIdFromDesktopLocationHash } from '../agent-gate-session-from-hash.util'

describe('sessionIdFromDesktopLocationHash', () => {
  it('should read companion chat session ids from the hash', () => {
    expect(sessionIdFromDesktopLocationHash('#/chat/sess_abc')).toBe('sess_abc')
  })

  it('should return null for non-chat routes', () => {
    expect(sessionIdFromDesktopLocationHash('#/diary')).toBeNull()
    expect(sessionIdFromDesktopLocationHash('#/memory/graph')).toBeNull()
    expect(sessionIdFromDesktopLocationHash('#/chat')).toBeNull()
  })
})
