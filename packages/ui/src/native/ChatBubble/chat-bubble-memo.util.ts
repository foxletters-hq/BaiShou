import type { ChatBubbleProps } from './chat-bubble.types'

function sameOptionalTime(a?: Date, b?: Date): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.getTime() === b.getTime()
}

function sameShallowRefArray(a?: readonly unknown[], b?: readonly unknown[]): boolean {
  if (a === b) return true
  const lenA = a?.length ?? 0
  const lenB = b?.length ?? 0
  if (lenA !== lenB) return false
  if (lenA === 0) return true
  for (let i = 0; i < lenA; i++) {
    if (a![i] !== b![i]) return false
  }
  return true
}

/**
 * 移动端对话气泡浅比较器：隔离流式更新对历史消息气泡的无效重渲染。
 */
export function areChatBubblePropsEqual(prev: ChatBubbleProps, next: ChatBubbleProps): boolean {
  if (prev.liveStream !== next.liveStream) return false
  if (prev.deferAssistantChrome !== next.deferAssistantChrome) return false
  if (prev.isTtsPlaying !== next.isTtsPlaying) return false
  if (prev.retryDisabled !== next.retryDisabled) return false
  if (prev.error !== next.error) return false
  if (prev.invertMetaOverBackground !== next.invertMetaOverBackground) return false
  if (prev.hasChatBackground !== next.hasChatBackground) return false
  if (prev.showReasoning !== next.showReasoning) return false
  if (prev.userProfile !== next.userProfile) return false
  if (prev.aiProfile !== next.aiProfile) return false

  if (prev.message === next.message) return true

  return (
    prev.message.id === next.message.id &&
    prev.message.role === next.message.role &&
    prev.message.content === next.message.content &&
    prev.message.reasoning === next.message.reasoning &&
    sameOptionalTime(prev.message.timestamp, next.message.timestamp) &&
    prev.message.inputTokens === next.message.inputTokens &&
    prev.message.outputTokens === next.message.outputTokens &&
    prev.message.cacheReadInputTokens === next.message.cacheReadInputTokens &&
    prev.message.cacheWriteInputTokens === next.message.cacheWriteInputTokens &&
    prev.message.costMicros === next.message.costMicros &&
    sameShallowRefArray(prev.message.parts, next.message.parts) &&
    sameShallowRefArray(prev.message.toolInvocations, next.message.toolInvocations) &&
    sameShallowRefArray(prev.message.attachments, next.message.attachments) &&
    sameShallowRefArray(prev.message.skillRefs, next.message.skillRefs) &&
    sameShallowRefArray(prev.message.fileRefs, next.message.fileRefs)
  )
}
