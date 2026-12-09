import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { describe, expect, it } from 'vitest'
import { deriveLegacyVaultId } from '@baishou/shared'
import {
  GRAPH_EDGES_CREATE_SQL,
  GRAPH_INDEXES_SQL,
  GRAPH_NODE_ALIASES_CREATE_SQL,
  GRAPH_NODES_CREATE_SQL,
  MEMORY_EMBEDDINGS_CREATE_SQL,
  MEMORY_EMBEDDINGS_INDEX_SQL,
  MEMORY_EMBEDDINGS_VAULT_DIM_SOURCE_INDEX_SQL
} from '../agent-schema-compat'
import { GraphRepository } from '../repositories/graph.repository'
import { SqliteHybridSearchRepository } from '../repositories/hybrid-search.repository'
import { createSqlExecutorFromDrizzleDb } from '../sql-executor.factory'
import { readSqliteSnapshotStamp } from '../utils/vector-cosine.util'
import type { AppDatabase } from '../types'

function float32Bytes(vec: number[]): Uint8Array {
  const f32 = new Float32Array(vec)
  return new Uint8Array(f32.buffer.slice(0))
}

describe('Vector matrix cache transactional consistency & corrupt BLOB guard', () => {
  it('readSqliteSnapshotStamp detects libsql tx.close() connection resets across consecutive transactions and degrades cleanly on mocks', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-stamp-tx-'))
    const dbPath = path.join(tempDir, 'stamp.db')
    const client = createClient({ url: `file:${dbPath}` })
    try {
      await client.execute('PRAGMA journal_mode = WAL')
      await client.execute('CREATE TABLE probe (id INTEGER PRIMARY KEY, val TEXT)')

      const readStamp = () =>
        readSqliteSnapshotStamp(
          async (sqlText) =>
            Array.from((await client.execute(sqlText)).rows) as Array<Record<string, unknown>>,
          async (sqlText) => {
            await client.execute(sqlText)
          }
        )

      const s0 = await readStamp()
      const s0Repeat = await readStamp()
      expect(s0).not.toBeNull()
      expect(s0Repeat).toBe(s0)

      // 第 1 次 libsql 事务写 + tx.close()（会销毁旧连接并导致新连接 data_version/total_changes 复位）
      const tx1 = await client.transaction('write')
      await tx1.execute(`INSERT INTO probe (id, val) VALUES (1, 'v1')`)
      await tx1.commit()
      tx1.close()

      const s1 = await readStamp()
      expect(s1).not.toBeNull()
      expect(s1).not.toBe(s0)

      // 连续第 2 次 libsql 事务写 + tx.close()（防止回落为相同的默认戳）
      const tx2 = await client.transaction('write')
      await tx2.execute(`UPDATE probe SET val = 'v2' WHERE id = 1`)
      await tx2.commit()
      tx2.close()

      const s2 = await readStamp()
      expect(s2).not.toBeNull()
      expect(s2).not.toBe(s1)
      expect(s2).not.toBe(s0)

      // Mock / 不支持 temp.user_version 写回的驱动自动返回 null 降级
      expect(
        await readSqliteSnapshotStamp(
          async () => [{ user_version: 0, data_version: 1, tc: 0 }],
          async () => {}
        )
      ).toBeNull()
      expect(await readSqliteSnapshotStamp(async () => [{ ok: 1 }])).toBeNull()
    } finally {
      client.close()
      void fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
    }
  })

  it('HybridSearchVectorQuery invalidates matrix cache immediately after consecutive libsql write transactions', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-hybrid-tx-'))
    const dbPath = path.join(tempDir, 'hybrid.db')
    const client = createClient({ url: `file:${dbPath}` })
    try {
      await client.execute('PRAGMA journal_mode = WAL')
      await client.execute(MEMORY_EMBEDDINGS_CREATE_SQL)
      await client.execute(MEMORY_EMBEDDINGS_INDEX_SQL)
      await client.execute(MEMORY_EMBEDDINGS_VAULT_DIM_SOURCE_INDEX_SQL)

      const repo = new SqliteHybridSearchRepository(client)
      const vaultId = deriveLegacyVaultId('Personal')
      await repo.insertEmbedding({
        id: 'emb-1',
        sourceType: 'diary',
        sourceId: `${vaultId}#1`,
        groupId: 'diary',
        vaultId,
        chunkIndex: 0,
        chunkText: 'alpha note',
        embedding: [1, 0, 0, 0],
        modelId: 'demo-m'
      })

      // 预热缓存
      const hit0 = await repo.queryNativeVector([0, 1, 0, 0], 5, { vaultId, threshold: 0.5 })
      expect(hit0).toHaveLength(0)

      // 事务 1：插入与查询向量完全匹配的新向量
      const tx1 = await client.transaction('write')
      await tx1.execute({
        sql: `INSERT INTO memory_embeddings (
          embedding_id, source_type, source_id, group_id, vault_id,
          chunk_index, chunk_text, embedding, dimension, model_id, created_at
        ) VALUES (?, 'diary', ?, 'diary', ?, 0, 'beta note', ?, 4, 'demo-m', 100)`,
        args: ['emb-2', `${vaultId}#2`, vaultId, float32Bytes([0, 1, 0, 0])]
      })
      await tx1.commit()
      tx1.close()

      const hit1 = await repo.queryNativeVector([0, 1, 0, 0], 5, { vaultId, threshold: 0.5 })
      expect(hit1.map((h) => h.messageId)).toEqual(['emb-2'])

      // 连续事务 2：删除 emb-2 并将 emb-1 改为高匹配
      const tx2 = await client.transaction('write')
      await tx2.execute({
        sql: `DELETE FROM memory_embeddings WHERE embedding_id = ?`,
        args: ['emb-2']
      })
      await tx2.execute({
        sql: `UPDATE memory_embeddings SET embedding = ? WHERE embedding_id = ?`,
        args: [float32Bytes([0, 1, 0, 0]), 'emb-1']
      })
      await tx2.commit()
      tx2.close()

      const hit2 = await repo.queryNativeVector([0, 1, 0, 0], 5, { vaultId, threshold: 0.5 })
      expect(hit2.map((h) => h.messageId)).toEqual(['emb-1'])
    } finally {
      client.close()
      void fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
    }
  })

  it('GraphRepository.searchNodesByVector skips corrupt BLOBs, preserves zero vectors, and invalidates cache after consecutive libsql write transactions', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-graph-tx-'))
    const dbPath = path.join(tempDir, 'graph.db')
    const client = createClient({ url: `file:${dbPath}` })
    try {
      await client.execute('PRAGMA journal_mode = WAL')
      await client.execute(GRAPH_NODES_CREATE_SQL)
      await client.execute(GRAPH_NODE_ALIASES_CREATE_SQL)
      await client.execute(GRAPH_EDGES_CREATE_SQL)
      for (const idxSql of GRAPH_INDEXES_SQL) await client.execute(idxSql)

      const db = drizzle(client) as unknown as AppDatabase
      const repo = new GraphRepository(db)
      const vaultId = deriveLegacyVaultId('Personal')
      const nowSec = Math.floor(Date.now() / 1000)

      // 写入正常向量、全零向量、以及 3 字节损坏 BLOB 三个节点
      await client.execute({
        sql: `INSERT INTO graph_nodes (id, vault_id, node_type, name, name_normalized, embedding, dimension, model_id, created_at, updated_at)
              VALUES (?, ?, 'person', 'Alice', 'alice', ?, 4, 'demo-m', ?, ?)`,
        args: ['n-unit', vaultId, float32Bytes([1, 0, 0, 0]), nowSec, nowSec]
      })
      await client.execute({
        sql: `INSERT INTO graph_nodes (id, vault_id, node_type, name, name_normalized, embedding, dimension, model_id, created_at, updated_at)
              VALUES (?, ?, 'person', 'Bob', 'bob', ?, 4, 'demo-m', ?, ?)`,
        args: ['n-zero', vaultId, float32Bytes([0, 0, 0, 0]), nowSec, nowSec]
      })
      await client.execute({
        sql: `INSERT INTO graph_nodes (id, vault_id, node_type, name, name_normalized, embedding, dimension, model_id, created_at, updated_at)
              VALUES (?, ?, 'person', 'CorruptNode', 'corruptnode', ?, 4, 'demo-m', ?, ?)`,
        args: ['n-corrupt', vaultId, new Uint8Array([1, 2, 3]), nowSec, nowSec]
      })

      // 首次查（构缓存）与二次查（命中缓存）均必须跳过 n-corrupt，保留 n-unit 与 n-zero
      const res0 = await repo.searchNodesByVector(vaultId, [1, 0, 0, 0], 10)
      const res0Cached = await repo.searchNodesByVector(vaultId, [1, 0, 0, 0], 10)
      for (const res of [res0, res0Cached]) {
        expect(res.map((r) => r.id)).toEqual(['n-unit', 'n-zero'])
        expect(res[0]!.distance).toBeCloseTo(0, 5)
        expect(res[1]!.distance).toBe(1)
      }

      // 事务 1：更新 n-zero 向量使其完全匹配 [0, 1, 0, 0]
      const tx1 = await client.transaction('write')
      await tx1.execute({
        sql: `UPDATE graph_nodes SET embedding = ? WHERE id = ?`,
        args: [float32Bytes([0, 1, 0, 0]), 'n-zero']
      })
      await tx1.commit()
      tx1.close()

      const res1 = await repo.searchNodesByVector(vaultId, [0, 1, 0, 0], 10)
      expect(res1.map((r) => r.id)).toEqual(['n-zero', 'n-unit'])
      expect(res1[0]!.distance).toBeCloseTo(0, 5)

      // 连续事务 2：软删除 n-zero
      const tx2 = await client.transaction('write')
      await tx2.execute({
        sql: `UPDATE graph_nodes SET deleted_at = ? WHERE id = ?`,
        args: [nowSec + 1, 'n-zero']
      })
      await tx2.commit()
      tx2.close()

      const res2 = await repo.searchNodesByVector(vaultId, [0, 1, 0, 0], 10)
      expect(res2.map((r) => r.id)).toEqual(['n-unit'])
    } finally {
      client.close()
      void fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
    }
  })

  it('shares matrix cache & native-probe state across fresh repository instances and routes write PRAGMA via .run() on better-sqlite3-shaped desktop clients', async () => {
    const vaultId = deriveLegacyVaultId('Personal')
    let userVersion = 0
    let totalChanges = 0
    let fullTableScans = 0
    let nativeProbeCalls = 0
    const rowVec = float32Bytes([1, 0, 0, 0])

    // 精确复现桌面端 better-sqlite3 的 prepare().all() / prepare().run() 严格语义：
    // 若对 `PRAGMA temp.user_version = N` 错误调用 .all() 将直接抛 TypeError！
    const fakeBetterSqliteClient = {
      prepare(sqlText: string) {
        const trimmed = sqlText.trim()
        const upper = trimmed.toUpperCase()
        return {
          all(..._args: unknown[]) {
            if (upper.startsWith('PRAGMA') && /=\s*\S/.test(upper)) {
              throw new TypeError('This statement does not return data. Use run() instead')
            }
            if (upper === 'PRAGMA TEMP.USER_VERSION') {
              return [{ user_version: userVersion }]
            }
            if (upper === 'PRAGMA DATA_VERSION') {
              return [{ data_version: 2 }]
            }
            if (upper.includes('TOTAL_CHANGES()')) {
              return [{ tc: totalChanges }]
            }
            if (upper.includes('VEC_DISTANCE_COSINE') || upper.includes('VECTOR_TOP_K')) {
              nativeProbeCalls += 1
              throw new Error('no such function: vec_distance_cosine')
            }
            if (upper.includes('FROM MEMORY_EMBEDDINGS') && upper.includes('EMBEDDING_ID IN')) {
              return [{ embedding_id: 'e-desktop-1', chunk_text: 'Desktop parity note' }]
            }
            if (upper.includes('SELECT COUNT(*) AS CNT') && upper.includes('MEMORY_EMBEDDINGS')) {
              return [{ cnt: 1 }]
            }
            if (upper.includes('FROM MEMORY_EMBEDDINGS')) {
              fullTableScans += 1
              return [
                {
                  embedding_id: 'e-desktop-1',
                  sourceId: `${vaultId}#1`,
                  sessionId: 'diary',
                  createdAt: 1000,
                  sourceType: 'diary',
                  sortMs: 1000,
                  embedding: rowVec
                }
              ]
            }
            return []
          },
          run(..._args: unknown[]) {
            const m = /^PRAGMA\s+TEMP\.USER_VERSION\s*=\s*(\d+)/i.exec(trimmed)
            if (m) {
              userVersion = Number(m[1])
              return { changes: 0 }
            }
            totalChanges += 1
            return { changes: 1 }
          }
        }
      }
    }

    const fakeDrizzleDb = { session: { client: fakeBetterSqliteClient } }

    // 模拟桌面 rag-query.ipc.ts 每次搜索都新建 SqliteHybridSearchRepository(createSqlExecutorFromDrizzleDb(db))
    const repo1 = new SqliteHybridSearchRepository(createSqlExecutorFromDrizzleDb(fakeDrizzleDb))
    const hits1 = await repo1.queryNativeVector([1, 0, 0, 0], 5, { vaultId, threshold: 0.5 })
    expect(hits1.map((h) => h.messageId)).toEqual(['e-desktop-1'])
    expect(userVersion).toBeGreaterThan(0)
    expect(fullTableScans).toBe(1)
    const probesAfterFirst = nativeProbeCalls

    // 第二次新建全新实例：跨实例命中 WeakMap 矩阵缓存与原生探测结果（0 次新增全表扫、0 次重复失败探测）
    const repo2 = new SqliteHybridSearchRepository(createSqlExecutorFromDrizzleDb(fakeDrizzleDb))
    const hits2 = await repo2.queryNativeVector([1, 0, 0, 0], 5, { vaultId, threshold: 0.5 })
    expect(hits2.map((h) => h.messageId)).toEqual(['e-desktop-1'])
    expect(fullTableScans).toBe(1)
    expect(nativeProbeCalls).toBe(probesAfterFirst)

    // 发生写入递增 totalChanges 后，第三个新实例立刻失效重建矩阵，零脏读
    totalChanges += 1
    const repo3 = new SqliteHybridSearchRepository(createSqlExecutorFromDrizzleDb(fakeDrizzleDb))
    await repo3.queryNativeVector([1, 0, 0, 0], 5, { vaultId, threshold: 0.5 })
    expect(fullTableScans).toBe(2)
  })
})
