// @ts-ignore
import { v4 as uuidv4 } from 'uuid'
import {
  formatAiApiCallError,
  hashEmbedSourceContent,
  logger,
  mergeEmbedContentHashIntoMetadata,
  toSafeAiErrorLogMeta
} from '@baishou/shared'
import type { ChunkResult, IEmbeddingConfig, IEmbeddingStorage } from './embedding.types'
import { abortableDelay, MigrationAbortError, migrationControl } from './migration-control'
import { yieldMainThreadIfNeeded } from './embedding-concurrency'

export interface EmbedTextParams {
  text: string
  sourceType: string
  sourceId: string
  groupId: string
  vaultId: string
  metadataJson?: string
  sourceCreatedAt?: number
  chunkPrefix?: string
  /** Skip dimension detect / index init when batch caller already ran prepareEmbeddingIndex(). */
  skipIndexPrep?: boolean
  contentHash?: string
  /** 为 true 时在全部分块向量就绪后原子替换旧向量，避免先删后等网络请求造成空窗 */
  replaceExisting?: boolean
}

export interface UpdateMemoryChunkEntry {
  embedding_id: string
  source_type: string
  source_id: string
  group_id: string
  vault_id?: string | null
  vaultId?: string | null
  vault_name?: string | null
  vaultName?: string | null
  chunk_index: number
  metadata_json?: string | null
}

export function isLedgerSourceType(sourceType: string): boolean {
  return sourceType === 'diary' || sourceType === 'memory'
}

export async function writeEmbedLedgerSuccess(
  db: IEmbeddingStorage,
  params: {
    vaultId: string
    sourceType: string
    sourceId: string
    contentHash: string
    chunkCount: number
    modelId: string
    dimension: number
  }
): Promise<void> {
  if (!db.recordEmbedded || !isLedgerSourceType(params.sourceType)) return
  try {
    await db.recordEmbedded(params)
  } catch (e) {
    logger.warn('embed_ledger 写入失败', { error: e })
  }
}

export async function writeEmbedLedgerFailure(
  db: IEmbeddingStorage,
  params: {
    vaultId: string
    sourceType: string
    sourceId: string
    lastError: string
  }
): Promise<void> {
  if (!db.recordEmbedFailure || !isLedgerSourceType(params.sourceType)) return
  try {
    await db.recordEmbedFailure(params)
  } catch (e) {
    logger.warn('embed_ledger 失败记录写入失败', { error: e })
  }
}

export async function persistEmptyEmbedSource(
  db: IEmbeddingStorage,
  config: IEmbeddingConfig,
  params: EmbedTextParams,
  vaultId: string,
  contentHash: string
): Promise<void> {
  const modelId = config.getGlobalEmbeddingModelId() || ''
  const dimension = config.getGlobalEmbeddingDimension() || 0
  if (db.replaceSourceEmbeddings) {
    await db.replaceSourceEmbeddings({
      vaultId,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      groupId: params.groupId,
      modelId,
      dimension,
      contentHash,
      replaceExisting: params.replaceExisting,
      recordLedger: isLedgerSourceType(params.sourceType),
      chunks: []
    })
    return
  }
  if (params.replaceExisting) {
    await db.deleteEmbeddingsBySource(params.sourceType, params.sourceId)
  }
  await writeEmbedLedgerSuccess(db, {
    vaultId,
    sourceType: params.sourceType,
    sourceId: params.sourceId,
    contentHash,
    chunkCount: 0,
    modelId,
    dimension
  })
}

export async function persistPreparedEmbedSource(
  db: IEmbeddingStorage,
  config: IEmbeddingConfig,
  params: EmbedTextParams,
  vaultId: string,
  modelId: string,
  contentHash: string,
  metadataJson: string,
  preparedChunks: Array<{ index: number; text: string; vector: number[] }>
): Promise<void> {
  preparedChunks.sort((a, b) => a.index - b.index)
  const actualDimension =
    preparedChunks[0]?.vector.length || config.getGlobalEmbeddingDimension() || 0

  if (db.replaceSourceEmbeddings) {
    await db.replaceSourceEmbeddings({
      vaultId,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      groupId: params.groupId,
      modelId,
      dimension: actualDimension,
      contentHash,
      metadataJson,
      sourceCreatedAt: params.sourceCreatedAt,
      replaceExisting: params.replaceExisting,
      recordLedger: isLedgerSourceType(params.sourceType),
      chunks: preparedChunks.map((item) => ({
        id: uuidv4(),
        chunkIndex: item.index,
        chunkText: item.text,
        embedding: item.vector
      }))
    })
    return
  }

  if (params.replaceExisting) {
    await db.deleteEmbeddingsBySource(params.sourceType, params.sourceId)
  }
  for (const item of preparedChunks) {
    await db.insertEmbedding({
      id: uuidv4(),
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      groupId: params.groupId,
      vaultId,
      chunkIndex: item.index,
      chunkText: item.text,
      metadataJson,
      embedding: item.vector,
      modelId,
      sourceCreatedAt: params.sourceCreatedAt
    })
  }

  await writeEmbedLedgerSuccess(db, {
    vaultId,
    sourceType: params.sourceType,
    sourceId: params.sourceId,
    contentHash,
    chunkCount: preparedChunks.length,
    modelId,
    dimension: actualDimension
  })
}

