import { describe, expect, it } from 'vitest'
import { cleanSessionSnippet } from '../clean-session-snippet.util'

describe('cleanSessionSnippet', () => {
  it('strips horizontal rules, headings, bold markers, inline code, and links from raw Markdown snippets', () => {
    const raw =
      '---\n## 1. 怎么看这张截图\n**核心结论**：请检查 `useChatScroll.ts` 与 [设计规范](https://example.com) 的底部留白。'
    expect(cleanSessionSnippet(raw)).toBe(
      '1. 怎么看这张截图 核心结论：请检查 useChatScroll.ts 与 设计规范 的底部留白。'
    )
  })

  it('handles inline collapsed Markdown noise and image syntax gracefully', () => {
    expect(cleanSessionSnippet('好的呀 --- ### 下一节 ![示例截图](local:///a.png) 已保存')).toBe(
      '好的呀 下一节 [示例截图] 已保存'
    )
    expect(cleanSessionSnippet('   ')).toBe('')
    expect(cleanSessionSnippet(undefined)).toBe('')
  })
})
