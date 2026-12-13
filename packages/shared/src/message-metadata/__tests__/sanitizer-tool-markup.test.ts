import { describe, expect, it } from 'vitest'
import { sanitizeAssistantGeneratedText, splitThinkingFromAssistantText } from '../sanitizer'

describe('sanitizeAssistantGeneratedText leaked tool markup', () => {
  it('should drop a closed function_calls block from assistant text', () => {
    expect(
      sanitizeAssistantGeneratedText(
        '先回答两个问题。\n<function_calls>\n<invoke name="companion_ask">{"question":"用途？"}</invoke>\n</function_calls>'
      )
    ).toBe('先回答两个问题。')
  })

  it('should hide an unclosed function_calls tail so the stream does not look stuck on XML', () => {
    expect(
      sanitizeAssistantGeneratedText(
        '先挑豆子：回答下面两个问题就好。\n<function_calls>\n<invoke name="companion_ask">'
      )
    ).toBe('先挑豆子：回答下面两个问题就好。')
  })

  it('should strip closed fullwidth and halfwidth DeepSeek DSML function_calls and invoke blocks', () => {
    const fullwidth =
      '早安呀！\n<｜DSML｜function_calls>\n<｜DSML｜invoke name="emoji_send">\n<｜DSML｜parameter name="emoji_id" string="true">cat</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜function_calls>\n今天一起加油。'
    expect(sanitizeAssistantGeneratedText(fullwidth)).toBe('早安呀！\n\n今天一起加油。')

    const halfwidth =
      '查完啦。<|DSML|function_calls><|DSML|invoke name="web_search"></|DSML|invoke></|DSML|function_calls>'
    expect(sanitizeAssistantGeneratedText(halfwidth)).toBe('查完啦。')

    const standaloneInvoke =
      '好呀！\n<｜DSML｜invoke name="emoji_send"><｜DSML｜parameter name="emoji_id">wave</｜DSML｜parameter></｜DSML｜invoke>'
    expect(sanitizeAssistantGeneratedText(standaloneInvoke)).toBe('好呀！')
  })

  it('should strip unclosed fullwidth and halfwidth DSML tails during streaming degradation', () => {
    expect(
      sanitizeAssistantGeneratedText(
        '正在帮你整理要点。\n<｜DSML｜function_calls>\n<｜DSML｜invoke name="emoji_send">'
      )
    ).toBe('正在帮你整理要点。')

    expect(
      sanitizeAssistantGeneratedText('收到了！\n<|DSML|invoke name="emoji_send">{"emoji_id":"cat"}')
    ).toBe('收到了！')
  })

  it('should strip closed and unclosed <tool_call> blocks', () => {
    expect(
      sanitizeAssistantGeneratedText(
        '没问题！\n<tool_call>\n{"name":"emoji_send","arguments":{"emoji_id":"happy"}}\n</tool_call>\n晚上见。'
      )
    ).toBe('没问题！\n\n晚上见。')

    expect(
      sanitizeAssistantGeneratedText(
        '没问题！\n<tool_call>\n{"name":"emoji_send","arguments":{"emoji_id":'
      )
    ).toBe('没问题！')

    expect(sanitizeAssistantGeneratedText('没问题！\n<tool_call>')).toBe('没问题！')
  })

  it('should strip leaked tool call blocks even when their arguments contain inline backticks', () => {
    const text =
      '记好了。\n<｜DSML｜function_calls>\n<｜DSML｜invoke name="diary_write">\n<｜DSML｜parameter name="content">今天重构了 `const count = 1` 逻辑</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜function_calls>\n还有别的事吗？'
    expect(sanitizeAssistantGeneratedText(text)).toBe('记好了。\n\n还有别的事吗？')
  })

  it('should preserve tool call tags inside Markdown fenced code blocks and inline code', () => {
    const markdown = [
      '下面演示两种协议格式（含 `$&` 与 `$1` 字符）：',
      '',
      '```xml',
      '<｜DSML｜function_calls>',
      '<｜DSML｜invoke name="demo">',
      '<｜DSML｜parameter name="expr">$1 + $&</｜DSML｜parameter>',
      '</｜DSML｜invoke>',
      '</｜DSML｜function_calls>',
      '```',
      '',
      '~~~json',
      '<tool_call>{"name":"demo","arguments":{}}</tool_call>',
      '~~~',
      '',
      '行内说明：`<tool_call>`、`<｜DSML｜function_calls>` 和 `<function_calls>` 都原样保留。'
    ].join('\n')

    expect(sanitizeAssistantGeneratedText(markdown)).toBe(markdown)

    // 流式尚未闭合的 Markdown 围栏代码块同样受保护
    const streamingCodeBlock = '示例：\n```xml\n<tool_call>\n{"name":"demo"'
    expect(sanitizeAssistantGeneratedText(streamingCodeBlock)).toBe(streamingCodeBlock)
  })

  it('should keep earlier Markdown code blocks while stripping genuine leaked tags after them', () => {
    const mixed = [
      '协议示例：',
      '```xml',
      '<tool_call>{"name":"example"}</tool_call>',
      '```',
      '上面是示例。',
      '<｜DSML｜function_calls>',
      '<｜DSML｜invoke name="emoji_send">'
    ].join('\n')

    expect(sanitizeAssistantGeneratedText(mixed)).toBe(
      [
        '协议示例：',
        '```xml',
        '<tool_call>{"name":"example"}</tool_call>',
        '```',
        '上面是示例。'
      ].join('\n')
    )
  })

  it('should extract thinking cleanly while stripping leaked DSML and <tool_call> from cleanText', () => {
    const raw =
      '<think>我要发个贴纸</think>哈哈太开心了！\n<tool_call>{"name":"emoji_send","arguments":{"emoji_id":"cat"}}</tool_call>'
    expect(splitThinkingFromAssistantText(raw)).toEqual({
      reasoningText: '我要发个贴纸',
      cleanText: '哈哈太开心了！'
    })
  })
})
