import { embed, embedMany } from 'ai'
import { logger, toSafeAiErrorLogMeta } from '@baishou/shared'
import { normalizeEmbeddingVector } from './embedding-chunk'
import { withEmbeddingSlot } from './embedding-concurrency'

/** 跨篇/多切片批量嵌入每批块数（16~24 区间内） */
export const EMBED_MANY_BATCH_SIZE = 20

export type EmbeddingTaskType = 'RETRIEVAL_QUERY' | 'RETRIEVAL_DOCUMENT'

export type EmbeddingProviderTaskOptions = {
  google: { taskType: EmbeddingTaskType }
  vertex: { taskType: EmbeddingTaskType }
}

export function makeBatchSupportKey(providerId: string | undefined, modelId: string): string {
  const provider = (providerId ?? '').trim() || 'default'
  return `${provider}:${modelId.trim()}`
}

/** 识别 Google Gemini / Vertex 嵌入模型以启用非对称 taskType 透传 */
export function isGoogleOrVertexEmbeddingTarget(
  providerId?: string,
  modelId?: string,
  providerType?: string
): boolean {
  const providerText = `${providerId ?? ''} ${providerType ?? ''}`.toLowerCase()
  const modelText = (modelId ?? '').toLowerCase()
  return (
    /(?:google|gemini|vertex)/.test(providerText) ||
    /(?:gemini-embedding|text-embedding-004|text-multilingual-embedding)/.test(modelText)
  )
}

export function buildEmbeddingProviderOptions(
  taskType: EmbeddingTaskType,
  providerId?: string,
  modelId?: string,
  providerType?: string
): EmbeddingProviderTaskOptions | undefined {
  if (!isGoogleOrVertexEmbeddingTarget(providerId, modelId, providerType)) {
    return undefined
  }
  return {
    google: { taskType },
    vertex: { taskType }
  }
}

export function isProviderOptionsRejectionError(error: unknown): boolean {
  const status =
    (error as { statusCode?: number; status?: number } | null)?.statusCode ??
    (error as { status?: number } | null)?.status
  if (status === 401 || status === 402 || status === 403 || status === 408 || status === 429) {
    return false
  }
  if (typeof status === 'number' && status >= 500) {
    return false
  }
  if (status === 400 || status === 422) {
    return true
  }
  const msg = String((error as { message?: string } | null)?.message ?? error ?? '').toLowerCase()
  return (
    msg.includes('tasktype') ||
    msg.includes('task_type') ||
    msg.includes('provideroptions') ||
    msg.includes('unknown field') ||
    msg.includes('unrecognized') ||
    msg.includes('additional properties') ||
    msg.includes('invalid argument')
  )
}

export function isTransientEmbeddingError(error: unknown): boolean {
  if ((error as { isRetryable?: unknown } | null)?.isRetryable === true) {
    return true
  }
  const status =
    (error as { statusCode?: number; status?: number } | null)?.statusCode ??
    (error as { status?: number } | null)?.status
  if (status === 408 || status === 429 || (typeof status === 'number' && status >= 500)) {
    return true
  }
  const msg = String((error as { message?: string } | null)?.message ?? error ?? '').toLowerCase()
  return (
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests') ||
    msg.includes('429') ||
    msg.includes('econnreset') ||
    msg.includes('fetch failed')
  )
}

export function isMissingEmbedManyExportError(error: unknown): boolean {
  const msg = String((error as { message?: string } | null)?.message ?? error ?? '')
  return msg.includes('No "embedMany" export')
}

/**
 * 单条嵌入封装：对 Google/Vertex 透传 `taskType`；若兼容网关拒收则自动剥离 `providerOptions` 重试。
 */
export async function embedSingleWithOptionalTaskType(options: {
  model: Parameters<typeof embed>[0]['model']
  value: string
  providerOptions?: EmbeddingProviderTaskOptions
  taskTypeKey?: string
  taskTypeUnsupportedByKey?: Map<string, boolean>
}): Promise<number[]> {
  const { model, value, providerOptions, taskTypeKey, taskTypeUnsupportedByKey } = options
  const useProviderOptions =
    providerOptions && !(taskTypeKey && taskTypeUnsupportedByKey?.get(taskTypeKey))

  if (useProviderOptions) {
    try {
      const { embedding } = await withEmbeddingSlot(() =>
        embed({
          model,
          value,
          providerOptions
        })
      )
      return embedding
    } catch (e) {
      if (!isProviderOptionsRejectionError(e)) {
        throw e
      }
      if (taskTypeKey) {
        taskTypeUnsupportedByKey?.set(taskTypeKey, true)
      }
      logger.warn('[Embedding] providerOptions.taskType rejected, retrying without it', {
        taskTypeKey,
        error: toSafeAiErrorLogMeta(e)
      })
    }
  }

  const { embedding } = await withEmbeddingSlot(() =>
    embed({
      model,
      value
    })
  )
  return embedding
}

