// @ts-ignore
import { v4 as uuidv4 } from 'uuid'
import { embed } from 'ai'
import {
  formatAiApiCallError,
  toSafeAiErrorLogMeta,
  toSerializableAiError,
  deriveLegacyVaultId,
  isVaultId,
  logger,
  hashEmbedSourceContent,
  mergeEmbedContentHashIntoMetadata,
  type EmbeddingMigrationRollbackConfig
} from '@baishou/shared'

import {
  IEmbeddingConfig,
  IEmbeddingStorage,
  ChunkResult,
  MigrationProgress
} from './embedding.types'
import { splitTextIntoChunks, normalizeEmbeddingVector } from './embedding-chunk'
import {
  buildEmbeddingProviderOptions,
  EMBED_MANY_BATCH_SIZE,
  embedSingleWithOptionalTaskType,
  embedTextsInChunksWithFallback,
  makeBatchSupportKey,
  type EmbeddingTaskType
} from './embedding-batch.helpers'
import {
  isLedgerSourceType,
  persistEmptyEmbedSource,
  persistPreparedEmbedSource,
  retryEmbedAction,
  runEmbedTextsBatchHelper,
  writeEmbedLedgerFailure,
  type EmbedTextParams,
  type UpdateMemoryChunkEntry
} from './embedding-service.helpers'
import {
  migrateEmbeddings as runMigrateEmbeddings,
  continueMigration as runContinueMigration,
  type EmbeddingMigrationDeps,
  type MigrationLifecycle
} from './embedding-migration'
import { migrationControl, type MigrationControl } from './migration-control'
import { withEmbeddingSlot, yieldMainThreadIfNeeded } from './embedding-concurrency'

export type { EmbedTextParams, UpdateMemoryChunkEntry } from './embedding-service.helpers'

type EmbeddingModelHandle = Parameters<typeof embed>[0]['model']
type EmbeddingProviderLike = {
  config?: { id?: string; type?: string }
  getEmbeddingModel(modelId: string): EmbeddingModelHandle
}

/** Migration path uses createMigrationBackup, clearAndReinitEmbeddings, doReEmbedFromBackup (embedding-migration.ts). */

export class EmbeddingService {
  private readonly migrationRef = { current: false }
  private rollbackConfig?: EmbeddingMigrationRollbackConfig
  private migrationLifecycle?: MigrationLifecycle
  private readonly batchUnsupportedByKey = new Map<string, boolean>()
  private readonly taskTypeUnsupportedByKey = new Map<string, boolean>()

  constructor(
    private readonly config: IEmbeddingConfig,
    private readonly db: IEmbeddingStorage
  ) {}

  public get isConfigured(): boolean {
    const modelId = this.config.getGlobalEmbeddingModelId()
    const providerId = this.config.getGlobalEmbeddingProviderId()
    return Boolean(modelId && providerId)
  }

  public get embeddingModelId(): string {
    return this.config.getGlobalEmbeddingModelId()
  }

  private resolveBatchKey(modelId: string): string {
    return makeBatchSupportKey(this.config.getGlobalEmbeddingProviderId(), modelId)
  }

  private resolveProviderTaskOptions(
    taskType: EmbeddingTaskType,
    modelId: string,
    provider?: EmbeddingProviderLike | null
  ) {
    return buildEmbeddingProviderOptions(
      taskType,
      this.config.getGlobalEmbeddingProviderId() || provider?.config?.id,
      modelId,
      provider?.config?.type
    )
  }

  public async detectDimension(): Promise<number> {
    if (!this.isConfigured) return 0

    const cachedDimension = this.config.getGlobalEmbeddingDimension()
    if (cachedDimension && cachedDimension > 0) return cachedDimension

    try {
      const modelId = this.config.getGlobalEmbeddingModelId()
      const provider = (await this.config.getProviderInstance()) as EmbeddingProviderLike | null
      if (!provider) return 0

      const model = provider.getEmbeddingModel(modelId)
      const { embedding } = await withEmbeddingSlot(() =>
        embed({
          model,
          value: 'hi'
        })
      )
      const normalized = this.normalize(embedding)
      const dimension = normalized.length
      await this.config.setGlobalEmbeddingDimension(dimension)
      logger.debug(`EmbeddingService: Detected dimension ${dimension} (${modelId})`)
      return dimension
    } catch (e: unknown) {
      logger.error('EmbeddingService: Dimension detection failed', {
        error: toSafeAiErrorLogMeta(e)
      })
      throw new Error(`连接或鉴权失败: ${formatAiApiCallError(e)}`)
    }
  }

