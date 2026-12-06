import { useAgentStore } from '@baishou/store'
import { patchSessionMessageTextInPlace } from '../utils/mobile-session-cache'

/**
 * 在编辑助手消息或排队用户消息落库后，同步更新 Zustand store（含 `content` 与 `parts`）及会话缓存。
 * @returns `true` 表示需要调用方回源重查 DB（例如复杂多段 `text`/`isReasoning` parts 或缓存未命中）
 */
export function syncEditedMessageTextInUiAndCache(params: {
  sessionId: string | null | undefined
  messageId: string
  newContent: string
  onPatchCachedMessage?: (sessionId: string, messageId: string, newContent: string) => boolean
  onInvalidateSessionMessages?: (sessionId: string) => void
}): boolean {
  const { sessionId, messageId, newContent, onPatchCachedMessage, onInvalidateSessionMessages } =
    params
  const storeState = useAgentStore.getState()
  const existing = storeState.messages.find((m) => m.id === messageId)
  const storePatch = existing ? patchSessionMessageTextInPlace(existing, newContent) : null

  if (storePatch?.kind === 'patched') {
    storeState.updateMessage(messageId, {
      content: storePatch.message.content,
      ...(storePatch.message.parts ? { parts: storePatch.message.parts } : {})
    })
    if (!sessionId) return false
    const patchedCache = onPatchCachedMessage?.(sessionId, messageId, newContent)
    return patchedCache === false
  }

  if (sessionId) {
    onInvalidateSessionMessages?.(sessionId)
  }
  return true
}