/**
 * 批量 `embedMany` 封装：对 Google/Vertex 透传 `taskType`；兼容网关拒收时剥离重试一次。
 */
export async function embedManyWithOptionalTaskType(options: {
  model: Parameters<typeof embed>[0]['model']
  values: string[]
  providerOptions?: EmbeddingProviderTaskOptions
  taskTypeKey?: string
  taskTypeUnsupportedByKey?: Map<string, boolean>
}): Promise<number[][]> {
  const { model, values, providerOptions, taskTypeKey, taskTypeUnsupportedByKey } = options
  const useProviderOptions =
    providerOptions && !(taskTypeKey && taskTypeUnsupportedByKey?.get(taskTypeKey))

  if (useProviderOptions) {
    try {
      const { embeddings } = await withEmbeddingSlot(() =>
        embedMany({
          model,
          values,
          providerOptions
        })
      )
      return embeddings
    } catch (e) {
      if (isMissingEmbedManyExportError(e) || !isProviderOptionsRejectionError(e)) {
        throw e
      }
      if (taskTypeKey) {
        taskTypeUnsupportedByKey?.set(taskTypeKey, true)
      }
      logger.warn('[Embedding] embedMany providerOptions.taskType rejected, retrying without it', {
        taskTypeKey,
        error: toSafeAiErrorLogMeta(e)
      })
    }
  }

  const { embeddings } = await withEmbeddingSlot(() =>
    embedMany({
      model,
      values
    })
  )
  return embeddings
}

export interface EmbedBatchSliceOptions {
  model: Parameters<typeof embed>[0]['model']
  texts: ReadonlyArray<string>
  batchKey: string
  unsupportedByKey: Map<string, boolean>
  providerOptions?: EmbeddingProviderTaskOptions
  taskTypeUnsupportedByKey?: Map<string, boolean>
  batchSize?: number
  fallbackConcurrency?: number
  logPrefix: string
  embedSingleFallback: (text: string, index: number) => Promise<number[] | null>
}

/**
 * 将任意数量文本按 16~24 块/批（默认 20）调用 `embedMany`；
 * 非瞬态异常按 `providerId:modelId` 记录不支持并自动降级为单条嵌入，瞬态错误不污染标记。
 */
export async function embedTextsInChunksWithFallback(
  options: EmbedBatchSliceOptions
): Promise<Array<number[] | null>> {
  const {
    model,
    texts,
    batchKey,
    unsupportedByKey,
    providerOptions,
    taskTypeUnsupportedByKey,
    batchSize = EMBED_MANY_BATCH_SIZE,
    fallbackConcurrency = 3,
    logPrefix,
    embedSingleFallback
  } = options

  if (texts.length === 0) return []
  const results: Array<number[] | null> = new Array(texts.length).fill(null)

  for (let start = 0; start < texts.length; start += batchSize) {
    const end = Math.min(start + batchSize, texts.length)
    const slice = texts.slice(start, end)
    let sliceEmbedded = false

    if (slice.length > 1 && !unsupportedByKey.get(batchKey)) {
      try {
        const embeddings = await embedManyWithOptionalTaskType({
          model,
          values: [...slice],
          providerOptions,
          taskTypeKey: batchKey,
          taskTypeUnsupportedByKey
        })
        if (
          Array.isArray(embeddings) &&
          embeddings.length === slice.length &&
          embeddings.every((vec) => Array.isArray(vec) && vec.length > 0)
        ) {
          const normalizedSlice = embeddings.map((vec) => normalizeEmbeddingVector(vec))
          for (let i = 0; i < normalizedSlice.length; i++) {
            results[start + i] = normalizedSlice[i]!
          }
          sliceEmbedded = true
        }
      } catch (e) {
        if (!isTransientEmbeddingError(e)) {
          unsupportedByKey.set(batchKey, true)
        }
        if (!isMissingEmbedManyExportError(e)) {
          logger.warn(`${logPrefix} embedMany fallback to single embed`, {
            batchKey,
            batchSize: slice.length,
            error: toSafeAiErrorLogMeta(e)
          })
        }
      }
    }

    if (!sliceEmbedded) {
      let cursor = 0
      const workers = Math.max(1, Math.min(fallbackConcurrency, slice.length))
      await Promise.all(
        Array.from({ length: workers }, async () => {
          while (cursor < slice.length) {
            const offset = cursor++
            const globalIndex = start + offset
            results[globalIndex] = await embedSingleFallback(slice[offset]!, globalIndex)
          }
        })
      )
    }
  }

  return results
}
