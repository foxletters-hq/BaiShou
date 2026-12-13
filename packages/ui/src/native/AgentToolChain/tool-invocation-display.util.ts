import i18n from 'i18next'
import type { ToolInvocationLike } from '../../shared/tool-result.util'

function extractMultimodalContentText(raw: unknown): string | null {
  if (!raw) return null
  let candidate: unknown = raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed.startsWith('{')) return null
    try {
      candidate = JSON.parse(trimmed)
    } catch {
      return null
    }
  }
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return null
  }
  const obj = candidate as Record<string, unknown>
  if (obj.type !== 'content' || !Array.isArray(obj.value)) {
    return null
  }
  const texts: string[] = []
  const filenames: string[] = []
  for (const part of obj.value) {
    if (!part || typeof part !== 'object') continue
    const item = part as Record<string, unknown>
    if (item.type === 'text' && typeof item.text === 'string' && item.text.trim()) {
      texts.push(item.text.trim())
    } else if (item.type === 'file' && typeof item.filename === 'string' && item.filename.trim()) {
      filenames.push(item.filename.trim())
    }
  }
  if (texts.length > 0) {
    return texts.join('\n')
  }
  if (filenames.length > 0) {
    return i18n.t('agent.tool.loaded_history_images', '[已加载历史图片: {{files}}]', {
      files: filenames.join(', ')
    })
  }
  return null
}

/**
 * 归一化移动端工具调用结果：
 * 针对 `session_recall` (`mode: 'image'`) 等返回 AI SDK `type: 'content'` 多模态块（含 base64 图片）的工具结果，
 * 提取可读文本摘要并剥离底层二进制块，杜绝移动端工具卡片退化为原始 JSON。
 */
export function normalizeNativeToolInvocation(invocation: ToolInvocationLike): ToolInvocationLike {
  const extracted = extractMultimodalContentText(invocation.result)
  if (extracted == null) {
    return invocation
  }
  return {
    ...invocation,
    result: extracted
  }
}