export async function retryEmbedAction(
  action: () => Promise<void>,
  label: string = '',
  maxAttempts = 3
): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (migrationControl.isAborted) {
      throw new MigrationAbortError()
    }
    try {
      await action()
      return
    } catch (error) {
      if (error instanceof MigrationAbortError) throw error
      if (migrationControl.isAborted) {
        throw new MigrationAbortError()
      }
      if (attempt < maxAttempts) {
        const delayMs = attempt * 1000
        logger.warn(
          `${label} fallback (attempt ${attempt}/${maxAttempts}), retrying in ${delayMs}ms:`,
          { error: toSafeAiErrorLogMeta(error) }
        )
        await abortableDelay(delayMs, migrationControl)
      } else {
        logger.error(`${label} failed completely:`, { error: toSafeAiErrorLogMeta(error) })
        throw error
      }
    }
  }
}

export async function runEmbedTextsBatchHelper(args: {
  items: ReadonlyArray<EmbedTextParams>
  db: IEmbeddingStorage
  config: IEmbeddingConfig
  modelId: string
  splitIntoChunks: (text: string) => ChunkResult[]
  prepareEmbeddingIndex: () => Promise<void>
  embedAllChunks: (chunkTexts: string[]) => Promise<Array<number[] | null>>
}): Promise<void> {
  const { items, db, config, modelId, splitIntoChunks, prepareEmbeddingIndex, embedAllChunks } =
    args

  type PreparedDoc = {
    params: EmbedTextParams
    vaultId: string
    contentHash: string
    metadataJson: string
    chunks: ChunkResult[]
    prefixedInputs: string[]
    startOffset: number
  }

  const docs: PreparedDoc[] = []
  const allChunkTexts: string[] = []

  for (const item of items) {
    const vaultId = item.vaultId.trim()
    if (!vaultId) {
      throw new Error('embedTextsBatch: vaultId is required')
    }
    const contentHash = item.contentHash?.trim() || hashEmbedSourceContent(item.text)
    if (!item.text.trim()) {
      await persistEmptyEmbedSource(db, config, item, vaultId, contentHash)
      continue
    }
    await yieldMainThreadIfNeeded()
    const chunks = splitIntoChunks(item.text)
    const prefixedInputs = chunks.map((c) =>
      item.chunkPrefix ? `${item.chunkPrefix}${c.text}` : c.text
    )
    docs.push({
      params: item,
      vaultId,
      contentHash,
      metadataJson: mergeEmbedContentHashIntoMetadata(item.metadataJson, contentHash),
      chunks,
      prefixedInputs,
      startOffset: allChunkTexts.length
    })
    allChunkTexts.push(...prefixedInputs)
  }

  if (docs.length === 0) return
  if (!items.every((i) => i.skipIndexPrep)) {
    await prepareEmbeddingIndex()
  }

  const vectors = await embedAllChunks(allChunkTexts)

  for (const doc of docs) {
    try {
      const preparedChunks = doc.chunks.map((chunk, idx) => {
        const vector = vectors[doc.startOffset + idx]
        if (!vector) {
          throw new Error(`Embedding API returned empty vector for chunk ${chunk.index}`)
        }
        return { index: chunk.index, text: doc.prefixedInputs[idx]!, vector }
      })
      await persistPreparedEmbedSource(
        db,
        config,
        doc.params,
        doc.vaultId,
        modelId,
        doc.contentHash,
        doc.metadataJson,
        preparedChunks
      )
    } catch (e) {
      logger.error('embedTextsBatch persist failed', { error: toSafeAiErrorLogMeta(e) })
      await writeEmbedLedgerFailure(db, {
        vaultId: doc.vaultId,
        sourceType: doc.params.sourceType,
        sourceId: doc.params.sourceId,
        lastError: formatAiApiCallError(e)
      })
      throw e
    }
  }
}