  public async embedMessage(params: {
    messageId: string
    sessionId: string
    content: string
    vaultId: string
  }): Promise<void> {
    if (!this.isConfigured || !params.content.trim()) return
    const vaultId = params.vaultId.trim()
    if (!vaultId) return

    try {
      const modelId = this.config.getGlobalEmbeddingModelId()
      const provider = (await this.config.getProviderInstance()) as EmbeddingProviderLike | null
      if (!provider) return

      const aiModel = provider.getEmbeddingModel(modelId)
      const currentDim = await this.detectDimension()
      if (currentDim > 0) {
        await this.db.initVectorIndex(currentDim)
      }

      const chunks = this.splitIntoChunks(params.content)
      const vectors = await this.embedTextsWithModel(
        aiModel,
        modelId,
        chunks.map((c) => c.text),
        3,
        'embedMessage',
        provider
      )

      for (let i = 0; i < chunks.length; i++) {
        const vec = vectors[i]
        if (!vec) continue
        const chunk = chunks[i]!
        await this.db.insertEmbedding({
          id: uuidv4(),
          sourceType: 'chat',
          sourceId: params.messageId,
          groupId: params.sessionId,
          vaultId,
          chunkIndex: chunk.index,
          chunkText: chunk.text,
          embedding: vec,
          modelId
        })
      }
    } catch (e) {
      logger.error('Embedding failed', { error: toSafeAiErrorLogMeta(e) })
    }
  }

  public async embedQuery(query: string): Promise<number[] | null> {
    if (!this.isConfigured) return null
    try {
      const modelId = this.config.getGlobalEmbeddingModelId()
      const provider = (await this.config.getProviderInstance()) as EmbeddingProviderLike | null
      if (!provider) {
        throw new Error('嵌入服务商实例不可用')
      }

      const aiModel = provider.getEmbeddingModel(modelId)
      const embedding = await embedSingleWithOptionalTaskType({
        model: aiModel,
        value: query,
        providerOptions: this.resolveProviderTaskOptions('RETRIEVAL_QUERY', modelId, provider),
        taskTypeKey: this.resolveBatchKey(modelId),
        taskTypeUnsupportedByKey: this.taskTypeUnsupportedByKey
      })

      return this.normalize(embedding)
    } catch (e) {
      logger.error('Query embedding failed', { error: toSafeAiErrorLogMeta(e) })
      throw toSerializableAiError(e)
    }
  }

  /** 批量嵌入多段文本（16~24 块/批 embedMany，按 providerId:modelId 自动降级）。 */
  public async embedBatch(texts: string[]): Promise<Array<number[] | null>> {
    if (!this.isConfigured || texts.length === 0) return []
    const modelId = this.config.getGlobalEmbeddingModelId()
    const provider = (await this.config.getProviderInstance()) as EmbeddingProviderLike | null
    if (!provider) {
      throw new Error('嵌入服务商实例不可用')
    }
    const aiModel = provider.getEmbeddingModel(modelId)
    return this.embedTextsWithModel(aiModel, modelId, texts, 3, 'embedBatch', provider)
  }

