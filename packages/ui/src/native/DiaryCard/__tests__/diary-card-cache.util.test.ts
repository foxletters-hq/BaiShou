import { describe, expect, it } from 'vitest'
import { areDiaryCardPropsEqual, getCachedDiaryCardDerived } from '../diary-card-cache.util'
import { areChatBubblePropsEqual } from '../../ChatBubble/chat-bubble-memo.util'

describe('getCachedDiaryCardDerived', () => {
  it('reuses cached previewMarkdown and meta for identical diary card inputs', () => {
    const first = getCachedDiaryCardDerived({
      id: 101,
      contentSnippet: '# Heading\nToday was a calm sunny day.\n![photo](attachment/pic.jpg)',
      fullContent: '# Heading\nToday was a calm sunny day.\n![photo](attachment/pic.jpg)',
      hasMedia: true
    })
    const second = getCachedDiaryCardDerived({
      id: 101,
      contentSnippet: '# Heading\nToday was a calm sunny day.\n![photo](attachment/pic.jpg)',
      fullContent: '# Heading\nToday was a calm sunny day.\n![photo](attachment/pic.jpg)',
      hasMedia: true
    })
    expect(second).toBe(first)
    expect(first.meta.imageCount).toBeGreaterThanOrEqual(1)
    expect(first.isLikelyTruncated).toBe(true)
  })

  it('recomputes when snippet or media changes', () => {
    const a = getCachedDiaryCardDerived({
      id: 102,
      contentSnippet: 'short note',
      fullContent: 'short note'
    })
    const b = getCachedDiaryCardDerived({
      id: 102,
      contentSnippet: 'updated longer note with more words',
      fullContent: 'updated longer note with more words'
    })
    expect(b).not.toBe(a)
    expect(b.meta.wordCount).toBeGreaterThan(a.meta.wordCount)
  })
})

describe('areDiaryCardPropsEqual & areChatBubblePropsEqual', () => {
  it('treats semantically identical DiaryCard props as equal across fresh Date and tag arrays', () => {
    const noop = () => {}
    const base = {
      id: 7,
      contentSnippet: 'hello',
      fullContent: 'hello world',
      tags: ['work', 'focus'],
      createdAt: new Date(2026, 4, 10, 8, 0, 0),
      weather: 'sunny',
      mood: 'happy',
      isFavorite: true,
      hasMedia: false,
      showYearMonth: false,
      onClick: noop,
      onEdit: noop,
      onDelete: noop
    }
    expect(
      areDiaryCardPropsEqual(base, {
        ...base,
        tags: ['work', 'focus'],
        createdAt: new Date(2026, 4, 10, 8, 0, 0)
      })
    ).toBe(true)
    expect(
      areDiaryCardPropsEqual(base, {
        ...base,
        isFavorite: false
      })
    ).toBe(false)
  })

  it('skips ChatBubble re-render when non-streaming message fields and profiles match', () => {
    const userProfile = { nickname: 'Alex', avatarPath: null, resolvedAvatarUri: null }
    const aiProfile = { name: 'Companion', emoji: null, avatarPath: null, resolvedAvatarUri: null }
    const ts = new Date(2026, 4, 10, 12, 30, 0)
    const parts = [{ type: 'text', id: 'p1', data: 'hi' }]
    const prev = {
      message: { id: 'm1', role: 'assistant' as const, content: 'hi', timestamp: ts, parts },
      userProfile,
      aiProfile,
      hasChatBackground: false,
      retryDisabled: false,
      error: null
    }
    const next = {
      message: {
        id: 'm1',
        role: 'assistant' as const,
        content: 'hi',
        timestamp: new Date(ts.getTime()),
        parts: [parts[0]!]
      },
      userProfile,
      aiProfile,
      hasChatBackground: false,
      retryDisabled: false,
      error: null
    }
    expect(areChatBubblePropsEqual(prev, next)).toBe(true)
    expect(
      areChatBubblePropsEqual(prev, {
        ...next,
        message: { ...next.message, content: 'hi updated' }
      })
    ).toBe(false)
  })
})
