import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  getToolDisplayName,
  getToolRowSubtitle,
  resolveToolResultPresentation
} from '../../../shared/tool-result.util'
import { normalizeNativeToolInvocation } from '../tool-invocation-display.util'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(here, '..', 'AgentToolThinkItem.tsx'), 'utf8')
const iconSrc = readFileSync(
  join(here, '..', '..', 'AgentThinkSection', 'ThinkStatusIcon.tsx'),
  'utf8'
)
const resultSrc = readFileSync(join(here, '..', 'ToolResultContent.tsx'), 'utf8')

describe('native AgentToolThinkItem companion ask and v2.0 tool card parity', () => {
  it('should keep answered companion_ask inside the collapsible tool row', () => {
    expect(src).not.toContain('shouldRenderCompanionAskResultInList')
    expect(src).not.toContain('!askPresentation')
    expect(src).toContain('isCompanionAskAwaitingAnswer')
    expect(src).toContain('hasResult')
    expect(src).toContain('isLoading &&')
    expect(src).toContain('ToolResultContent')
  })

  it('should hide tool duration when persisted durationMs is 0', () => {
    expect(src).toContain('model.durationMs != null && model.durationMs > 0')
  })

  it('should mount CollapsibleHeight eagerly and animate tool calls when expanded', () => {
    expect(src).toContain('COLLAPSE_DURATION_MS = 250')
    expect(src).toContain('keepMounted')
    expect(src).toContain('<CollapsibleHeight expanded={expanded} animation="ease"')
    expect(src).not.toContain('contentMounted')
  })

  it('wires toolName into ToolStatusIcon and maps session_recall and message_search to Search icon', () => {
    expect(src).toContain('toolName={model.toolName}')
    expect(iconSrc).toContain('session_recall: Search')
    expect(iconSrc).toContain('message_search: Search')
  })

  it('uses an unclipped Reanimated Loader2 spinner in ThinkStatusIcon and ToolStatusIcon so 正在提问... never clips on Android', () => {
    expect(iconSrc).toContain('Loader2')
    expect(iconSrc).toContain('withRepeat')
    expect(iconSrc).toContain("overflow: 'visible'")
    expect(iconSrc).toContain('flexShrink: 0')
    expect(iconSrc).not.toContain('ActivityIndicator')
  })

  it('uses semantic error theme tokens in ToolResultContent without hardcoded rgba', () => {
    expect(resultSrc).toContain('colors.errorContainer')
    expect(resultSrc).toContain('colors.error')
    expect(resultSrc).not.toMatch(/rgba?\(/)
  })

  it('renders localized titles, subtitles, and clean text bodies for session_recall (messages & multimodal image) and message_search without raw JSON fallback', () => {
    const dict: Record<string, string> = {
      'agent.tools.session_recall': '会话回溯',
      'agent.tools.message_search': '消息搜索'
    }
    const t = (key: string, fallback?: string) => dict[key] ?? fallback ?? key

    const recallMessagesInvocation = {
      toolName: 'session_recall',
      state: 'result',
      args: { mode: 'messages', keyword: '看海约定' },
      result: '会话「周末海边」回溯到 1 条未压缩原始消息：\n明年春天一起去看海吧'
    }
    expect(getToolDisplayName(recallMessagesInvocation, t)).toBe('会话回溯')
    expect(
      getToolRowSubtitle(recallMessagesInvocation, 'success', (k, opts) => opts?.defaultValue ?? k)
    ).toBe('看海约定')
    const recallMessagesPres = resolveToolResultPresentation(
      normalizeNativeToolInvocation(recallMessagesInvocation)
    )
    expect(recallMessagesPres.mode).toBe('plain')
    if (recallMessagesPres.mode === 'plain') {
      expect(recallMessagesPres.text).toContain('明年春天一起去看海吧')
    }

    const recallImageInvocation = {
      toolName: 'session_recall',
      state: 'result',
      args: { mode: 'image', image_file_name: 'sunset_beach.jpg', message_id: 'msg_18' },
      result: {
        type: 'content',
        value: [
          {
            type: 'text',
            text: '[已重新查看历史图片: sunset_beach.jpg（sessionId="s1", messageId="msg_18", 发送于 2026-11-10）]'
          },
          {
            type: 'file',
            data: { type: 'data', data: 'iVBORw0KGgoAAAANSUhEUgAAAAUA' },
            mediaType: 'image/jpeg',
            filename: 'sunset_beach.jpg'
          }
        ]
      }
    }
    expect(getToolDisplayName(recallImageInvocation, t)).toBe('会话回溯')
    expect(
      getToolRowSubtitle(recallImageInvocation, 'success', (k, opts) => opts?.defaultValue ?? k)
    ).toBe('sunset_beach.jpg')
    const recallImagePres = resolveToolResultPresentation(
      normalizeNativeToolInvocation(recallImageInvocation)
    )
    expect(recallImagePres.mode).toBe('plain')
    if (recallImagePres.mode === 'plain') {
      expect(recallImagePres.text).toContain('已重新查看历史图片: sunset_beach.jpg')
      expect(recallImagePres.text).not.toContain('iVBORw0KGgoAAAANSUhEUgAAAAUA')
    }

    const messageSearchInvocation = {
      toolName: 'message_search',
      state: 'result',
      args: { query: '咖啡豆' },
      result: '找到 2 条相关历史消息：\n1. 埃塞俄比亚手冲'
    }
    expect(getToolDisplayName(messageSearchInvocation, t)).toBe('消息搜索')
    expect(
      getToolRowSubtitle(messageSearchInvocation, 'success', (k, opts) => opts?.defaultValue ?? k)
    ).toBe('咖啡豆')
    const searchPres = resolveToolResultPresentation(
      normalizeNativeToolInvocation(messageSearchInvocation)
    )
    expect(searchPres.mode).toBe('plain')

    expect(src).toContain('resolveSessionRecallFallbackSubtitle')
    expect(src).toContain('record.image_file_name')
    expect(src).toContain('agent.chat.session_recall_calling')
    expect(src).toContain('agent.chat.session_recall_viewing_image')
    expect(src).toContain('agent.chat.session_recall_reading_messages')
  })
})
