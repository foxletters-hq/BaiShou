import type { StreamTextResult } from 'ai'
import { createAgentStreamAbortError } from '@baishou/shared'
import type { CompressionStreamConsumeResult } from './compression-stream.utils'
import { isNoOutputGeneratedError } from './no-output-generated-error.util'
import { normalizeApiErrorObject } from '../providers/provider-api-error.util'

function throwIfAborted(abortSignal?: AbortSignal): void {
  if (abortSignal?.aborted) {
    throw createAgentStreamAbortError()
  }
}

/**
 * 静默消费后台预压缩模型流（不向前端广播 `emitCompressionLifecycle` 增量事件，不创建 UI 批处理定时器）。
 */
export async function consumeSilentCompressionStream(
  streamResult: StreamTextResult<any, any, any>,
  abortSignal?: AbortSignal,
  options?: { onFirstOutput?: () => void }
): Promise<CompressionStreamConsumeResult> {
  let summaryText = ''
  let reasoningText = ''
  const startTime = Date.now()
  let hasReasoning = false
  let firstTextDeltaTime: number | null = null

  const fullStream = streamResult.fullStream
  if (fullStream) {
    const reader = fullStream.getReader()
    try {
      while (true) {
        throwIfAborted(abortSignal)
        const { done, value } = await reader.read()
        if (done) break

        const part = value as {
          type: string
          textDelta?: string
          text?: string
          error?: unknown
        }
        if (part.type === 'reasoning-delta') {
          const chunk = part.textDelta ?? part.text ?? ''
          if (!chunk) continue
          hasReasoning = true
          reasoningText += chunk
          options?.onFirstOutput?.()
        } else if (part.type === 'text-delta') {
          const chunk = part.textDelta ?? part.text ?? ''
          if (!chunk) continue
          if (firstTextDeltaTime === null) {
            firstTextDeltaTime = Date.now()
          }
          summaryText += chunk
          options?.onFirstOutput?.()
        } else if (part.type === 'error') {
          const err = part.error ?? part
          if (!isNoOutputGeneratedError(err)) {
            throw normalizeApiErrorObject(err)
          }
        } else if (part.type === 'abort') {
          throw createAgentStreamAbortError()
        }
      }
    } finally {
      reader.releaseLock()
    }
  } else {
    for await (const chunk of streamResult.textStream) {
      throwIfAborted(abortSignal)
      if (!chunk) continue
      if (firstTextDeltaTime === null) {
        firstTextDeltaTime = Date.now()
      }
      summaryText += chunk
      options?.onFirstOutput?.()
    }
  }

  throwIfAborted(abortSignal)

  const endTime = Date.now()
  const thoughtDurationMs = hasReasoning ? (firstTextDeltaTime ?? endTime) - startTime : 0
  const summaryDurationMs = hasReasoning
    ? firstTextDeltaTime !== null
      ? endTime - firstTextDeltaTime
      : 0
    : endTime - startTime

  let usage: unknown
  try {
    usage = await streamResult.usage
  } catch {
    usage = undefined
  }
  const completionTokens =
    (usage as { completionTokens?: number; outputTokens?: number } | undefined)?.completionTokens ??
    (usage as { outputTokens?: number } | undefined)?.outputTokens ??
    0

  return {
    summaryText,
    reasoningText,
    completionTokens,
    thoughtDurationMs,
    summaryDurationMs
  }
}
