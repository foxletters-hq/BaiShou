import type { ModelMessage, ToolResultPart, AssistantContent, UserContent } from 'ai'

function normalizeUserContentToParts(content: UserContent): Array<Record<string, unknown>> {
  if (typeof content === 'string') {
    return content ? [{ type: 'text', text: content }] : []
  }
  if (Array.isArray(content)) {
    return [...(content as unknown as Array<Record<string, unknown>>)]
  }
  return []
}

function mergeAdjacentUserMessages(prev: ModelMessage, next: ModelMessage): ModelMessage {
  const prevContent = prev.content as UserContent
  const nextContent = next.content as UserContent
  const prevProviderOptions = (prev as { providerOptions?: Record<string, unknown> })
    .providerOptions
  const nextProviderOptions = (next as { providerOptions?: Record<string, unknown> })
    .providerOptions
  const mergedProviderOptions =
    prevProviderOptions || nextProviderOptions
      ? { ...(prevProviderOptions ?? {}), ...(nextProviderOptions ?? {}) }
      : undefined

  if (typeof prevContent === 'string' && typeof nextContent === 'string') {
    const joined =
      prevContent && nextContent
        ? `${prevContent}\n\n${nextContent}`
        : prevContent || nextContent || ''
    return {
      ...prev,
      content: joined,
      ...(mergedProviderOptions ? { providerOptions: mergedProviderOptions } : {})
    } as ModelMessage
  }

  const prevParts = normalizeUserContentToParts(prevContent)
  const nextParts = normalizeUserContentToParts(nextContent)
  return {
    ...prev,
    content: [...prevParts, ...nextParts] as unknown as UserContent,
    ...(mergedProviderOptions ? { providerOptions: mergedProviderOptions } : {})
  } as ModelMessage
}

function normalizeAssistantContentToParts(
  content: AssistantContent
): Array<Record<string, unknown>> {
  if (typeof content === 'string') {
    return content ? [{ type: 'text', text: content }] : []
  }
  if (Array.isArray(content)) {
    return [...(content as unknown as Array<Record<string, unknown>>)]
  }
  return []
}

function isEmptyAssistantModelMessage(msg: ModelMessage): boolean {
  const content = msg.content
  if (typeof content === 'string') {
    return content.length === 0
  }
  if (!Array.isArray(content) || content.length === 0) {
    return true
  }
  return content.every((part) => {
    if (!part || typeof part !== 'object') return true
    const typed = part as { type?: string; text?: string; toolCallId?: string }
    if (typed.type === 'tool-call') return !typed.toolCallId
    if (typed.type === 'text' || typed.type === 'reasoning') return !typed.text
    return false
  })
}

function mergeAdjacentAssistantMessages(prev: ModelMessage, next: ModelMessage): ModelMessage {
  const prevParts = normalizeAssistantContentToParts(prev.content as AssistantContent)
  const nextParts = normalizeAssistantContentToParts(next.content as AssistantContent)
  const prevProviderOptions = (prev as { providerOptions?: Record<string, unknown> })
    .providerOptions
  const nextProviderOptions = (next as { providerOptions?: Record<string, unknown> })
    .providerOptions
  const mergedProviderOptions =
    prevProviderOptions || nextProviderOptions
      ? { ...(prevProviderOptions ?? {}), ...(nextProviderOptions ?? {}) }
      : undefined

  return {
    ...prev,
    content: [...prevParts, ...nextParts] as unknown as AssistantContent,
    ...(mergedProviderOptions ? { providerOptions: mergedProviderOptions } : {})
  } as ModelMessage
}

function normalizeOpenAiUserContentParts(content: unknown): Array<Record<string, unknown>> {
  if (typeof content === 'string') {
    return content ? [{ type: 'text', text: content }] : []
  }
  if (Array.isArray(content)) {
    return [...(content as Array<Record<string, unknown>>)]
  }
  return []
}

