import type { embed } from 'ai'
import { logger, RAG_MIGRATION_STATUS, toSafeAiErrorLogMeta } from '@baishou/shared'
import type { MigrationProgress } from './embedding.types'
import { normalizeEmbeddingVector } from './embedding-chunk'
import {
  buildEmbeddingProviderOptions,
  EMBED_MANY_BATCH_SIZE,
  embedManyWithOptionalTaskType,
  embedSingleWithOptionalTaskType,
  isMissingEmbedManyExportError,
  isTransientEmbeddingError,
  makeBatchSupportKey
} from './embedding-batch.helpers'
import { MigrationControl, MIGRATION_CONSECUTIVE_FAILURE_LIMIT } from './migration-control'
import type { EmbeddingMigrationDeps } from './embedding-migration.types'
import {
  BACKUP_TABLE_MISSING,
  buildProgressState,
  isBackupTableMissingError,
  isMigrationAbortError,
  normalizeBackupChunk,
  rebuildEmbedLedgerAfterMigration,
  resolveMigrationVaultId
} from './embedding-migration.helpers'

type EmbeddingModelHandle = Parameters<typeof embed>[0]['model']
type NormalizedBackupChunk = ReturnType<typeof normalizeBackupChunk>

export async function* abortMigration(
  deps: EmbeddingMigrationDeps,
  total: number,
  completed: number,
  failed: number,
  statusKey: string,
  statusParams?: Record<string, string | number>
): AsyncGenerator<MigrationProgress, void, unknown> {
  yield {
    total,
    completed,
    failed,
    statusKey: RAG_MIGRATION_STATUS.aborting
  }

  try {
    const hasRollback = await deps.db.hasMigrationRollbackTable()
    if (hasRollback) {
      await deps.db.restoreRollbackSnapshot()
      if (deps.rollbackConfig && deps.config.restoreEmbeddingModelConfig) {
        await deps.config.restoreEmbeddingModelConfig(deps.rollbackConfig)
      }
    } else {
      logger.warn(
        '[EmbeddingMigration] Rollback snapshot missing during abort; skipping vector restore'
      )
    }

    if (await deps.db.hasMigrationBackupTable()) {
      await deps.db.dropMigrationBackup()
    }
    if (await deps.db.hasMigrationRollbackTable()) {
      await deps.db.dropRollbackSnapshot()
    }
  } catch (e) {
    logger.error('Failed to restore embedding migration rollback snapshot', { error: e })
  }

  await rebuildEmbedLedgerAfterMigration(deps)
  await deps.lifecycle?.markIdle()

  yield {
    total,
    completed,
    failed,
    statusKey,
    statusParams,
    aborted: true,
    rollbackApplied: true
  }
}

export function getAbortGenerator(
  deps: EmbeddingMigrationDeps,
  control: MigrationControl,
  total: number,
  completed: number,
  failed: number
): AsyncGenerator<MigrationProgress, void, unknown> | null {
  if (!control.isAborted) return null
  return abortMigration(deps, total, completed, failed, RAG_MIGRATION_STATUS.cancelled)
}

async function persistMigratedChunk(
  deps: EmbeddingMigrationDeps,
  chunk: NormalizedBackupChunk,
  vaultId: string,
  embedding: number[],
  modelId: string
): Promise<void> {
  await deps.db.insertEmbedding({
    id: chunk.embeddingId,
    sourceType: chunk.sourceType,
    sourceId: chunk.sourceId,
    groupId: chunk.groupId,
    vaultId,
    chunkIndex: chunk.chunkIndex,
    chunkText: chunk.chunkText,
    metadataJson: chunk.metadataJson,
    embedding,
    modelId,
    sourceCreatedAt: chunk.sourceCreatedAt
  })

  if (!(await deps.db.hasMigrationBackupTable())) {
    throw new Error(BACKUP_TABLE_MISSING)
  }
  await deps.db.markBackupChunkMigrated(chunk.embeddingId)
}

