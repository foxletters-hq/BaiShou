import { ToolEmbeddingService } from '../agent.tool'
import { IAIProvider } from '../../providers/provider.interface'
import { SqliteHybridSearchRepository } from '@baishou/database'
import {
  hashEmbedSourceContent,
  logger,
  mergeEmbedContentHashIntoMetadata,
  toSafeAiErrorLogMeta,
  toSerializableAiError
} from '@baishou/shared'
import { normalizeEmbeddingVector, splitTextIntoChunks } from '../../rag/embedding-chunk'
import {
  buildEmbeddingProviderOptions,
  EMBED_MANY_BATCH_SIZE,
  embedSingleWithOptionalTaskType,
  embedTextsInChunksWithFallback,
  makeBatchSupportKey,
  type EmbeddingTaskType
} from '../../rag/embedding-batch.helpers'
import { yieldMainThreadIfNeeded } from '../../rag/embedding-concurrency'

/** 单篇日记内分块降级并发数（对齐桌面 EmbeddingService） */
const CHUNK_EMBED_CONCURRENCY = 3
const EMBED_MAX_ATTEMPTS = 3

export class EmbeddingAdapter implements ToolEmbeddingService {
  private readonly batchUnsupportedByKey = new Map<string, boolean>()
  private readonly taskTypeUnsupportedByKey = new Map<string, boolean>()

  constructor(
    private provider: IAIProvider,
    private modelId: string,
    private hybridRepo?: SqliteHybridSearchRepository
  ) {}

  get isConfigured(): boolean {
    return true
  }

  get embeddingModelId(): string {
    return this.modelId
  }

  private resolveBatchKey(): string {
    return makeBatchSupportKey(this.provider.config?.id, this.modelId)
  }

  private resolveTaskOptions(taskType: EmbeddingTaskType) {
    return buildEmbeddingProviderOptions(
      taskType,
      this.provider.config?.id,
      this.modelId,
      this.provider.config?.type
    )
  }

  async embedQuery(text: string): Promise<number[] | null> {
    try {
      const embedding = await embedSingleWithOptionalTaskType({
        model: this.provider.getEmbeddingModel(this.modelId),
        value: text,
        providerOptions: this.resolveTaskOptions('RETRIEVAL_QUERY'),
        taskTypeKey: this.resolveBatchKey(),
        taskTypeUnsupportedByKey: this.taskTypeUnsupportedByKey
      })
      return embedding?.length ? normalizeEmbeddingVector(embedding) : null
    } catch (e) {
      logger.warn('[EmbeddingAdapter] 查询特征抽取失败', { error: toSafeAiErrorLogMeta(e) })
      throw toSerializableAiError(e)
    }
  }

  /**
   * 批量嵌入多条文本：按 20 块/批走 `embedMany`，按 `providerId:modelId` 记录不支持并自动降级单条。
   */
  async embedBatch(texts: string[]): Promise<Array<number[] | null>> {
    if (texts.length === 0) return []
    const batchKey = this.resolveBatchKey()
    const providerOptions = this.resolveTaskOptions('RETRIEVAL_DOCUMENT')
    if (texts.length === 1) {
      const embedding = await embedSingleWithOptionalTaskType({
        model: this.provider.getEmbeddingModel(this.modelId),
        value: texts[0]!,
        providerOptions,
        taskTypeKey: batchKey,
        taskTypeUnsupportedByKey: this.taskTypeUnsupportedByKey
      })
      return [embedding?.length ? normalizeEmbeddingVector(embedding) : null]
    }
    return embedTextsInChunksWithFallback({
      model: this.provider.getEmbeddingModel(this.modelId),
      texts,
      batchKey,
      unsupportedByKey: this.batchUnsupportedByKey,
      providerOptions,
      taskTypeUnsupportedByKey: this.taskTypeUnsupportedByKey,
      batchSize: EMBED_MANY_BATCH_SIZE,
      fallbackConcurrency: CHUNK_EMBED_CONCURRENCY,
      logPrefix: '[EmbeddingAdapter]',
      embedSingleFallback: async (text) => {
        const embedding = await embedSingleWithOptionalTaskType({
          model: this.provider.getEmbeddingModel(this.modelId),
          value: text,
          providerOptions,
          taskTypeKey: batchKey,
          taskTypeUnsupportedByKey: this.taskTypeUnsupportedByKey
        })
        return embedding?.length ? normalizeEmbeddingVector(embedding) : null
      }
    })
  }