function isEmptyOpenAiAssistantMessage(msg: Record<string, unknown>): boolean {
  const toolCalls = msg.tool_calls
  if (Array.isArray(toolCalls) && toolCalls.length > 0) return false
  const reasoning = typeof msg.reasoning_content === 'string' ? msg.reasoning_content : ''
  if (reasoning.length > 0) return false
  const content = msg.content
  if (typeof content === 'string') return content.length === 0
  if (Array.isArray(content)) return content.length === 0
  return content == null
}

/**
 * 规范化并自愈 ModelMessage 序列，确保工具调用与结果成对闭合且角色交替合法。
 *
 * 协议约束（OpenAI / DeepSeek / Anthropic 等主流 LLM API 强制规范）：
 * 1. 任何 role: 'tool' 消息的前一条消息必须是 role: 'assistant'，且该 assistant 必须包含匹配的 tool-call。
 * 2. 任何包含 tool-call 的 assistant 消息，后续必须紧跟所有对应 toolCallId 的 tool 结果回复。
 * 3. 消息序列首条绝对不能是 role: 'tool'，且同一 toolCallId 不可重复声明或重复回填。
 * 4. 中断轮次遗留的连续 role: 'user' 或连续无工具 role: 'assistant' 消息必须合并，避免触发 400。
 */
export function sanitizeModelMessages(messages: ModelMessage[]): ModelMessage[] {
  if (!messages || messages.length === 0) {
    return []
  }

  const result: ModelMessage[] = []
  // 记录最近一条 assistant 消息中已声明、但尚未收到 tool-result 回复的 toolCallId -> toolName
  const pendingToolCalls = new Map<string, string>()
  const seenToolCallIds = new Set<string>()
  const completedToolCallIds = new Set<string>()

  const flushPendingToolCalls = () => {
    if (pendingToolCalls.size === 0) return
    const synthesizedResults: ToolResultPart[] = []
    for (const [callId, toolName] of pendingToolCalls.entries()) {
      synthesizedResults.push({
        type: 'tool-result',
        toolCallId: callId,
        toolName: toolName || 'unknown',
        output: { type: 'text', value: '[工具调用已被取消或中断]' }
      })
      completedToolCallIds.add(callId)
    }
    result.push({
      role: 'tool',
      content: synthesizedResults
    } as ModelMessage)
    pendingToolCalls.clear()
  }

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]!

    if (msg.role === 'tool') {
      const content = msg.content
      if (!Array.isArray(content) || content.length === 0) {
        continue
      }

      // 提取本条 tool 消息中尚未消费过的有效 tool-result parts，剔除重复回填的孤立结果
      const toolParts: ToolResultPart[] = []
      for (const part of content) {
        if (part && typeof part === 'object' && 'type' in part && part.type === 'tool-result') {
          const tp = part as ToolResultPart
          if (!tp.toolCallId || completedToolCallIds.has(tp.toolCallId)) {
            continue
          }
          completedToolCallIds.add(tp.toolCallId)
          toolParts.push(tp)
        }
      }

      if (toolParts.length === 0) {
        continue
      }

      // 检查是否有前序 assistant 未声明该 toolCallId
      const missingCallParts: ToolResultPart[] = []
      for (const tp of toolParts) {
        if (!pendingToolCalls.has(tp.toolCallId)) {
          missingCallParts.push(tp)
          seenToolCallIds.add(tp.toolCallId)
        } else {
          pendingToolCalls.delete(tp.toolCallId)
        }
      }

      // 如果有未在前序 assistant 中声明的孤立 tool 结果，自愈补齐其 tool-call 声明
      if (missingCallParts.length > 0) {
        const lastMsg = result.length > 0 ? result[result.length - 1] : null
        if (lastMsg && lastMsg.role === 'assistant') {
          const existingContent = Array.isArray(lastMsg.content)
            ? [...lastMsg.content]
            : typeof lastMsg.content === 'string' && lastMsg.content
              ? [{ type: 'text' as const, text: lastMsg.content }]
              : []
          for (const missing of missingCallParts) {
            existingContent.push({
              type: 'tool-call',
              toolCallId: missing.toolCallId,
              toolName: missing.toolName || 'unknown',
              input: {}
            })
          }
          lastMsg.content = existingContent as AssistantContent
        } else {
          const syntheticContent = missingCallParts.map((missing) => ({
            type: 'tool-call' as const,
            toolCallId: missing.toolCallId,
            toolName: missing.toolName || 'unknown',
            input: {}
          }))
          result.push({
            role: 'assistant',
            content: syntheticContent
          } as ModelMessage)
        }
      }

      const prevTail = result.length > 0 ? result[result.length - 1] : null
      if (prevTail && prevTail.role === 'tool' && Array.isArray(prevTail.content)) {
        prevTail.content = [...prevTail.content, ...toolParts] as typeof prevTail.content
      } else {
        result.push({
          role: 'tool',
          content: toolParts
        } as ModelMessage)
      }
      continue
    }

    // 遇到非 tool 消息，先闭合前一个 assistant 尚未完成的 tool-call
    flushPendingToolCalls()

    if (msg.role === 'assistant') {
      if (isEmptyAssistantModelMessage(msg)) {
        continue
      }

      let nextAssistantMsg = msg
      if (Array.isArray(msg.content)) {
        let filteredToolDuplicate = false
        const dedupedParts = msg.content.filter((part) => {
          if (!part || typeof part !== 'object' || !('type' in part) || part.type !== 'tool-call') {
            return true
          }
          const call = part as { toolCallId?: string; toolName?: string }
          if (!call.toolCallId || seenToolCallIds.has(call.toolCallId)) {
            filteredToolDuplicate = true
            return false
          }
          seenToolCallIds.add(call.toolCallId)
          pendingToolCalls.set(call.toolCallId, call.toolName || 'unknown')
          return true
        })
        if (filteredToolDuplicate) {
          nextAssistantMsg = {
            ...msg,
            content: dedupedParts as AssistantContent
          }
          if (isEmptyAssistantModelMessage(nextAssistantMsg)) {
            continue
          }
        }
      }

      const prevMsg = result.length > 0 ? result[result.length - 1] : null
      if (prevMsg && prevMsg.role === 'assistant') {
        result[result.length - 1] = mergeAdjacentAssistantMessages(prevMsg, nextAssistantMsg)
      } else {
        result.push(nextAssistantMsg)
      }
    } else if (msg.role === 'user') {
      const prevMsg = result.length > 0 ? result[result.length - 1] : null
      if (prevMsg && prevMsg.role === 'user') {
        result[result.length - 1] = mergeAdjacentUserMessages(prevMsg, msg)
      } else {
        result.push(msg)
      }
    } else {
      result.push(msg)
    }
  }

  // 序列末尾若仍有未响应的 tool-call，自动闭合
  flushPendingToolCalls()

  return result
}

