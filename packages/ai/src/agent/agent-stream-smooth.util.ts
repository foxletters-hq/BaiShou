/**
 * Background-safe stream transform for AgentSessionService.
 *
 * Why we do not mount Vercel AI SDK's `smoothStream` directly on mobile:
 * `smoothStream` awaits `setTimeout(10ms)` between every segmented word in
 * `text-delta` and `reasoning-delta`. On React Native (`onHostPause`),
 * Android `JavaTimerManager` and iOS `RCTTiming` freeze JS `setTimeout` timers
 * as soon as the app enters background — even while an Android ForegroundService
 * is active. That stalls `fullStream` consumption on the first background token,
 * blocking tool execution, SQLite checkpoints, and causing TCP backpressure.
 */

export interface AgentStreamTransformOptions {
  chunking?: Intl.Segmenter
  delayInMs?: number | null
  /** Explicitly bypass timer-based chunk smoothing (e.g. mobile host). */
  disableTimerSmoothing?: boolean
  /**
   * Dynamic predicate evaluated before buffering/delaying each chunk.
   * Return `false` when host is in background or should stream with zero timer delay.
   */
  shouldDelayChunk?: () => boolean
  /**
   * Fired immediately when a raw model output part arrives, BEFORE any
   * word-boundary buffering or smoothing delay.
   */
  onFirstOutput?: () => void
  /** Internal test hook to replace timer delay without touching global timers. */
  _delay?: (delayInMs: number) => Promise<void>
}

export function isReactNativeStreamRuntime(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof (navigator as { product?: unknown }).product === 'string' &&
    (navigator as { product?: string }).product === 'ReactNative'
  )
}

/**
 * Checks whether a raw AI SDK `fullStream` part represents genuine output
 * received from the model stream (excluding local lifecycle events like `start-step`).
 */
export function isRawStreamFirstOutputPart(part: unknown): boolean {
  if (!part || typeof part !== 'object') return false
  const record = part as Record<string, unknown>
  const type = record.type
  if (type === 'text-delta' || type === 'reasoning-delta') {
    const text =
      typeof record.text === 'string'
        ? record.text
        : typeof record.textDelta === 'string'
          ? record.textDelta
          : ''
    return text.length > 0
  }
  if (type === 'tool-input-delta') {
    const delta =
      typeof record.delta === 'string'
        ? record.delta
        : typeof record.inputTextDelta === 'string'
          ? record.inputTextDelta
          : ''
    return delta.length > 0
  }
  return type === 'tool-input-start' || type === 'tool-call'
}

function defaultDelay(delayInMs: number): Promise<void> {
  if (delayInMs <= 0) return Promise.resolve()
  return new Promise((resolve) => setTimeout(resolve, delayInMs))
}

function readDeltaTextField(
  chunk: Record<string, unknown>
): { key: 'text' | 'textDelta'; value: string } | null {
  if (typeof chunk.text === 'string') {
    return { key: 'text', value: chunk.text }
  }
  if (typeof chunk.textDelta === 'string') {
    return { key: 'textDelta', value: chunk.textDelta }
  }
  return null
}

function detectFirstCompleteSegment(segmenter: Intl.Segmenter, buffer: string): string | null {
  if (!buffer) return null
  const iterator = segmenter.segment(buffer)[Symbol.iterator]()
  const first = iterator.next().value?.segment
  if (!first || first.length >= buffer.length) {
    return null
  }
  return first
}

export function createAgentStreamTransform<TOOLS = any>(
  options?: AgentStreamTransformOptions
): (transformOptions: { tools: TOOLS; stopStream: () => void }) => TransformStream<any, any> {
  const delayInMs = options?.delayInMs === undefined ? 10 : (options.delayInMs ?? 0)
  const delayFn = options?._delay ?? defaultDelay
  const segmenter = options?.chunking

  const canUseTimerSmoothing = (): boolean => {
    if (options?.disableTimerSmoothing) return false
    if (isReactNativeStreamRuntime()) return false
    if (!segmenter) return false
    if (options?.shouldDelayChunk && !options.shouldDelayChunk()) return false
    return true
  }

  return () => {
    let buffer = ''
    let bufferType: 'text-delta' | 'reasoning-delta' | '' = ''
    let bufferId = ''
    let bufferKey: 'text' | 'textDelta' = 'text'
    let lastChunkTemplate: Record<string, unknown> | null = null

    const flushBuffer = (controller: TransformStreamDefaultController<any>) => {
      if (buffer.length === 0) return
      const out = {
        ...(lastChunkTemplate ?? {}),
        type: bufferType,
        ...(bufferId ? { id: bufferId } : {}),
        [bufferKey]: buffer
      }
      controller.enqueue(out)
      buffer = ''
      lastChunkTemplate = null
    }

    return new TransformStream<any, any>({
      async transform(chunk, controller) {
        if (isRawStreamFirstOutputPart(chunk)) {
          options?.onFirstOutput?.()
        }

        if (!canUseTimerSmoothing()) {
          flushBuffer(controller)
          controller.enqueue(chunk)
          return
        }

        const record =
          chunk && typeof chunk === 'object' ? (chunk as Record<string, unknown>) : null
        const chunkType = record?.type
        if (chunkType !== 'text-delta' && chunkType !== 'reasoning-delta') {
          flushBuffer(controller)
          controller.enqueue(chunk)
          return
        }

        const deltaField = record ? readDeltaTextField(record) : null
        if (!deltaField) {
          flushBuffer(controller)
          controller.enqueue(chunk)
          return
        }

        const incomingId = typeof record?.id === 'string' ? record.id : ''
        if (buffer.length > 0 && (bufferType !== chunkType || bufferId !== incomingId)) {
          flushBuffer(controller)
        }

        bufferType = chunkType
        bufferId = incomingId
        bufferKey = deltaField.key
        lastChunkTemplate = record
        buffer += deltaField.value

        let segment: string | null
        while (segmenter && (segment = detectFirstCompleteSegment(segmenter, buffer)) !== null) {
          controller.enqueue({
            ...(lastChunkTemplate ?? {}),
            type: bufferType,
            ...(bufferId ? { id: bufferId } : {}),
            [bufferKey]: segment
          })
          buffer = buffer.slice(segment.length)

          if (!canUseTimerSmoothing()) {
            flushBuffer(controller)
            return
          }

          if (delayInMs > 0) {
            await delayFn(delayInMs)
          }
        }
      },

      flush(controller) {
        flushBuffer(controller)
      }
    })
  }
}
