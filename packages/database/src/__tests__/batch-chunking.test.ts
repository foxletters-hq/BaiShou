import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { DatabaseConnectionManager } from '../connection.manager'
import {
  GRAPH_EDGES_CREATE_SQL,
  GRAPH_INDEXES_SQL,
  GRAPH_NODE_ALIASES_CREATE_SQL,
  GRAPH_NODES_CREATE_SQL
} from '../agent-schema-compat'
import { GraphRepository } from '../repositories/graph.repository'
import { SessionAggregateSync } from '../repositories/session.repository.aggregate'
import { ShadowIndexRepository } from '../repositories/shadow-index.repository'
import { ShadowIndexConnectionManager } from '../shadow-index.connection.manager'

describe('SQLite chunked IN (...) and batched write paths', () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-batch-chunk-'))
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  })

  it('ShadowIndexRepository chunks >450 date lookups, batchUpdateFileStats, and deleteByIds', async () => {
    const manager = new ShadowIndexConnectionManager()
    await manager.connect(tempDir)
    try {
      const repo = new ShadowIndexRepository(manager.getDb(), 'vlt_perf_test')
      const payloads = Array.from({ length: 420 }, (_, i) => {
        const year = 2020 + Math.floor(i / 365)
        const dayOfYear = (i % 365) + 1
        const d = new Date(Date.UTC(year, 0, dayOfYear))
        const dateStr = d.toISOString().slice(0, 10)
        return {
          date: dateStr,
          createdAt: `${dateStr}T00:00:00.000Z`,
          updatedAt: `${dateStr}T00:00:00.000Z`,
          contentHash: `hash-${i}`,
          isFavorite: i % 5 === 0,
          hasMedia: false,
          rawContent: `Synthetic journal entry ${i}`,
          tags: 'perf',
          filePath: `journals/${dateStr}.md`
        }
      })

      const ids = await repo.batchUpsert(payloads)
      expect(ids).toHaveLength(420)

      const queryDates = [
        ...payloads.map((p) => p.date),
        ...Array.from({ length: 120 }, (_, i) => `1999-01-${String((i % 28) + 1).padStart(2, '0')}`)
      ]
      const hashes = await repo.getHashesByDates(queryDates)
      expect(hashes.size).toBe(420)

      await repo.batchUpdateFileStats(
        payloads.slice(0, 50).map((p, idx) => ({
          dateIso: p.date,
          fileMtimeMs: 1_700_000_000_000 + idx,
          fileSize: 256 + idx
        }))
      )
      const updatedHashes = await repo.getHashesByDates(payloads.slice(0, 5).map((p) => p.date))
      expect(updatedHashes.get(payloads[0]!.date)?.fileSize).toBe(256)

      await repo.deleteByIds(ids.slice(0, 400))
      expect(await repo.count()).toBe(20)
    } finally {
      await manager.disconnect()
    }
  })

  it('SessionAggregateSync batches >200 messages and >400 parts into multi-row statements', async () => {
    const batchMock = vi.fn().mockResolvedValue(undefined)
    const sync = new SessionAggregateSync({
      $client: { batch: batchMock }
    } as never)

    const messages = Array.from({ length: 450 }, (_, i) => ({
      id: `m-${i}`,
      sessionId: 's-batch',
      role: i % 2 === 0 ? 'user' : 'assistant',
      isSummary: false,
      orderIndex: i,
      createdAt: 1_700_000_000_000 + i * 1000,
      parts: [
        {
          id: `p-${i}-a`,
          type: 'text',
          content: `msg ${i} a`,
          orderIndex: 0
        },
        {
          id: `p-${i}-b`,
          type: 'text',
          content: `msg ${i} b`,
          orderIndex: 1
        }
      ]
    }))

    await sync.upsertAggregate({
      session: {
        id: 's-batch',
        vaultId: 'vlt_batch',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_500_000
      },
      messages
    })

    const stmts: Array<{ sql: string; args: unknown[] }> = batchMock.mock.calls[0]?.[0] ?? []
    const msgInserts = stmts.filter((s) => s.sql.startsWith('INSERT OR IGNORE INTO agent_messages'))
    const partInserts = stmts.filter((s) => s.sql.startsWith('INSERT OR IGNORE INTO agent_parts'))

    // 450 messages @ 200/batch = 3 statements; 900 parts @ 200/batch = 5 statements
    expect(msgInserts).toHaveLength(3)
    expect(partInserts).toHaveLength(5)
  })

  it('GraphRepository batches softDeleteNodesBatch and supersedeEdgesBySourceRef', async () => {
    const manager = new DatabaseConnectionManager()
    await manager.connect(path.join(tempDir, 'graph-batch.db'))
    try {
      const client = (manager as unknown as { _sqliteDb: { execute: (s: string) => Promise<any> } })
        ._sqliteDb
      await client.execute(GRAPH_NODES_CREATE_SQL)
      await client.execute(GRAPH_NODE_ALIASES_CREATE_SQL)
      await client.execute(GRAPH_EDGES_CREATE_SQL)
      for (const ddl of GRAPH_INDEXES_SQL) {
        await client.execute(ddl)
      }

      const repo = new GraphRepository(manager.getDb())
      for (let i = 0; i < 6; i++) {
        await repo.upsertNode({
          id: `n-${i}`,
          vaultId: 'vlt_g',
          nodeType: 'concept',
          name: `Concept ${i}`,
          forceId: true
        })
      }
      for (let i = 0; i < 4; i++) {
        await repo.upsertEdge({
          id: `e-${i}`,
          vaultId: 'vlt_g',
          fromId: `n-${i}`,
          toId: `n-${i + 1}`,
          edgeType: 'related_to',
          sourceRef: 'diary:2026-01-01',
          shardMonth: '2026-01',
          origin: i === 0 ? 'user' : 'ai'
        })
      }

      await repo.supersedeEdgesBySourceRef('vlt_g', 'diary:2026-01-01', { keepUserOrigin: true })
      expect((await repo.getEdgeById('e-0', 'vlt_g'))?.isCurrent).toBe(true)
      expect((await repo.getEdgeById('e-1', 'vlt_g'))?.isCurrent).toBe(false)
      expect((await repo.getEdgeById('e-2', 'vlt_g'))?.isCurrent).toBe(false)

      await repo.softDeleteNodesBatch(['n-3', 'n-4', 'n-5'])
      expect(await repo.countLiveNodes('vlt_g')).toBe(3)
    } finally {
      await manager.disconnect()
    }
  })
})