export async function* reEmbedFromBackup(
  deps: EmbeddingMigrationDeps,
  aiModel: EmbeddingModelHandle,
  modelId: string,
  total: number,
  control: MigrationControl
): AsyncGenerator<MigrationProgress, void, unknown> {
  yield { total, completed: 0, statusKey: RAG_MIGRATION_STATUS.reembedding }

  let completed = 0
  let failed = 0
  let consecutiveFailures = 0
  const batchUnsupportedByKey = new Map<string, boolean>()
  const taskTypeUnsupportedByKey = new Map<string, boolean>()
  const providerId = deps.config.getGlobalEmbeddingProviderId()
  const batchKey = makeBatchSupportKey(providerId, modelId)
  const docProviderOptions = buildEmbeddingProviderOptions(
    'RETRIEVAL_DOCUMENT',
    providerId,
    modelId
  )

  while (true) {
    if (control.isAborted) {
      yield* abortMigration(deps, total, completed, failed, RAG_MIGRATION_STATUS.cancelled)
      return
    }

    if (!(await deps.db.hasMigrationBackupTable())) {
      logger.error('[EmbeddingMigration] Backup table disappeared during re-embedding')
      await deps.lifecycle?.markInterrupted()
      yield {
        total,
        completed,
        failed,
        statusKey: RAG_MIGRATION_STATUS.backupLost,
        statusParams: { completed, total }
      }
      return
    }

    const rawChunks = await deps.db.getUnmigratedBackupChunks()
    if (rawChunks.length === 0) break

    const readyItems: Array<{ chunk: NormalizedBackupChunk; vaultId: string }> = []

    for (const rawChunk of rawChunks) {
      if (control.isAborted) {
        yield* abortMigration(deps, total, completed, failed, RAG_MIGRATION_STATUS.cancelled)
        return
      }

      let chunk: NormalizedBackupChunk
      try {
        chunk = normalizeBackupChunk(rawChunk)
      } catch (e) {
        failed++
        consecutiveFailures++
        logger.error('Skipping invalid backup chunk during migration', { error: e, rawChunk })
        yield buildProgressState(total, completed, failed)
        if (consecutiveFailures >= MIGRATION_CONSECUTIVE_FAILURE_LIMIT) {
          yield* abortMigration(
            deps,
            total,
            completed,
            failed,
            RAG_MIGRATION_STATUS.abortedConsecutiveFailures,
            { limit: MIGRATION_CONSECUTIVE_FAILURE_LIMIT }
          )
          return
        }
        continue
      }

      const vaultId = resolveMigrationVaultId({
        groupId: chunk.groupId,
        sourceType: chunk.sourceType,
        sourceId: chunk.sourceId,
        vaultName: chunk.vaultName
      })

      if (!vaultId) {
        logger.warn(
          `[EmbeddingMigration] 跳过无法推断仓库归属的历史遗留分块 (id=${chunk.embeddingId}, groupId=${chunk.groupId})`
        )
        try {
          if (await deps.db.hasMigrationBackupTable()) {
            await deps.db.markBackupChunkMigrated(chunk.embeddingId)
          }
        } catch {
          // best-effort
        }
        failed++
        yield buildProgressState(total, completed, failed)
        continue
      }

      readyItems.push({ chunk, vaultId })
    }

    // 按 20 块/批（16~24 区间）执行 embedMany，不兼容或部分异常时自动降级逐块 retryEmbed
    for (let start = 0; start < readyItems.length; start += EMBED_MANY_BATCH_SIZE) {
      if (control.isAborted) {
        yield* abortMigration(deps, total, completed, failed, RAG_MIGRATION_STATUS.cancelled)
        return
      }

      const batch = readyItems.slice(start, start + EMBED_MANY_BATCH_SIZE)
      let batchVectors: number[][] | null = null

      if (batch.length > 1 && !batchUnsupportedByKey.get(batchKey)) {
        try {
          let embeddedVectors: number[][] | null = null
          await deps.retryEmbed(async () => {
            const embeddings = await embedManyWithOptionalTaskType({
              model: aiModel,
              values: batch.map((item) => item.chunk.chunkText),
              providerOptions: docProviderOptions,
              taskTypeKey: batchKey,
              taskTypeUnsupportedByKey
            })
            if (!Array.isArray(embeddings) || embeddings.length !== batch.length) {
              throw new Error('Incomplete batch embedding response during migration')
            }
            embeddedVectors = embeddings.map((vec) => normalizeEmbeddingVector(vec))
          }, `migrate batch (${batch.length} chunks)`)
          batchVectors = embeddedVectors
        } catch (e) {
          if (isMigrationAbortError(e) || control.isAborted) {
            yield* abortMigration(deps, total, completed, failed, RAG_MIGRATION_STATUS.cancelled)
            return
          }
          if (!isTransientEmbeddingError(e)) {
            batchUnsupportedByKey.set(batchKey, true)
          }
          if (!isMissingEmbedManyExportError(e)) {
            logger.warn('[EmbeddingMigration] embedMany fallback to per-chunk embed', {
              batchKey,
              batchSize: batch.length,
              error: toSafeAiErrorLogMeta(e)
            })
          }
        }
      }

      for (let i = 0; i < batch.length; i++) {
        if (control.isAborted) {
          yield* abortMigration(deps, total, completed, failed, RAG_MIGRATION_STATUS.cancelled)
          return
        }
        const { chunk, vaultId } = batch[i]!
        try {
          if (batchVectors) {
            await persistMigratedChunk(deps, chunk, vaultId, batchVectors[i]!, modelId)
          } else {
            let vector: number[] = []
            await deps.retryEmbed(async () => {
              const embedding = await embedSingleWithOptionalTaskType({
                model: aiModel,
                value: chunk.chunkText,
                providerOptions: docProviderOptions,
                taskTypeKey: batchKey,
                taskTypeUnsupportedByKey
              })
              vector = normalizeEmbeddingVector(embedding)
            }, `migrate chunk ${chunk.embeddingId}`)
            await persistMigratedChunk(deps, chunk, vaultId, vector, modelId)
          }
          completed++
          consecutiveFailures = 0
        } catch (e) {
          if (isMigrationAbortError(e) || control.isAborted) {
            yield* abortMigration(deps, total, completed, failed, RAG_MIGRATION_STATUS.cancelled)
            return
          }
          failed++
          consecutiveFailures++
          logger.error(`Migration failed for chunk ${chunk.embeddingId}`, { error: e })
          if (isBackupTableMissingError(e)) {
            yield buildProgressState(total, completed, failed)
            await deps.lifecycle?.markInterrupted()
            yield {
              total,
              completed,
              failed,
              statusKey: RAG_MIGRATION_STATUS.backupLost,
              statusParams: { completed, total }
            }
            return
          }
          if (consecutiveFailures >= MIGRATION_CONSECUTIVE_FAILURE_LIMIT) {
            yield buildProgressState(total, completed, failed)
            yield* abortMigration(
              deps,
              total,
              completed,
              failed,
              RAG_MIGRATION_STATUS.abortedConsecutiveFailures,
              { limit: MIGRATION_CONSECUTIVE_FAILURE_LIMIT }
            )
            return
          }
        }
        yield buildProgressState(total, completed, failed)
      }
    }
  }

  const [allMigrated, noStale] = await deps.db.verifyMigrationComplete(modelId)
  await rebuildEmbedLedgerAfterMigration(deps)

  if (allMigrated && noStale) {
    await deps.db.dropMigrationBackup()
    await deps.db.dropRollbackSnapshot()
    await deps.lifecycle?.markCompleted()
    yield {
      total,
      completed,
      failed,
      statusKey: RAG_MIGRATION_STATUS.complete,
      statusParams: { completed, total }
    }
  } else {
    await deps.lifecycle?.markInterrupted()
    const statusKey = !allMigrated
      ? !noStale
        ? RAG_MIGRATION_STATUS.verifyBoth
        : RAG_MIGRATION_STATUS.verifyPartial
      : RAG_MIGRATION_STATUS.verifyStale
    yield {
      total,
      completed,
      failed,
      statusKey,
      statusParams: { completed, total }
    }
  }
}
