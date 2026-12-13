import { eq, sql, and, gte, lt } from 'drizzle-orm'
import { shadowJournalIndexTable } from '../schema/shadow-index'
import type { AppDatabase } from '../types'
import type { UpsertShadowIndexPayload } from './shadow-index.repository.types'
import { buildJournalFtsContent, segmentChinese } from './shadow-index.repository.text'
import {
  deleteAllShadowForVaultAtomic,
  deleteAllShadowRecordsAtomic,
  deleteShadowByIdsAtomic
} from './shadow-index.repository.delete'
import {
  detectSqliteDriver,
  loadIdPathMaps,
  loadIdPathMapsForSingle,
  normalizeShadowFilePath,
  syncFtsRowAsync,
  upsertOne,
  upsertOneSync,
  type UpsertDb
} from './shadow-index.repository.upsert-helpers'
import {
  extractLibsqlBatchClient,
  tryBatchUpsertViaLibsqlBatch
} from './shadow-index.repository.libsql-batch'

export { normalizeShadowFilePath }

export type ShadowFileStatPatch = {
  dateStr?: string
  dateIso?: string
  fileMtimeMs: number | null
  fileSize: number | null
  filePath?: string
}

type ShadowWriteLockPriority = 'high' | 'low'

export class ShadowIndexUpsertOps {
  private static isWriteLocked = false
  private static readonly highWriteWaiters: Array<() => void> = []
  private static readonly lowWriteWaiters: Array<() => void> = []
  private static readonly idleWaiters: Array<() => void> = []
  /** 进行中的跨分块后台写任务计数：分块间释放锁时仍未 idle，避免 waitForIdle 在切库时提前放行 */
  private static activeChunkedOps = 0

  private static notifyIdleIfDrained(): void {
    if (
      ShadowIndexUpsertOps.isWriteLocked ||
      ShadowIndexUpsertOps.highWriteWaiters.length > 0 ||
      ShadowIndexUpsertOps.lowWriteWaiters.length > 0 ||
      ShadowIndexUpsertOps.activeChunkedOps > 0
    ) {
      return
    }
    if (ShadowIndexUpsertOps.idleWaiters.length > 0) {
      const waiters = ShadowIndexUpsertOps.idleWaiters.splice(
        0,
        ShadowIndexUpsertOps.idleWaiters.length
      )
      for (const resolve of waiters) {
        resolve()
      }
    }
  }

