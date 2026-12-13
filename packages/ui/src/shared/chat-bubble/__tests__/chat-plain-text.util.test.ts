import { describe, it, expect } from 'vitest'
import { chatNeedsRichMarkdown } from '../chat-plain-text.util'

describe('chatNeedsRichMarkdown', () => {
  it('returns false for roleplay prose with bold markers', () => {
    const text = '**拉提：** 今天已经把日记同步和本地检索都整理好啦，你现在可以安心写完今晚的记录。'
    expect(chatNeedsRichMarkdown(text)).toBe(false)
  })

  it('returns true for fenced code blocks', () => {
    expect(chatNeedsRichMarkdown('hello\n```js\ncode\n```')).toBe(true)
  })

  it('returns true for headings and links', () => {
    expect(chatNeedsRichMarkdown('## 标题\n正文')).toBe(true)
    expect(chatNeedsRichMarkdown('见 [文档](https://example.com)')).toBe(true)
  })
})