  /**
   * 就地替换单个切片的向量，不动同来源的其他切片。
   * 只允许不进账本的来源类型（chat 等）；日记与伙伴记忆必须走 reEmbedText。
   */
  public async updateMemoryChunk(params: {
    entry: UpdateMemoryChunkEntry
    newText: string
  }): Promise<void> {
    const entrySourceType = String(params.entry?.source_type ?? '')
    if (isLedgerSourceType(entrySourceType)) {
      throw new Error(
        `updateMemoryChunk 不支持 ${entrySourceType}：日记与伙伴记忆必须走 reEmbedText，否则账本会停在旧的内容哈希与模型上`
      )
    }
    if (!this.isConfigured || !params.newText.trim()) return

    const modelId = this.config.getGlobalEmbeddingModelId()
    const provider = (await this.config.getProviderInstance()) as EmbeddingProviderLike | null
    if (!provider) return

    const aiModel = provider.getEmbeddingModel(modelId)
    const rawVault = String(
      params.entry.vault_id ??
        params.entry.vaultId ??
        params.entry.vault_name ??
        params.entry.vaultName ??
        ''
    ).trim()
    if (!rawVault) {
      throw new Error('updateMemoryChunk: entry vault_id is required')
    }
    const vaultId = isVaultId(rawVault) ? rawVault : deriveLegacyVaultId(rawVault)

    await retryEmbedAction(async () => {
      const embedding = await embedSingleWithOptionalTaskType({
        model: aiModel,
        value: params.newText,
        providerOptions: this.resolveProviderTaskOptions('RETRIEVAL_DOCUMENT', modelId, provider),
        taskTypeKey: this.resolveBatchKey(modelId),
        taskTypeUnsupportedByKey: this.taskTypeUnsupportedByKey
      })

      await this.db.insertEmbedding({
        id: params.entry.embedding_id,
        sourceType: params.entry.source_type,
        sourceId: params.entry.source_id,
        groupId: params.entry.group_id,
        vaultId,
        chunkIndex: params.entry.chunk_index,
        chunkText: params.newText,
        metadataJson: params.entry.metadata_json || '{}',
        embedding: this.normalize(embedding),
        modelId
      })
    }, `updateMemoryChunk ${params.entry.embedding_id}`)
  }

  /** Call once before parallel batch embed to avoid per-item dimension probes. */
  public async prepareEmbeddingIndex(): Promise<void> {
    const currentDim = await this.detectDimension()
    if (currentDim > 0) {
      await this.db.initVectorIndex(currentDim)
    }
  }

  public async embedText(params: EmbedTextParams): Promise<void> {
    if (!this.isConfigured) return
    const vaultId = params.vaultId.trim()
    if (!vaultId) {
      throw new Error('embedText: vaultId is required')
    }
    const contentHash = params.contentHash?.trim() || hashEmbedSourceContent(params.text)
    if (!params.text.trim()) {
      await persistEmptyEmbedSource(this.db, this.config, params, vaultId, contentHash)
      return
    }

    try {
      const modelId = this.config.getGlobalEmbeddingModelId()
      const provider = (await this.config.getProviderInstance()) as EmbeddingProviderLike | null
      if (!provider) return

      const aiModel = provider.getEmbeddingModel(modelId)
      const metadataJson = mergeEmbedContentHashIntoMetadata(params.metadataJson, contentHash)
      if (!params.skipIndexPrep) {
        await this.prepareEmbeddingIndex()
      }

      await yieldMainThreadIfNeeded()
      const chunks = this.splitIntoChunks(params.text)
      await yieldMainThreadIfNeeded()

      const prefixedInputs = chunks.map((chunk) =>
        params.chunkPrefix ? `${params.chunkPrefix}${chunk.text}` : chunk.text
      )
      const vectors = await this.embedTextsWithModel(
        aiModel,
        modelId,
        prefixedInputs,
        params.skipIndexPrep ? 1 : 3,
        'embedText',
        provider
      )

      const preparedChunks = chunks.map((chunk, i) => {
        const vector = vectors[i]
        if (!vector) {
          throw new Error(`Embedding API returned empty vector for chunk ${chunk.index}`)
        }
        return { index: chunk.index, text: prefixedInputs[i]!, vector }
      })

      await persistPreparedEmbedSource(
        this.db,
        this.config,
        params,
        vaultId,
        modelId,
        contentHash,
        metadataJson,
        preparedChunks
      )
    } catch (e) {
      logger.error('embedText failed', { error: toSafeAiErrorLogMeta(e) })
      await writeEmbedLedgerFailure(this.db, {
        vaultId,
        sourceType: params.sourceType,
        sourceId: params.sourceId,
        lastError: formatAiApiCallError(e)
      })
      throw e
    }
  }

  /**
   * 跨篇批量嵌入多条来源（日记/记忆），按 16~24 块/批走 `embedMany`，随后逐篇原子替换入库。
   */
  public async embedTextsBatch(items: ReadonlyArray<EmbedTextParams>): Promise<void> {
    if (!this.isConfigured || items.length === 0) return

    const modelId = this.config.getGlobalEmbeddingModelId()
    const provider = (await this.config.getProviderInstance()) as EmbeddingProviderLike | null
    if (!provider) return
    const aiModel = provider.getEmbeddingModel(modelId)

    await runEmbedTextsBatchHelper({
      items,
      db: this.db,
      config: this.config,
      modelId,
      splitIntoChunks: (text) => this.splitIntoChunks(text),
      prepareEmbeddingIndex: () => this.prepareEmbeddingIndex(),
      embedAllChunks: (chunkTexts) =>
        this.embedTextsWithModel(aiModel, modelId, chunkTexts, 1, 'embedTextsBatch', provider)
    })
  }