  private static acquireWriteLock(priority: ShadowWriteLockPriority): Promise<void> {
    if (!ShadowIndexUpsertOps.isWriteLocked) {
      ShadowIndexUpsertOps.isWriteLocked = true
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      if (priority === 'low') {
        ShadowIndexUpsertOps.lowWriteWaiters.push(resolve)
      } else {
        ShadowIndexUpsertOps.highWriteWaiters.push(resolve)
      }
    })
  }

  private static releaseWriteLock(): void {
    const next =
      ShadowIndexUpsertOps.highWriteWaiters.shift() ?? ShadowIndexUpsertOps.lowWriteWaiters.shift()
    if (next) {
      next()
      return
    }
    ShadowIndexUpsertOps.isWriteLocked = false
    ShadowIndexUpsertOps.notifyIdleIfDrained()
  }

  /** 等待进行中的影子索引写入与分块回填全部结束（Vault 切换 disconnect 前调用） */
  static async waitForIdle(): Promise<void> {
    while (
      ShadowIndexUpsertOps.isWriteLocked ||
      ShadowIndexUpsertOps.highWriteWaiters.length > 0 ||
      ShadowIndexUpsertOps.lowWriteWaiters.length > 0 ||
      ShadowIndexUpsertOps.activeChunkedOps > 0
    ) {
      await new Promise<void>((resolve) => {
        ShadowIndexUpsertOps.idleWaiters.push(resolve)
      })
    }
  }

  constructor(
    private readonly database: AppDatabase,
    private readonly vaultId: string
  ) {}

  private resolveVaultId(payload: UpsertShadowIndexPayload): string {
    return payload.vaultId ?? this.vaultId
  }

  private async withWriteLock<T>(
    fn: () => Promise<T>,
    priority: ShadowWriteLockPriority = 'high'
  ): Promise<T> {
    await ShadowIndexUpsertOps.acquireWriteLock(priority)
    try {
      return await fn()
    } finally {
      ShadowIndexUpsertOps.releaseWriteLock()
    }
  }

  async upsert(payload: UpsertShadowIndexPayload): Promise<number> {
    return this.withWriteLock(async () => {
      const vaultId = this.resolveVaultId(payload)
      const maps = await loadIdPathMapsForSingle(this.database, vaultId, payload)
      const driver = detectSqliteDriver(this.database)

      if (
        (driver === 'better-sqlite' || driver === 'expo-sync') &&
        typeof this.database.transaction === 'function'
      ) {
        let assignedId = 0
        await this.database.transaction(async (tx) => {
          const syncTx = tx as UpsertDb & { run: (query: ReturnType<typeof sql>) => void }
          assignedId = upsertOneSync(syncTx, payload, vaultId, maps)
          syncTx.run(sql`DELETE FROM journals_fts WHERE rowid = ${assignedId}`)
          syncTx.run(
            sql`INSERT INTO journals_fts(rowid, content, tags) VALUES(${assignedId}, ${segmentChinese(buildJournalFtsContent(payload.title, payload.rawContent))}, ${segmentChinese(payload.tags)})`
          )
        })
        return assignedId
      }

      const batchClient = extractLibsqlBatchClient(this.database)
      if (batchClient) {
        const fastRowIds = await tryBatchUpsertViaLibsqlBatch(
          batchClient,
          [payload],
          vaultId,
          () => vaultId,
          maps
        )
        if (fastRowIds && fastRowIds[0] != null) {
          return fastRowIds[0]
        }
      }

      if (typeof this.database.transaction === 'function') {
        return await this.database.transaction(async (tx) => {
          const rowId = await upsertOne(tx, payload, vaultId, maps)
          await tx.run(sql`DELETE FROM journals_fts WHERE rowid = ${rowId}`)
          await tx.run(
            sql`INSERT INTO journals_fts(rowid, content, tags) VALUES(${rowId}, ${segmentChinese(buildJournalFtsContent(payload.title, payload.rawContent))}, ${segmentChinese(payload.tags)})`
          )
          return rowId
        })
      }

      const rowId = await upsertOne(this.database, payload, vaultId, maps)
      await syncFtsRowAsync(
        this.database,
        rowId,
        payload.rawContent,
        payload.tags,
        '[ShadowIndex] FTS 同步失败 (非阻塞)',
        payload.title
      )
      return rowId
    }, 'high')
  }

  async batchUpsert(payloads: UpsertShadowIndexPayload[]): Promise<number[]> {
    if (payloads.length === 0) return []

    return this.withWriteLock(async () => {
      const maps = await loadIdPathMaps(this.database, this.vaultId, payloads)
      const rowIds: number[] = []
      const driver = detectSqliteDriver(this.database)

      if (driver === 'better-sqlite' || driver === 'expo-sync') {
        await this.database.transaction(async (tx) => {
          const syncTx = tx as UpsertDb & { run: (query: ReturnType<typeof sql>) => void }
          for (const payload of payloads) {
            const itemVault = this.resolveVaultId(payload)
            const rowId = upsertOneSync(syncTx, payload, itemVault, maps)
            rowIds.push(rowId)
            syncTx.run(sql`DELETE FROM journals_fts WHERE rowid = ${rowId}`)
            syncTx.run(
              sql`INSERT INTO journals_fts(rowid, content, tags) VALUES(${rowId}, ${segmentChinese(buildJournalFtsContent(payload.title, payload.rawContent))}, ${segmentChinese(payload.tags)})`
            )
          }
        })
      } else {
        const batchClient = extractLibsqlBatchClient(this.database)
        const fastRowIds = batchClient
          ? await tryBatchUpsertViaLibsqlBatch(
              batchClient,
              payloads,
              this.vaultId,
              (p) => this.resolveVaultId(p),
              maps
            )
          : null

        if (fastRowIds) {
          rowIds.push(...fastRowIds)
        } else {
          await this.database.transaction(async (tx) => {
            for (const payload of payloads) {
              const itemVault = this.resolveVaultId(payload)
              const rowId = await upsertOne(tx, payload, itemVault, maps)
              rowIds.push(rowId)
              await tx.run(sql`DELETE FROM journals_fts WHERE rowid = ${rowId}`)
              await tx.run(
                sql`INSERT INTO journals_fts(rowid, content, tags) VALUES(${rowId}, ${segmentChinese(buildJournalFtsContent(payload.title, payload.rawContent))}, ${segmentChinese(payload.tags)})`
              )
            }
          })
        }
      }

      return rowIds
    })
  }

  async updateFileStat(
    dateStr: string,
    fileMtimeMs: number | null,
    fileSize: number | null,
    filePath?: string
  ): Promise<void> {
    if (!dateStr) return
    await this.batchUpdateFileStats([{ dateStr, fileMtimeMs, fileSize, filePath }])
  }

  /**
   * 单次事务内批量回写 mtime/size/filePath 指纹，避免扫描未改动日记时逐行 autocommit fsync。
   */
  async batchUpdateFileStats(updates: ShadowFileStatPatch[]): Promise<void> {
    const valid = updates.filter((u) => Boolean(u.dateStr || u.dateIso))
    if (valid.length === 0) return

    return this.withWriteLock(async () => {
      const prepared = valid
        .map((u) => {
          const dateStr = (u.dateStr ?? u.dateIso ?? '').trim()
          if (!dateStr) return null
          const patch: {
            fileMtimeMs?: number | null
            fileSize?: number | null
            filePath?: string
          } = {}
          if (u.fileMtimeMs != null) patch.fileMtimeMs = u.fileMtimeMs
          if (u.fileSize != null) patch.fileSize = u.fileSize
          if (u.filePath != null && u.filePath.trim() !== '') {
            patch.filePath = normalizeShadowFilePath(u.filePath)
          }
          return Object.keys(patch).length > 0 ? { dateStr, patch } : null
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
      if (prepared.length === 0) return

      const driver = detectSqliteDriver(this.database)
      if (
        (driver === 'better-sqlite' || driver === 'expo-sync') &&
        typeof this.database.transaction === 'function'
      ) {
        await this.database.transaction(async (tx) => {
          const syncTx = tx as any
          for (const item of prepared) {
            syncTx
              .update(shadowJournalIndexTable)
              .set(item.patch)
              .where(
                and(
                  eq(shadowJournalIndexTable.vaultId, this.vaultId),
                  gte(shadowJournalIndexTable.date, item.dateStr),
                  lt(shadowJournalIndexTable.date, `${item.dateStr}\uffff`)
                )
              )
              .run()
          }
        })
        return
      }

      if (typeof this.database.transaction === 'function') {
        await this.database.transaction(async (tx) => {
          for (const item of prepared) {
            await tx
              .update(shadowJournalIndexTable)
              .set(item.patch)
              .where(
                and(
                  eq(shadowJournalIndexTable.vaultId, this.vaultId),
                  gte(shadowJournalIndexTable.date, item.dateStr),
                  lt(shadowJournalIndexTable.date, `${item.dateStr}\uffff`)
                )
              )
          }
        })
        return
      }

      for (const item of prepared) {
        await this.database
          .update(shadowJournalIndexTable)
          .set(item.patch)
          .where(
            and(
              eq(shadowJournalIndexTable.vaultId, this.vaultId),
              gte(shadowJournalIndexTable.date, item.dateStr),
              lt(shadowJournalIndexTable.date, `${item.dateStr}\uffff`)
            )
          )
      }
    }, 'low')
  }

  /** 批量回填 journals_index.embed_content_hash（旧库升级一次性回填，避免每次冷启动重算正文 SHA-256） */
  async updateEmbedContentHashes(
    entries: Array<{ id: number; embedContentHash: string }>
  ): Promise<void> {
    const valid = entries.filter((item) => item.embedContentHash.trim().length > 0)
    if (valid.length === 0) return

    const driver = detectSqliteDriver(this.database)
    const CHUNK = 200
    ShadowIndexUpsertOps.activeChunkedOps += 1
    try {
      for (let i = 0; i < valid.length; i += CHUNK) {
        const chunk = valid.slice(i, i + CHUNK)
        await this.withWriteLock(async () => {
          if (driver === 'better-sqlite' || driver === 'expo-sync') {
            await this.database.transaction(async (tx) => {
              const syncTx = tx as any
              for (const item of chunk) {
                syncTx
                  .update(shadowJournalIndexTable)
                  .set({ embedContentHash: item.embedContentHash })
                  .where(
                    and(
                      eq(shadowJournalIndexTable.vaultId, this.vaultId),
                      eq(shadowJournalIndexTable.id, item.id)
                    )
                  )
                  .run()
              }
            })
          } else {
            await this.database.transaction(async (tx) => {
              for (const item of chunk) {
                await tx
                  .update(shadowJournalIndexTable)
                  .set({ embedContentHash: item.embedContentHash })
                  .where(
                    and(
                      eq(shadowJournalIndexTable.vaultId, this.vaultId),
                      eq(shadowJournalIndexTable.id, item.id)
                    )
                  )
              }
            })
          }
        }, 'low')
        // 块间在锁外让出事件循环，让前台 upsert/delete 可立即抢占写入锁
        if (i + CHUNK < valid.length) {
          await new Promise((resolve) => setTimeout(resolve, 0))
        }
      }
    } finally {
      ShadowIndexUpsertOps.activeChunkedOps -= 1
      ShadowIndexUpsertOps.notifyIdleIfDrained()
    }
  }

  async deleteById(id: number): Promise<void> {
    await this.deleteByIds([id])
  }

  /** 批量清退指定 ID 的影子索引与 FTS 行（单事务原子提交，按 350 分块，受写锁保护） */
  async deleteByIds(ids: number[]): Promise<void> {
    const uniqueIds = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))]
    if (uniqueIds.length === 0) return

    return this.withWriteLock(async () => {
      await deleteShadowByIdsAtomic(this.database, this.vaultId, uniqueIds)
    })
  }

  async deleteAllForVault(vaultId?: string): Promise<void> {
    return this.withWriteLock(async () => {
      await deleteAllShadowForVaultAtomic(this.database, vaultId ?? this.vaultId)
    }, 'high')
  }

  async deleteAllRecords(): Promise<void> {
    return this.withWriteLock(async () => {
      await deleteAllShadowRecordsAtomic(this.database)
    })
  }
}
