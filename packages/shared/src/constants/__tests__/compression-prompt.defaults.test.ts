import { describe, it, expect } from 'vitest'
import {
  ASSISTANT_COMPRESS_KEEP_TURNS_MAX,
  ASSISTANT_COMPRESS_KEEP_TURNS_MIN,
  ASSISTANT_COMPRESS_THRESHOLD_MAX,
  ASSISTANT_COMPRESS_THRESHOLD_MIN,
  ASSISTANT_COMPRESS_THRESHOLD_STEP,
  DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
  DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD,
  DEFAULT_ASSISTANT_CONTEXT_WINDOW
} from '../assistant-memory-defaults.constants'
import {
  DEFAULT_COMPRESSION_SYSTEM_PROMPTS,
  getDefaultCompressionSystemPrompt,
  resolveCompressionPromptLocale,
  adaptCompressionSystemPrompt
} from '../compression-prompt.defaults'

describe('assistant-memory-defaults & compression-prompt.defaults', () => {
  it('defines -1 / 200k / 6 memory defaults and smooth slider bounds', () => {
    expect(DEFAULT_ASSISTANT_CONTEXT_WINDOW).toBe(-1)
    expect(DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD).toBe(200_000)
    expect(DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS).toBe(6)
    expect(ASSISTANT_COMPRESS_THRESHOLD_MIN).toBe(20_000)
    expect(ASSISTANT_COMPRESS_THRESHOLD_MAX).toBe(1_000_000)
    expect(ASSISTANT_COMPRESS_THRESHOLD_STEP).toBe(10_000)
    expect(ASSISTANT_COMPRESS_KEEP_TURNS_MIN).toBe(1)
    expect(ASSISTANT_COMPRESS_KEEP_TURNS_MAX).toBe(20)
  })

  it('zh default focuses on companion memory not code specs and anchors incremental merge', () => {
    const zh = DEFAULT_COMPRESSION_SYSTEM_PROMPTS.zh
    expect(zh).toContain('记忆压缩专家')
    expect(zh).toContain('关键事件')
    expect(zh).toContain('情绪')
    expect(zh).toContain('<previous-summary>')
    expect(zh).toContain('只输出滚动摘要正文')
    expect(zh).not.toContain('代码、路径、命令、错误、偏好、待办')
  })

  it('resolves locale for getDefaultCompressionSystemPrompt', () => {
    expect(resolveCompressionPromptLocale('en-US')).toBe('en')
    expect(resolveCompressionPromptLocale('zh-TW')).toBe('zh-TW')
    expect(getDefaultCompressionSystemPrompt('ja')).toBe(DEFAULT_COMPRESSION_SYSTEM_PROMPTS.ja)
  })

  it('provides all four locales with <previous-summary> incremental guidance', () => {
    expect(Object.keys(DEFAULT_COMPRESSION_SYSTEM_PROMPTS).sort()).toEqual(
      ['en', 'ja', 'zh', 'zh-TW'].sort()
    )
    for (const locale of ['zh', 'zh-TW', 'en', 'ja'] as const) {
      expect(DEFAULT_COMPRESSION_SYSTEM_PROMPTS[locale]).toContain('<previous-summary>')
    }
  })

  it('getDefaultCompressionSystemPrompt omits per-message time metadata when wrapMessageTime is false', () => {
    const withMeta = getDefaultCompressionSystemPrompt('zh')
    const plain = getDefaultCompressionSystemPrompt('zh', { wrapMessageTime: false })
    expect(withMeta).toContain('<message-time>')
    expect(withMeta).toContain('<message-content>')
    expect(plain).not.toContain('<message-time>')
    expect(plain).toContain('纯文本')
  })

  it('adaptCompressionSystemPrompt adjusts custom prompts when wrapMessageTime is false across locales', () => {
    const custom = DEFAULT_COMPRESSION_SYSTEM_PROMPTS.en
    const adapted = adaptCompressionSystemPrompt(custom, 'en', { wrapMessageTime: false })
    expect(custom).toContain('<message-time>')
    expect(adapted).not.toContain('<message-time>')
    expect(adapted).toContain('plain text')
  })
})