  public async reEmbedText(params: Omit<EmbedTextParams, 'replaceExisting'>): Promise<void> {
    await this.embedText({ ...params, replaceExisting: true })
  }

  public async reEmbedMessage(params: {
    messageId: string
    sessionId: string
    content: string
    vaultId: string
  }): Promise<void> {
    await this.db.deleteEmbeddingsBySource('chat', params.messageId)
    await this.embedMessage(params)
  }

  public async hasPendingMigration(): Promise<boolean> {
    return this.db.hasPendingMigration()
  }

  public async hasHeterogeneousEmbeddings(): Promise<boolean> {
    const currentGlobalModelId = this.config.getGlobalEmbeddingModelId()
    if (!currentGlobalModelId) return false
    const count = await this.db.countHeterogeneousEmbeddings(currentGlobalModelId)
    return count > 0
  }

  public async clearAllEmbeddings(): Promise<void> {
    await this.db.clearEmbeddings()
    await this.config.setGlobalEmbeddingDimension(0)
  }

  public setMigrationLifecycle(lifecycle: MigrationLifecycle): void {
    this.migrationLifecycle = lifecycle
  }

  public async *migrateEmbeddings(
    rollbackConfig?: EmbeddingMigrationRollbackConfig
  ): AsyncGenerator<MigrationProgress, void, unknown> {
    this.rollbackConfig = rollbackConfig
    yield* runMigrateEmbeddings(this.migrationDeps(), this.migrationRef, migrationControl)
  }

  public async *continueMigration(
    rollbackConfig?: EmbeddingMigrationRollbackConfig
  ): AsyncGenerator<MigrationProgress, void, unknown> {
    if (rollbackConfig) {
      this.rollbackConfig = rollbackConfig
    }
    yield* runContinueMigration(this.migrationDeps(), this.migrationRef, migrationControl)
  }

  public isMigrationRunning(): boolean {
    return this.migrationRef.current
  }

  public requestMigrationAbort(): void {
    migrationControl.requestAbort()
  }

  public getMigrationControl(): MigrationControl {
    return migrationControl
  }

  public splitIntoChunks(text: string): ChunkResult[] {
    return splitTextIntoChunks(text)
  }

  public normalize(vec: number[]): number[] {
    return normalizeEmbeddingVector(vec)
  }

  private async embedTextsWithModel(
    aiModel: EmbeddingModelHandle,
    modelId: string,
    texts: ReadonlyArray<string>,
    fallbackConcurrency: number,
    labelPrefix: string,
    provider?: EmbeddingProviderLike | null
  ): Promise<Array<number[] | null>> {
    const batchKey = this.resolveBatchKey(modelId)
    const providerOptions = this.resolveProviderTaskOptions('RETRIEVAL_DOCUMENT', modelId, provider)
    return embedTextsInChunksWithFallback({
      model: aiModel,
      texts,
      batchKey,
      unsupportedByKey: this.batchUnsupportedByKey,
      providerOptions,
      taskTypeUnsupportedByKey: this.taskTypeUnsupportedByKey,
      batchSize: EMBED_MANY_BATCH_SIZE,
      fallbackConcurrency,
      logPrefix: '[EmbeddingService]',
      embedSingleFallback: async (text, index) => {
        let vector: number[] | null = null
        await retryEmbedAction(async () => {
          const embedding = await embedSingleWithOptionalTaskType({
            model: aiModel,
            value: text,
            providerOptions,
            taskTypeKey: batchKey,
            taskTypeUnsupportedByKey: this.taskTypeUnsupportedByKey
          })
          vector = this.normalize(embedding)
        }, `${labelPrefix} chunk ${index}`)
        return vector
      }
    })
  }

  private migrationDeps(): EmbeddingMigrationDeps {
    return {
      config: this.config,
      db: this.db,
      isConfigured: this.isConfigured,
      retryEmbed: (action, label) => retryEmbedAction(action, label),
      rollbackConfig: this.rollbackConfig,
      lifecycle: this.migrationLifecycle
    }
  }
}
