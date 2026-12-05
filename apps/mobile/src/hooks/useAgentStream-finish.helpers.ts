import { getSharedSessionInbox } from '@baishou/ai'
import { useAgentStore, type AgentMessage, type AgentMessagePart } from '@baishou/store'
import type { AgentStreamTimelineItem } from '@baishou/shared'

export interface CompletedStreamSnapshot {
  streamedText: string
  streamedReasoning: string
  streamedTimeline: AgentStreamTimelineItem[]
}

export function hasCompletedStreamAssistantOutput(snapshot: CompletedStreamSnapshot): boolean {
  return (
    Boolean(snapshot.streamedText.trim()) ||
    Boolean(snapshot.streamedReasoning.trim()) ||
    snapshot.streamedTimeline.some((item) => item.kind === 'tool' && item.name !== 'emoji_send')
  )
}

export function buildOptimisticFallbackAssistantMessage(input: {
  sessionId: string
  finishPass: number
  snapshot: CompletedStreamSnapshot
}): AgentMessage {
  const { sessionId, finishPass, snapshot } = input
  const parts: AgentMessagePart[] = []
  const toolInvocations: Array<{
    state: 'result' | 'call'
    toolCallId: string
    toolName: string
    args: Record<string, unknown>
    result?: unknown
  }> = []

  if (snapshot.streamedTimeline.length > 0) {
    for (const item of snapshot.streamedTimeline) {
      if (item.kind === 'reasoning' && item.text) {
        parts.push({ type: 'text', data: { text: item.text, isReasoning: true } })
      } else if (item.kind === 'text' && item.text) {
        parts.push({ type: 'text', data: { text: item.text } })
      } else if (item.kind === 'tool' && item.name !== 'emoji_send') {
        const argsRecord = (
          item.arguments && typeof item.arguments === 'object' ? item.arguments : {}
        ) as Record<string, unknown>
        parts.push({
          type: 'tool',
          data: {
            callId: item.callId,
            name: item.name,
            arguments: argsRecord,
            status: item.status,
            result: item.result
          }
        })
        toolInvocations.push({
          state: item.status === 'running' ? 'call' : 'result',
          toolCallId: item.callId,
          toolName: item.name,
          args: argsRecord,
          result: item.result
        })
      }
    }
  } else {
    if (snapshot.streamedReasoning) {
      parts.push({ type: 'text', data: { text: snapshot.streamedReasoning, isReasoning: true } })
    }
    if (snapshot.streamedText) {
      parts.push({ type: 'text', data: { text: snapshot.streamedText } })
    }
  }

  return {
    id: `optimistic-assistant-${sessionId}-${finishPass}`,
    role: 'assistant',
    content: snapshot.streamedText,
    reasoning: snapshot.streamedReasoning || undefined,
    timestamp: new Date(),
    toolInvocations: toolInvocations.length > 0 ? toolInvocations : undefined,
    parts: parts.length > 0 ? parts : undefined
  }
}

function isNonEmptyAssistantMessage(message: AgentMessage | undefined): boolean {
  if (!message || message.role !== 'assistant') return false
  return Boolean(
    message.content?.trim() ||
    message.reasoning?.trim() ||
    (message.toolInvocations?.length ?? 0) > 0 ||
    (message.attachments?.length ?? 0) > 0
  )
}

/**
 * Ensures `useAgentStore` contains the completed assistant turn before `beginStreamBridgeHandoff()`
 * closes the live `stream-tail` bubble. Returns `true` if an optimistic fallback was injected.
 */
export function ensureAssistantTurnPresentInStore(input: {
  sessionId: string
  finishPass: number
  snapshot: CompletedStreamSnapshot
}): boolean {
  const { sessionId, finishPass, snapshot } = input
  if (!hasCompletedStreamAssistantOutput(snapshot)) {
    return false
  }

  const store = useAgentStore.getState()
  const messages = store.messages
  const pendingQueuedUserIds = new Set(
    getSharedSessionInbox()
      .listPending(sessionId)
      .map((item) => item.userMessageId)
      .filter((id): id is string => Boolean(id))
  )

  let splitIndex = messages.length
  while (
    splitIndex > 0 &&
    messages[splitIndex - 1]?.role === 'user' &&
    pendingQueuedUserIds.has(messages[splitIndex - 1]!.id)
  ) {
    splitIndex -= 1
  }

  const effectiveTail = splitIndex > 0 ? messages[splitIndex - 1] : undefined
  if (isNonEmptyAssistantMessage(effectiveTail)) {
    return false
  }

  const fallback = buildOptimisticFallbackAssistantMessage({
    sessionId,
    finishPass,
    snapshot
  })

  if (splitIndex === messages.length) {
    store.addMessage(fallback)
  } else {
    store.setMessages([...messages.slice(0, splitIndex), fallback, ...messages.slice(splitIndex)])
  }
  return true
}