/**
 * 传输层底层检查：对发往 OpenAI / DeepSeek /chat/completions 的底层 JSON 消息进行合法性自愈
 */
export function sanitizeOpenAiChatMessages(messages: any[]): { messages: any[]; mutated: boolean } {
  if (!Array.isArray(messages) || messages.length === 0) {
    return { messages: messages || [], mutated: false }
  }

  const result: any[] = []
  let mutated = false
  // 记录上一条 assistant 声明的 tool_calls: id -> name
  const pendingToolCalls = new Map<string, string>()
  const seenToolCallIds = new Set<string>()
  const completedToolCallIds = new Set<string>()

  const flushPending = () => {
    if (pendingToolCalls.size === 0) return
    for (const [callId] of pendingToolCalls.entries()) {
      result.push({
        role: 'tool',
        tool_call_id: callId,
        content: '[工具执行被中断或取消]'
      })
      completedToolCallIds.add(callId)
      mutated = true
    }
    pendingToolCalls.clear()
  }

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]
    if (!msg || typeof msg !== 'object') continue

    if (msg.role === 'tool') {
      const callId = msg.tool_call_id
      if (!callId || completedToolCallIds.has(callId)) {
        // 无有效 tool_call_id 或已消费过的重复 tool 结果，直接丢弃避免合成重复 tool_calls
        mutated = true
        continue
      }
      completedToolCallIds.add(callId)

      if (!pendingToolCalls.has(callId)) {
        // 孤儿 tool 消息，自愈补齐其前序 tool-call 声明
        const lastMsg = result.length > 0 ? result[result.length - 1] : null
        const toolName = (msg as any).name || 'unknown'
        const syntheticToolCall = {
          id: callId,
          type: 'function',
          function: { name: toolName, arguments: '{}' }
        }
        seenToolCallIds.add(callId)

        if (lastMsg && lastMsg.role === 'assistant') {
          const clonedLast = {
            ...lastMsg,
            tool_calls: Array.isArray(lastMsg.tool_calls)
              ? [...lastMsg.tool_calls, syntheticToolCall]
              : [syntheticToolCall]
          }
          result[result.length - 1] = clonedLast
          mutated = true
        } else {
          result.push({
            role: 'assistant',
            content: '',
            tool_calls: [syntheticToolCall]
          })
          mutated = true
        }
      } else {
        pendingToolCalls.delete(callId)
      }

      result.push(msg)
      continue
    }

    flushPending()

    if (msg.role === 'assistant') {
      let nextAssistant = msg
      if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        let filteredDuplicate = false
        const dedupedCalls = msg.tool_calls.filter((tc: any) => {
          if (!tc || !tc.id || seenToolCallIds.has(tc.id)) {
            filteredDuplicate = true
            return false
          }
          seenToolCallIds.add(tc.id)
          pendingToolCalls.set(tc.id, tc.function?.name || 'unknown')
          return true
        })
        if (filteredDuplicate) {
          mutated = true
          nextAssistant = {
            ...msg,
            ...(dedupedCalls.length > 0 ? { tool_calls: dedupedCalls } : { tool_calls: undefined })
          }
        }
      }

      if (isEmptyOpenAiAssistantMessage(nextAssistant)) {
        mutated = true
        continue
      }

      const prevMsg = result.length > 0 ? result[result.length - 1] : null
      if (prevMsg && prevMsg.role === 'assistant') {
        const prevText = typeof prevMsg.content === 'string' ? prevMsg.content : ''
        const nextText = typeof nextAssistant.content === 'string' ? nextAssistant.content : ''
        const mergedText =
          prevText && nextText ? `${prevText}\n\n${nextText}` : prevText || nextText
        const prevReasoning =
          typeof prevMsg.reasoning_content === 'string' ? prevMsg.reasoning_content : ''
        const nextReasoning =
          typeof nextAssistant.reasoning_content === 'string' ? nextAssistant.reasoning_content : ''
        const mergedReasoning =
          prevReasoning && nextReasoning
            ? `${prevReasoning}\n${nextReasoning}`
            : prevReasoning || nextReasoning

        result[result.length - 1] = {
          ...prevMsg,
          content:
            Array.isArray(nextAssistant.tool_calls) && nextAssistant.tool_calls.length > 0
              ? mergedText || null
              : mergedText,
          ...(mergedReasoning ||
          prevMsg.reasoning_content !== undefined ||
          nextAssistant.reasoning_content !== undefined
            ? { reasoning_content: mergedReasoning }
            : {}),
          ...(Array.isArray(nextAssistant.tool_calls) && nextAssistant.tool_calls.length > 0
            ? { tool_calls: nextAssistant.tool_calls }
            : {})
        }
        mutated = true
      } else {
        result.push(nextAssistant)
      }
    } else if (msg.role === 'user') {
      const prevMsg = result.length > 0 ? result[result.length - 1] : null
      if (prevMsg && prevMsg.role === 'user') {
        if (typeof prevMsg.content === 'string' && typeof msg.content === 'string') {
          result[result.length - 1] = {
            ...prevMsg,
            content:
              prevMsg.content && msg.content
                ? `${prevMsg.content}\n\n${msg.content}`
                : prevMsg.content || msg.content || ''
          }
        } else {
          result[result.length - 1] = {
            ...prevMsg,
            content: [
              ...normalizeOpenAiUserContentParts(prevMsg.content),
              ...normalizeOpenAiUserContentParts(msg.content)
            ]
          }
        }
        mutated = true
      } else {
        result.push(msg)
      }
    } else {
      result.push(msg)
    }
  }

  flushPending()

  if (result.length !== messages.length) {
    mutated = true
  }

  return { messages: result, mutated }
}