  private async embedQueryWithRetry(text: string, label: string): Promise<number[] | null> {
    let lastError: unknown
    const batchKey = this.resolveBatchKey()
    const providerOptions = this.resolveTaskOptions('RETRIEVAL_DOCUMENT')
    for (let attempt = 1; attempt <= EMBED_MAX_ATTEMPTS; attempt++) {
      try {
        const embedding = await embedSingleWithOptionalTaskType({
          model: this.provider.getEmbeddingModel(this.modelId),
          value: text,
          providerOptions,
          taskTypeKey: batchKey,
          taskTypeUnsupportedByKey: this.taskTypeUnsupportedByKey
        })
        if (embedding?.length) {
          return normalizeEmbeddingVector(embedding)
        }
        lastError = new Error('empty embedding vector')
      } catch (e) {
        lastError = e
        if (attempt < EMBED_MAX_ATTEMPTS) {
          const delayMs = attempt * 1000
          logger.warn(`[EmbeddingAdapter] ${label} retry ${attempt}/${EMBED_MAX_ATTEMPTS}`, {
            error: toSafeAiErrorLogMeta(e)
          })
          await new Promise((resolve) => setTimeout(resolve, delayMs))
        }
      }
    }
    logger.error(`[EmbeddingAdapter] ${label} failed`, { error: toSafeAiErrorLogMeta(lastError) })
    return null
  }

  async embedText(options: {
    text: string
    sourceType: string
    sourceId: string
    groupId: string
    vaultId: string
    sourceCreatedAt?: number
    metadataJson?: string
    chunkPrefix?: string
    /** 为 true 时，任一分块失败或全部失败均抛出错误（日记嵌入路径使用） */
    requireSuccess?: boolean
    contentHash?: string
  }): Promise<void> {
    if (!this.hybridRepo) {
      throw new Error('hybridRepo must be provided to store embeddings permanently.')
    }
    if (!this.isConfigured) return
    const vaultId = options.vaultId.trim()
    if (!vaultId) {
      throw new Error('embedText: vaultId is required')
    }
    const hybridRepo = this.hybridRepo
    const contentHash = options.contentHash?.trim() || hashEmbedSourceContent(options.text)
    if (!options.text.trim()) {
      await this.writeEmbedLedgerSuccess(hybridRepo, { ...options, contentHash }, vaultId, 0, 0)
      return
    }

    await yieldMainThreadIfNeeded()
    const chunks = splitTextIntoChunks(options.text).map((chunk) => chunk.text)
    await yieldMainThreadIfNeeded()

    const metadataJson = mergeEmbedContentHashIntoMetadata(options.metadataJson, contentHash)
    const prefixedChunks = chunks.map((rawChunk) =>
      options.chunkPrefix ? `${options.chunkPrefix}${rawChunk}` : rawChunk
    )

    const vectors = await embedTextsInChunksWithFallback({
      model: this.provider.getEmbeddingModel(this.modelId),
      texts: prefixedChunks,
      batchKey: this.resolveBatchKey(),
      unsupportedByKey: this.batchUnsupportedByKey,
      providerOptions: this.resolveTaskOptions('RETRIEVAL_DOCUMENT'),
      taskTypeUnsupportedByKey: this.taskTypeUnsupportedByKey,
      batchSize: EMBED_MANY_BATCH_SIZE,
      fallbackConcurrency: CHUNK_EMBED_CONCURRENCY,
      logPrefix: '[EmbeddingAdapter]',
      embedSingleFallback: (chunk, index) => this.embedQueryWithRetry(chunk, `chunk ${index}`)
    })

    const preparedChunks: Array<{ index: number; chunkText: string; embedding: number[] }> = []
    let lastDimension = 0
    for (let i = 0; i < prefixedChunks.length; i++) {
      const vec = vectors[i]
      if (!vec || vec.length === 0) continue
      preparedChunks.push({ index: i, chunkText: prefixedChunks[i]!, embedding: vec })
      lastDimension = vec.length
    }
    const successCount = preparedChunks.length

    if (options.requireSuccess && chunks.length > 0) {
      if (successCount === 0) {
        const error = new Error(`Embedding API returned no vectors (model: ${this.modelId})`)
        await this.writeEmbedLedgerFailure(hybridRepo, options, vaultId, error.message)
        throw error
      }
      if (successCount < chunks.length) {
        const error = new Error(
          `Embedding API returned incomplete vectors (${successCount}/${chunks.length} chunks, model: ${this.modelId})`
        )
        await this.writeEmbedLedgerFailure(hybridRepo, options, vaultId, error.message)
        throw error
      }
    }

    preparedChunks.sort((a, b) => a.index - b.index)
    await this.persistSourceChunks(
      hybridRepo,
      options,
      vaultId,
      contentHash,
      metadataJson,
      preparedChunks,
      lastDimension,
      successCount === chunks.length && chunks.length > 0
    )
  }

