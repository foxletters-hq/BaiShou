import { describe, expect, it, vi } from 'vitest'
import {
  collectAgentGatePendingLookupKeys,
  loadAgentGatePendingNameMaps,
  lookupAgentGatePendingName,
  truncateAgentGateId
} from '../agent-gate-pending-labels.util'

describe('truncateAgentGateId', () => {
  it('should keep a short id unchanged when it is at most 12 characters', () => {
    expect(truncateAgentGateId('abc')).toBe('abc')
    expect(truncateAgentGateId('123456789012')).toBe('123456789012')
  })

  it('should truncate a long id to the first 10 characters plus an ellipsis', () => {
    expect(truncateAgentGateId('2f80f995-f123-4567')).toBe('2f80f995-f…')
  })
})

describe('lookupAgentGatePendingName', () => {
  it('should return the mapped name when it exists', () => {
    expect(lookupAgentGatePendingName('s-1', { 's-1': 'Morning Review' })).toBe('Morning Review')
  })

  it('should fall back to a truncated id when the name is missing', () => {
    expect(lookupAgentGatePendingName('a1e94e8f-e77c-447b-9233-6b7063ef1c47', {})).toBe(
      'a1e94e8f-e…'
    )
  })
})

describe('collectAgentGatePendingLookupKeys', () => {
  it('should collect unique session ids from pending groups', () => {
    expect(
      collectAgentGatePendingLookupKeys([
        { sessionId: 's-1' },
        { sessionId: 's-1' },
        { sessionId: 's-2' }
      ])
    ).toEqual({
      sessionIds: ['s-1', 's-2']
    })
  })
})

describe('loadAgentGatePendingNameMaps', () => {
  it('should load session titles from getSession', async () => {
    const maps = await loadAgentGatePendingNameMaps(
      { sessionIds: ['s-1', 's-2'] },
      {
        getSession: async (sessionId) =>
          sessionId === 's-1' ? { title: 'Outline' } : { title: 'Diary Review' },
        untitledSession: 'Untitled'
      }
    )

    expect(maps.sessionTitles).toEqual({
      's-1': 'Outline',
      's-2': 'Diary Review'
    })
  })

  it('should use the untitled fallback when a session exists but has an empty title', async () => {
    const getSession = vi.fn(async () => ({ title: '   ' }))
    const maps = await loadAgentGatePendingNameMaps(
      { sessionIds: ['s-empty'] },
      {
        getSession,
        untitledSession: 'Untitled'
      }
    )

    expect(maps.sessionTitles).toEqual({ 's-empty': 'Untitled' })
    expect(getSession).toHaveBeenCalledWith('s-empty')
  })

  it('should keep maps empty when lookups fail so the UI can fall back to ids', async () => {
    const maps = await loadAgentGatePendingNameMaps(
      { sessionIds: ['s-1'] },
      {
        getSession: async () => {
          throw new Error('session unavailable')
        },
        untitledSession: 'Untitled'
      }
    )

    expect(maps).toEqual({ sessionTitles: {} })
  })
})
