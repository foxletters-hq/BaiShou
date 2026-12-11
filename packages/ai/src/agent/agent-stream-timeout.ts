import { AI_FIRST_OUTPUT_TIMEOUT_MS } from '@baishou/shared'
import { ChunkType } from './stream-chunk.types'

/** 等待模型首个输出（正文、推理或工具调用）的超时；收到后不再按墙钟中止 */
export const AGENT_STREAM_FIRST_OUTPUT_TIMEOUT_MS = AI_FIRST_OUTPUT_TIMEOUT_MS

export const AGENT_FIRST_OUTPUT_TIMEOUT_ERROR_NAME = 'TimeoutError'

const DEFAULT_MAX_TIMEOUT_SLICE_MS = 5_000
const SUSPENSION_SLACK_MS = 2_500
const RESUME_GRACE_MS = 15_000

export function createAgentFirstOutputTimeoutError(timeoutMs: number): Error {
  const error = new Error(
    `AI generation timeout: timed out after ${timeoutMs / 1000} seconds waiting for first output.`
  )
  error.name = AGENT_FIRST_OUTPUT_TIMEOUT_ERROR_NAME
  return error
}

export function isAgentFirstOutputTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = 'name' in error ? String(error.name) : ''
  const message = 'message' in error ? String(error.message) : ''
  return (
    name === AGENT_FIRST_OUTPUT_TIMEOUT_ERROR_NAME || message.includes('waiting for first output')
  )
}

export function isAgentStreamFirstOutputChunk(type: string | undefined): boolean {
  return (
    type === ChunkType.TEXT_DELTA ||
    type === ChunkType.REASONING_DELTA ||
    type === ChunkType.TOOL_CALL
  )
}

/** 超时中止会带上 abortSignal，但不能当成用户点停止 */
export function isAgentStreamUserAborted(input: {
  streamError: unknown
  abortSignalAborted: boolean
  doomTripped?: boolean
}): boolean {
  if (input.doomTripped) return false
  if (isAgentFirstOutputTimeoutError(input.streamError)) return false
  return input.abortSignalAborted
}

export async function runWithFirstOutputTimeout<T>(options: {
  timeoutMs: number
  abort: () => void
  run: (markFirstOutput: () => void) => Promise<T>
  /** Optional clock override for deterministic suspension unit tests. */
  now?: () => number
  /** Optional max timer slice override for deterministic suspension unit tests. */
  maxSliceMs?: number
}): Promise<T> {
  const {
    timeoutMs,
    abort,
    run,
    now = Date.now,
    maxSliceMs = DEFAULT_MAX_TIMEOUT_SLICE_MS
  } = options
  if (timeoutMs <= 0) return run(() => undefined)

  let firstOutputSeen = false
  let settled = false
  let timedOut = false
  let timeoutId: ReturnType<typeof setTimeout> | undefined

  const clearPendingTimer = () => {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId)
      timeoutId = undefined
    }
  }

  const markFirstOutput = () => {
    if (firstOutputSeen) return
    firstOutputSeen = true
    clearPendingTimer()
  }

  const waitingForFirstOutput = new Promise<never>((_, reject) => {
    if (timeoutMs <= maxSliceMs) {
      timeoutId = setTimeout(() => {
        if (firstOutputSeen || settled) return
        timedOut = true
        abort()
        reject(createAgentFirstOutputTimeoutError(timeoutMs))
      }, timeoutMs)
      return
    }

    let creditedMs = 0
    const scheduleSlice = () => {
      if (firstOutputSeen || settled) return
      const remainingMs = timeoutMs - creditedMs
      if (remainingMs <= 0) {
        timedOut = true
        abort()
        reject(createAgentFirstOutputTimeoutError(timeoutMs))
        return
      }
      const sliceMs = Math.min(maxSliceMs, remainingMs)
      const sliceStartedAt = now()
      timeoutId = setTimeout(() => {
        timeoutId = undefined
        if (firstOutputSeen || settled) return
        const wallElapsed = Math.max(0, now() - sliceStartedAt)
        if (wallElapsed > sliceMs + SUSPENSION_SLACK_MS) {
          // OS sleep / React Native background timer pause caused a wall-clock jump.
          // Do not false-abort buffered/resuming streams on wake; credit only one slice
          // and guarantee a minimum active grace window after resume.
          const resumeCap = Math.max(0, timeoutMs - Math.min(RESUME_GRACE_MS, timeoutMs))
          creditedMs = Math.min(creditedMs + sliceMs, resumeCap)
        } else {
          creditedMs += Math.max(sliceMs, wallElapsed)
        }
        scheduleSlice()
      }, sliceMs)
    }

    scheduleSlice()
  })

  try {
    const runPromise = run(markFirstOutput)
    // 超时先触发时 runPromise 可能稍后才 reject，先挂空 catch 避免晚到的未捕获拒绝
    void runPromise.catch(() => undefined)
    const result = await Promise.race([runPromise, waitingForFirstOutput])
    if (timedOut) throw createAgentFirstOutputTimeoutError(timeoutMs)
    return result
  } catch (error) {
    if (timedOut) throw createAgentFirstOutputTimeoutError(timeoutMs)
    throw error
  } finally {
    settled = true
    clearPendingTimer()
  }
}
