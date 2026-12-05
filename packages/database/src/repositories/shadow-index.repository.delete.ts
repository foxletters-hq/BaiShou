import { and, eq, inArray, sql } from 'drizzle-orm'
import { shadowJournalIndexTable } from '../schema/shadow-index'
import type { AppDatabase } from '../types'
import { detectSqliteDriver, type UpsertDb } from './shadow-index.repository.upsert-helpers'

const SHADOW_SQL_IN_CHUNK = 350

/** 单事务批量删除指定 ID 的 journals_index 与 journals_fts 行（按 350 分块） */
export async function deleteShadowByIdsAtomic(
  database: AppDatabase,
  vaultId: string,
  uniqueIds: readonly number[]
): Promise<void> {
  if (uniqueIds.length === 0) return
  const driver = detectSqliteDriver(database)

  if (
    (driver === 'better-sqlite' || driver === 'expo-sync') &&
    typeof database.transaction === 'function'
  ) {
    await database.transaction(async (tx) => {
      const syncTx = tx as UpsertDb & {
        delete: AppDatabase['delete']
        run: (query: ReturnType<typeof sql>) => void
      }
      for (let i = 0; i < uniqueIds.length; i += SHADOW_SQL_IN_CHUNK) {
        const chunk = uniqueIds.slice(i, i + SHADOW_SQL_IN_CHUNK)
        const deleted = (
          syncTx
            .delete(shadowJournalIndexTable)
            .where(
              and(
                inArray(shadowJournalIndexTable.id, chunk),
                eq(shadowJournalIndexTable.vaultId, vaultId)
              )
            )
            .returning({ id: shadowJournalIndexTable.id }) as unknown as {
            all: () => Array<{ id: number }>
          }
        ).all()
        if (deleted.length > 0) {
          syncTx.run(
            sql`DELETE FROM journals_fts WHERE rowid IN (${sql.join(
              deleted.map((r) => sql`${r.id}`),
              sql`, `
            )})`
          )
        }
      }
    })
    return
  }

  if (typeof database.transaction === 'function') {
    await database.transaction(async (tx) => {
      for (let i = 0; i < uniqueIds.length; i += SHADOW_SQL_IN_CHUNK) {
        const chunk = uniqueIds.slice(i, i + SHADOW_SQL_IN_CHUNK)
        const deleted = await tx
          .delete(shadowJournalIndexTable)
          .where(
            and(
              inArray(shadowJournalIndexTable.id, chunk),
              eq(shadowJournalIndexTable.vaultId, vaultId)
            )
          )
          .returning({ id: shadowJournalIndexTable.id })
        if (deleted.length > 0) {
          await tx.run(
            sql`DELETE FROM journals_fts WHERE rowid IN (${sql.join(
              deleted.map((r) => sql`${r.id}`),
              sql`, `
            )})`
          )
        }
      }
    })
    return
  }

  const deletedIds: number[] = []
  for (let i = 0; i < uniqueIds.length; i += SHADOW_SQL_IN_CHUNK) {
    const chunk = uniqueIds.slice(i, i + SHADOW_SQL_IN_CHUNK)
    const deleted = await database
      .delete(shadowJournalIndexTable)
      .where(
        and(
          inArray(shadowJournalIndexTable.id, chunk),
          eq(shadowJournalIndexTable.vaultId, vaultId)
        )
      )
      .returning({ id: shadowJournalIndexTable.id })
    for (const row of deleted) {
      deletedIds.push(row.id)
    }
  }
  for (let i = 0; i < deletedIds.length; i += SHADOW_SQL_IN_CHUNK) {
    const chunk = deletedIds.slice(i, i + SHADOW_SQL_IN_CHUNK)
    await database.run(
      sql`DELETE FROM journals_fts WHERE rowid IN (${sql.join(
        chunk.map((id) => sql`${id}`),
        sql`, `
      )})`
    )
  }
}

/** 单事务清空指定 Vault 的 journals_index 与 journals_fts */
export async function deleteAllShadowForVaultAtomic(
  database: AppDatabase,
  targetVault: string
): Promise<void> {
  const rows = await database
    .select({ id: shadowJournalIndexTable.id })
    .from(shadowJournalIndexTable)
    .where(eq(shadowJournalIndexTable.vaultId, targetVault))
  if (rows.length === 0) return

  const ids = rows.map((r) => r.id)
  const driver = detectSqliteDriver(database)

  if (
    (driver === 'better-sqlite' || driver === 'expo-sync') &&
    typeof database.transaction === 'function'
  ) {
    await database.transaction(async (tx) => {
      const syncTx = tx as UpsertDb & {
        delete: AppDatabase['delete']
        run: (query: ReturnType<typeof sql>) => void
      }
      ;(
        syncTx
          .delete(shadowJournalIndexTable)
          .where(eq(shadowJournalIndexTable.vaultId, targetVault)) as unknown as { run: () => void }
      ).run()
      for (let i = 0; i < ids.length; i += SHADOW_SQL_IN_CHUNK) {
        const chunk = ids.slice(i, i + SHADOW_SQL_IN_CHUNK)
        syncTx.run(
          sql`DELETE FROM journals_fts WHERE rowid IN (${sql.join(
            chunk.map((id) => sql`${id}`),
            sql`, `
          )})`
        )
      }
    })
    return
  }

  if (typeof database.transaction === 'function') {
    await database.transaction(async (tx) => {
      await tx
        .delete(shadowJournalIndexTable)
        .where(eq(shadowJournalIndexTable.vaultId, targetVault))
      for (let i = 0; i < ids.length; i += SHADOW_SQL_IN_CHUNK) {
        const chunk = ids.slice(i, i + SHADOW_SQL_IN_CHUNK)
        await tx.run(
          sql`DELETE FROM journals_fts WHERE rowid IN (${sql.join(
            chunk.map((id) => sql`${id}`),
            sql`, `
          )})`
        )
      }
    })
    return
  }

  await database
    .delete(shadowJournalIndexTable)
    .where(eq(shadowJournalIndexTable.vaultId, targetVault))
  for (let i = 0; i < ids.length; i += SHADOW_SQL_IN_CHUNK) {
    const chunk = ids.slice(i, i + SHADOW_SQL_IN_CHUNK)
    await database.run(
      sql`DELETE FROM journals_fts WHERE rowid IN (${sql.join(
        chunk.map((id) => sql`${id}`),
        sql`, `
      )})`
    )
  }
}

/** 单事务清空全库 journals_index 与 journals_fts */
export async function deleteAllShadowRecordsAtomic(database: AppDatabase): Promise<void> {
  const driver = detectSqliteDriver(database)
  if (
    (driver === 'better-sqlite' || driver === 'expo-sync') &&
    typeof database.transaction === 'function'
  ) {
    await database.transaction(async (tx) => {
      const syncTx = tx as UpsertDb & {
        delete: AppDatabase['delete']
        run: (query: ReturnType<typeof sql>) => void
      }
      ;(syncTx.delete(shadowJournalIndexTable) as unknown as { run: () => void }).run()
      syncTx.run(sql`DELETE FROM journals_fts`)
    })
    return
  }

  if (typeof database.transaction === 'function') {
    await database.transaction(async (tx) => {
      await tx.delete(shadowJournalIndexTable)
      await tx.run(sql`DELETE FROM journals_fts`)
    })
    return
  }

  await database.delete(shadowJournalIndexTable)
  await database.run(sql`DELETE FROM journals_fts`)
}