  /**
   * 批量嵌入多条记录（多篇日记/多条伙伴记忆），将分块合并按 20 块/批走 `embedMany`，
   * 随后按各记录原子替换入库。
   */
  async embedTextsBatch(
    items: ReadonlyArray<{
      text: string
      sourceType: string
      sourceId: string
      groupId: string
      vaultId: string
      sourceCreatedAt?: number
      metadataJson?: string
      chunkPrefix?: string
      contentHash?: string
      requireSuccess?: boolean
    }>
  ): Promise<void> {
    if (!this.hybridRepo) {
      throw new Error('hybridRepo must be provided to store embeddings permanently.')
    }
    if (!this.isConfigured || items.length === 0) return
    const hybridRepo = this.hybridRepo

    type PreparedItem = {
      options: (typeof items)[number]
      vaultId: string
      contentHash: string
      metadataJson: string
      prefixedChunks: string[]
      startOffset: number
    }
    const nonEmptyItems: PreparedItem[] = []
    const allChunkTexts: string[] = []

    for (const item of items) {
      const vaultId = item.vaultId.trim()
      if (!vaultId) {
        throw new Error('embedTextsBatch: vaultId is required')
      }
      const contentHash = item.contentHash?.trim() || hashEmbedSourceContent(item.text)
      if (!item.text.trim()) {
        await this.writeEmbedLedgerSuccess(hybridRepo, { ...item, contentHash }, vaultId, 0, 0)
        continue
      }
      await yieldMainThreadIfNeeded()
      const chunks = splitTextIntoChunks(item.text).map((c) =>
        item.chunkPrefix ? `${item.chunkPrefix}${c.text}` : c.text
      )
      const startOffset = allChunkTexts.length
      allChunkTexts.push(...chunks)
      nonEmptyItems.push({
        options: item,
        vaultId,
        contentHash,
        metadataJson: mergeEmbedContentHashIntoMetadata(item.metadataJson, contentHash),
        prefixedChunks: chunks,
        startOffset
      })
    }

    if (nonEmptyItems.length === 0) return

    const vectors = await this.embedBatch(allChunkTexts)

    for (const entry of nonEmptyItems) {
      const { options, vaultId, contentHash, metadataJson, prefixedChunks, startOffset } = entry
      const chunkVectors = prefixedChunks.map((_, idx) => vectors[startOffset + idx] ?? null)
      if (chunkVectors.some((v) => !v || v.length === 0)) {
        await this.embedText(options)
        continue
      }
      const preparedChunks = prefixedChunks.map((chunkText, index) => ({
        index,
        chunkText,
        embedding: chunkVectors[index]!
      }))
      await this.persistSourceChunks(
        hybridRepo,
        options,
        vaultId,
        contentHash,
        metadataJson,
        preparedChunks,
        chunkVectors[0]!.length,
        true
      )
    }
  }

