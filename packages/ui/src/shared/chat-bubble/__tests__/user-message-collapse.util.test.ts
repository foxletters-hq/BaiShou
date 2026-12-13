import { describe, expect, it } from 'vitest'
import {
  USER_MESSAGE_COLLAPSE_THRESHOLD_LINES,
  estimateUserMessageVisualLines,
  shouldCollapseUserMessage
} from '../user-message-collapse.util'

describe('user-message-collapse.util', () => {
  it('returns 0 and does not collapse empty or whitespace-only text', () => {
    expect(estimateUserMessageVisualLines('')).toBe(0)
    expect(estimateUserMessageVisualLines('   \n\n  ')).toBe(0)
    expect(shouldCollapseUserMessage('')).toBe(false)
    expect(shouldCollapseUserMessage('   \n  ', 'desktop')).toBe(false)
  })

  it('does not collapse short or medium multi-line messages within threshold', () => {
    const sixLines = Array.from({ length: 6 }, (_, i) => `第 ${i + 1} 行短文本`).join('\n')
    expect(estimateUserMessageVisualLines(sixLines, 18)).toBe(6)
    expect(shouldCollapseUserMessage(sixLines, 'mobile')).toBe(false)
    expect(shouldCollapseUserMessage(sixLines, 'desktop')).toBe(false)

    const eightLines = Array.from(
      { length: USER_MESSAGE_COLLAPSE_THRESHOLD_LINES },
      (_, i) => `line ${i + 1}`
    ).join('\n')
    expect(shouldCollapseUserMessage(eightLines, 'mobile')).toBe(false)
  })

  it('collapses messages exceeding threshold by explicit newlines', () => {
    const nineLines = Array.from({ length: 9 }, (_, i) => `第 ${i + 1} 行`).join('\n')
    expect(estimateUserMessageVisualLines(nineLines, 18)).toBe(9)
    expect(shouldCollapseUserMessage(nineLines, 'mobile')).toBe(true)
    expect(shouldCollapseUserMessage(nineLines, 'desktop')).toBe(true)
  })

  it('collapses single long CJK paragraph on mobile before desktop', () => {
    const paragraph200 = '中'.repeat(200)
    // 200 / 18 = 12 lines on mobile (> 8); 200 / 34 = 6 lines on desktop (<= 8)
    expect(shouldCollapseUserMessage(paragraph200, 'mobile')).toBe(true)
    expect(shouldCollapseUserMessage(paragraph200, 'desktop')).toBe(false)

    const paragraph320 = '中'.repeat(320)
    // 320 / 34 = 10 lines on desktop (> 8)
    expect(shouldCollapseUserMessage(paragraph320, 'desktop')).toBe(true)
  })

  it('accounts for narrower ASCII characters when estimating wrapped lines', () => {
    const asciiShort = 'hello world '.repeat(12) // 144 chars * 0.55 ≈ 79.2 -> 5 lines on mobile
    expect(shouldCollapseUserMessage(asciiShort, 'mobile')).toBe(false)

    const asciiLong = 'hello world '.repeat(30) // 360 chars * 0.55 ≈ 198 -> 11 lines on mobile
    expect(shouldCollapseUserMessage(asciiLong, 'mobile')).toBe(true)
  })
})