  private async persistSourceChunks(
    hybridRepo: SqliteHybridSearchRepository,
    options: {
      sourceType: string
      sourceId: string
      groupId: string
      sourceCreatedAt?: number
    },
    vaultId: string,
    contentHash: string,
    metadataJson: string,
    preparedChunks: Array<{ index: number; chunkText: string; embedding: number[] }>,
    dimension: number,
    isComplete: boolean
  ): Promise<void> {
    if (
      typeof hybridRepo.replaceSourceEmbeddings === 'function' &&
      isComplete &&
      preparedChunks.length > 0
    ) {
      await hybridRepo.replaceSourceEmbeddings({
        vaultId,
        sourceType: options.sourceType,
        sourceId: options.sourceId,
        groupId: options.groupId,
        modelId: this.modelId,
        dimension,
        contentHash,
        metadataJson,
        sourceCreatedAt: options.sourceCreatedAt ?? Date.now(),
        replaceExisting: true,
        recordLedger: this.isLedgerSourceType(options.sourceType),
        chunks: preparedChunks.map((item) => ({
          id: `${options.sourceId}_chunk_${item.index}`,
          chunkIndex: item.index,
          chunkText: item.chunkText,
          embedding: item.embedding
        }))
      })
      return
    }

    for (const item of preparedChunks) {
      await hybridRepo.insertEmbedding({
        id: `${options.sourceId}_chunk_${item.index}`,
        sourceType: options.sourceType,
        sourceId: options.sourceId,
        groupId: options.groupId,
        vaultId,
        chunkIndex: item.index,
        chunkText: item.chunkText,
        metadataJson,
        embedding: item.embedding,
        modelId: this.modelId,
        sourceCreatedAt: options.sourceCreatedAt ?? Date.now()
      })
    }

    if (isComplete && preparedChunks.length > 0) {
      await this.writeEmbedLedgerSuccess(
        hybridRepo,
        { ...options, contentHash },
        vaultId,
        preparedChunks.length,
        dimension
      )
    }
  }

  private isLedgerSourceType(sourceType: string): boolean {
    return sourceType === 'diary' || sourceType === 'memory'
  }

  private async writeEmbedLedgerSuccess(
    hybridRepo: SqliteHybridSearchRepository,
    options: { sourceType: string; sourceId: string; contentHash?: string },
    vaultId: string,
    chunkCount: number,
    dimension: number
  ): Promise<void> {
    if (!hybridRepo.recordEmbedded || !this.isLedgerSourceType(options.sourceType)) return
    try {
      await hybridRepo.recordEmbedded({
        vaultId,
        sourceType: options.sourceType,
        sourceId: options.sourceId,
        contentHash: options.contentHash ?? '',
        chunkCount,
        modelId: this.modelId,
        dimension
      })
    } catch (e) {
      logger.warn('[EmbeddingAdapter] embed_ledger 写入失败', { error: e })
    }
  }

  private async writeEmbedLedgerFailure(
    hybridRepo: SqliteHybridSearchRepository,
    options: { sourceType: string; sourceId: string },
    vaultId: string,
    lastError: string
  ): Promise<void> {
    if (!hybridRepo.recordEmbedFailure || !this.isLedgerSourceType(options.sourceType)) return
    try {
      await hybridRepo.recordEmbedFailure({
        vaultId,
        sourceType: options.sourceType,
        sourceId: options.sourceId,
        lastError
      })
    } catch (e) {
      logger.warn('[EmbeddingAdapter] embed_ledger 失败记录写入失败', { error: e })
    }
  }
}
