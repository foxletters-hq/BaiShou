import * as fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import { drizzle } from 'drizzle-orm/libsql'
import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import { SessionRepository, SnapshotRepository } from '@baishou/database'
import { deriveLegacyVaultId } from '@baishou/shared'
import { NodeFileSystem } from '../../fs/node-file-system'
import type { IStoragePathService } from '../../vault/storage-path.types'
import { SessionDiskPersistenceService } from '../session-disk-persistence.service'
import { SessionFileService } from '../session-file.service'

const dbRequire = createRequire(new URL('../../../../database/package.json', import.meta.url))
const { createClient } = dbRequire('@libsql/client') as {
  createClient: (config: { url: string }) => {
    execute: (stmt: string | { sql: string; args?: unknown[] }) => Promise<{ rows: unknown[] }>
    batch: (stmts: Array<{ sql: string; args?: unknown[] }>) => Promise<unknown>
    close: () => void
  }
}

const VAULT_NAME = 'Personal'
const VAULT_ID = deriveLegacyVaultId(VAULT_NAME)

async function createSqliteSchema(client: ReturnType<typeof createClient>): Promise<void> {
  // 测试临时库关闭物理 fsync 刷盘（保留真实文件持久化与重连语义），避免 200 轮 fast-check 在 Windows 上耗时百秒
  await client.execute('PRAGMA journal_mode = WAL')
  await client.execute('PRAGMA synchronous = OFF')
  await client.execute(`
    CREATE TABLE agent_sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '新对话',
      vault_id TEXT NOT NULL,
      assistant_id TEXT,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      system_prompt TEXT,
      mounted_notebook_ids TEXT NOT NULL DEFAULT '',
      instruction_state TEXT,
      provider_id TEXT NOT NULL DEFAULT 'openai',
      model_id TEXT NOT NULL DEFAULT 'gpt-4o',
      total_input_tokens INTEGER NOT NULL DEFAULT 0,
      total_output_tokens INTEGER NOT NULL DEFAULT 0,
      total_cache_read_input_tokens INTEGER NOT NULL DEFAULT 0,
      total_cache_write_input_tokens INTEGER NOT NULL DEFAULT 0,
      total_cost_micros INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `)
  await client.execute(`
    CREATE TABLE agent_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      is_summary INTEGER NOT NULL DEFAULT 0,
      ask_id TEXT,
      provider_id TEXT,
      model_id TEXT,
      order_index INTEGER NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      cache_read_input_tokens INTEGER,
      cache_write_input_tokens INTEGER,
      cost_micros INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `)
  await client.execute(
    'CREATE INDEX idx_agent_messages_session_order ON agent_messages(session_id, order_index)'
  )
  await client.execute(`
    CREATE TABLE agent_parts (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES agent_messages(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      type TEXT NOT NULL,
      data TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `)
  await client.execute('CREATE INDEX idx_agent_parts_message_id ON agent_parts(message_id)')
  await client.execute('CREATE INDEX idx_agent_parts_session_id ON agent_parts(session_id)')
  await client.execute(`
    CREATE TABLE compression_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      summary_text TEXT NOT NULL,
      covered_up_to_message_id TEXT NOT NULL,
      tail_start_message_id TEXT,
      message_count INTEGER NOT NULL,
      token_count INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `)
}

function makePathProvider(tmpRoot: string): IStoragePathService {
  const vaultDir = path.join(tmpRoot, VAULT_NAME)
  return {
    getStorageRoot: async () => tmpRoot,
    getActiveVaultPath: async () => vaultDir,
    getVaultDirectory: async (name: string) => path.join(tmpRoot, name),
    getJournalsBaseDirectory: async () => path.join(vaultDir, 'Journals'),
    getSummariesBaseDirectory: async () => path.join(vaultDir, 'Summaries'),
    getSessionsBaseDirectory: async () => path.join(vaultDir, 'Sessions'),
    getAssistantsBaseDirectory: async () => path.join(vaultDir, 'Assistants'),
    getSettingsBaseDirectory: async () => path.join(vaultDir, '.baishou', 'settings'),
    getAttachmentsBaseDirectory: async () => path.join(vaultDir, 'Attachments')
  } as unknown as IStoragePathService
}

interface NormalizedMsgView {
  id: string
  role: string
  orderIndex: number
  parts: Array<{ id: string; type: string; data: unknown }>
}

function normalizeAggregateMessages(
  aggregate: Record<string, unknown> | null
): NormalizedMsgView[] {
  if (!aggregate || !Array.isArray(aggregate.messages)) return []
  return (aggregate.messages as Array<Record<string, unknown>>).map((m) => ({
    id: String(m.id),
    role: String(m.role),
    orderIndex: Number(m.orderIndex ?? m.order_index),
    parts: (Array.isArray(m.parts) ? (m.parts as Array<Record<string, unknown>>) : []).map((p) => ({
      id: String(p.id),
      type: String(p.type),
      data: typeof p.data === 'string' ? JSON.parse(p.data) : p.data
    }))
  }))
}

type ShardOp =
  | { type: 'appendBurst'; count: number; orderStep: 1 | 2; textTag: string }
  | { type: 'replaceHotTail'; passOrderIndex: boolean; newText: string }
  | {
      type: 'editColdShard1'
      method: 'replaceWithOrder' | 'replaceWithoutOrder' | 'updateText'
      idxInShard: number
      newText: string
    }
  | { type: 'deleteOne'; fromCold: boolean }
  | { type: 'coldStartRestart' }
  | { type: 'addSnapshot'; summary: string }
  | { type: 'flush' }

const shardOpArb: fc.Arbitrary<ShardOp> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      type: fc.constant('appendBurst' as const),
      count: fc.integer({ min: 1, max: 6 }),
      orderStep: fc.constantFrom<1 | 2>(1, 2),
      textTag: fc.constantFrom('普通中文', 'Emoji 🎉🦊', 'tool-out', 'alpha')
    })
  },
  {
    weight: 3,
    arbitrary: fc.record({
      type: fc.constant('replaceHotTail' as const),
      passOrderIndex: fc.boolean(),
      newText: fc.constantFrom('流式增量尾块', 'hot-edit-🎉', 'updated reply')
    })
  },
  {
    weight: 2,
    arbitrary: fc.record({
      type: fc.constant('editColdShard1' as const),
      method: fc.constantFrom<'replaceWithOrder' | 'replaceWithoutOrder' | 'updateText'>(
        'replaceWithOrder',
        'replaceWithoutOrder',
        'updateText'
      ),
      idxInShard: fc.integer({ min: 0, max: 3 }),
      newText: fc.constantFrom('改写第1冷分片', 'sameLen12345', 'cold-🦊-edit')
    })
  },
  {
    weight: 1,
    arbitrary: fc.record({
      type: fc.constant('deleteOne' as const),
      fromCold: fc.boolean()
    })
  },
  {
    weight: 2,
    arbitrary: fc.record({
      type: fc.constant('coldStartRestart' as const)
    })
  },
  {
    weight: 1,
    arbitrary: fc.record({
      type: fc.constant('addSnapshot' as const),
      summary: fc.constantFrom('摘要段A', '摘要段B 🎉')
    })
  },
  {
    weight: 3,
    arbitrary: fc.record({
      type: fc.constant('flush' as const)
    })
  }
)

describe('session.repository.range + SessionDiskPersistenceService cold-shard fast-check', () => {
  it('maintains 100% rehydrated disk-vs-SQLite equivalence across 200 random multi-shard append, hot-tail stream, cold-shard-1 edit, delete, and cold-start epoch=0 restart sequences', async () => {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-fc-cold-'))
    const dbPath = path.join(tmpBase, 'shared-fc-agent.db')
    let client = createClient({ url: `file:${dbPath}` })
    await createSqliteSchema(client)
    let db = drizzle(client as never)
    let repo = new SessionRepository(db as never)
    let snapshotRepo = new SnapshotRepository(db as never)
    let runCounter = 0
    try {
      await fc.assert(
        fc.asyncProperty(fc.array(shardOpArb, { minLength: 4, maxLength: 16 }), async (ops) => {
          const runIdx = ++runCounter
          const runDir = path.join(tmpBase, `run-${runIdx}`)
          await fs.mkdir(runDir, { recursive: true })
          const pathProvider = makePathProvider(runDir)
          const nodeFs = new NodeFileSystem()
          const shardOpts = { hotTailMinMessages: 4, coldShardBatchSize: 4 }

          let fileService = new SessionFileService(pathProvider, nodeFs, undefined, shardOpts)
          let persistence = new SessionDiskPersistenceService(repo, fileService)

          const sessionId = `s-fc-shard-${runIdx}`
          await repo.upsertSession({
            id: sessionId,
            title: `Cold Shard Fuzz ${runIdx}`,
            vaultId: VAULT_ID,
            providerId: 'openai',
            modelId: 'gpt-4o'
          })

          const trackedMsgs: Array<{ id: string; partId: string; orderIndex: number }> = []
          let nextOrder = 0
          let seq = 0

          const openFreshHandles = async () => {
            persistence.dispose()
            client.close()
            client = createClient({ url: `file:${dbPath}` })
            await client.execute('PRAGMA synchronous = OFF')
            db = drizzle(client as never)
            repo = new SessionRepository(db as never)
            snapshotRepo = new SnapshotRepository(db as never)
            fileService = new SessionFileService(pathProvider, nodeFs, undefined, shardOpts)
            persistence = new SessionDiskPersistenceService(repo, fileService)
          }

          try {
            // Seed initial 9 messages so at least 1 cold shard (0..3) exists quickly
            for (let i = 0; i < 9; i++) {
              const id = `r${runIdx}-m-${++seq}`
              const partId = `r${runIdx}-p-${seq}`
              const orderIndex = nextOrder
              nextOrder += 1
              await repo.insertMessageWithParts(
                {
                  id,
                  sessionId,
                  role: i % 2 === 0 ? 'user' : 'assistant',
                  orderIndex
                },
                [
                  {
                    id: partId,
                    messageId: id,
                    sessionId,
                    type: 'text',
                    data: { text: `seed-${i}` }
                  }
                ]
              )
              trackedMsgs.push({ id, partId, orderIndex })
            }
            await persistence.flushNow(sessionId)

            for (const op of ops) {
              if (op.type === 'appendBurst') {
                for (let k = 0; k < op.count; k++) {
                  const id = `r${runIdx}-m-${++seq}`
                  const partId = `r${runIdx}-p-${seq}`
                  const orderIndex = nextOrder
                  nextOrder += op.orderStep
                  await repo.insertMessageWithParts(
                    {
                      id,
                      sessionId,
                      role: seq % 2 === 0 ? 'assistant' : 'user',
                      orderIndex
                    },
                    [
                      {
                        id: partId,
                        messageId: id,
                        sessionId,
                        type: 'text',
                        data: { text: `${op.textTag}-${seq}` }
                      }
                    ]
                  )
                  trackedMsgs.push({ id, partId, orderIndex })
                }
              } else if (op.type === 'replaceHotTail' && trackedMsgs.length > 0) {
                const target = trackedMsgs[trackedMsgs.length - 1]!
                const newPartId = `r${runIdx}-p-${++seq}`
                await repo.replaceMessageParts(
                  target.id,
                  sessionId,
                  [
                    {
                      id: newPartId,
                      messageId: target.id,
                      sessionId,
                      type: 'text',
                      data: { text: `${op.newText}-${seq}` }
                    }
                  ],
                  op.passOrderIndex
                    ? { orderIndex: target.orderIndex, providerId: 'openai', modelId: 'gpt-4o' }
                    : { providerId: 'openai', modelId: 'gpt-4o' }
                )
                target.partId = newPartId
              } else if (op.type === 'editColdShard1' && trackedMsgs.length > 0) {
                const idx = Math.min(op.idxInShard, trackedMsgs.length - 1)
                const target = trackedMsgs[idx]!
                if (op.method === 'updateText') {
                  await repo.updateMessageTextPart(target.id, `${op.newText}-${seq++}`)
                } else {
                  const newPartId = `r${runIdx}-p-${++seq}`
                  await repo.replaceMessageParts(
                    target.id,
                    sessionId,
                    [
                      {
                        id: newPartId,
                        messageId: target.id,
                        sessionId,
                        type: 'text',
                        data: { text: `${op.newText}-${seq}` }
                      }
                    ],
                    op.method === 'replaceWithOrder'
                      ? { orderIndex: target.orderIndex, providerId: 'openai', modelId: 'gpt-4o' }
                      : { providerId: 'openai', modelId: 'gpt-4o' }
                  )
                  target.partId = newPartId
                }
              } else if (op.type === 'deleteOne' && trackedMsgs.length > 1) {
                const idx = op.fromCold ? 0 : trackedMsgs.length - 1
                const [removed] = trackedMsgs.splice(idx, 1)
                if (removed) {
                  await repo.deleteMessage(sessionId, removed.id)
                }
              } else if (op.type === 'coldStartRestart') {
                // Flush current pending writes, then simulate a full process restart (epoch = 0, cold caches!)
                await persistence.flushNow(sessionId)
                await openFreshHandles()
                expect(repo.getColdPrefixEpoch(sessionId)).toBe(0)
              } else if (op.type === 'addSnapshot' && trackedMsgs.length >= 4) {
                const anchorIdx = Math.max(1, trackedMsgs.length - 3)
                const covered = trackedMsgs[anchorIdx]!
                const tail = trackedMsgs[anchorIdx + 1]
                await snapshotRepo.appendSnapshot({
                  sessionId,
                  summaryText: `${op.summary}-${++seq}`,
                  coveredUpToMessageId: covered.id,
                  tailStartMessageId: tail?.id ?? null,
                  messageCount: anchorIdx + 1,
                  tokenCount: 123
                })
              } else if (op.type === 'flush') {
                await persistence.flushNow(sessionId)
              }
            }

            // Final flush + verify rehydrated disk JSON + cold shards === SQLite truth 100%!
            await persistence.flushNow(sessionId)

            const readerFileService = new SessionFileService(
              pathProvider,
              nodeFs,
              undefined,
              shardOpts
            )
            const diskRehydrated = await readerFileService.readSession(sessionId)
            const dbTruth = await repo.getSessionAggregate(sessionId)

            expect(diskRehydrated).not.toBeNull()
            expect(diskRehydrated.missingColdShards).toBeUndefined()
            expect(normalizeAggregateMessages(diskRehydrated)).toEqual(
              normalizeAggregateMessages(dbTruth)
            )

            // Verify snapshots match too
            const diskSnaps = Array.isArray(diskRehydrated.snapshots)
              ? diskRehydrated.snapshots
              : []
            const dbSnaps = Array.isArray(dbTruth?.snapshots) ? dbTruth.snapshots : []
            expect(diskSnaps.length).toBe(dbSnaps.length)
          } finally {
            persistence.dispose()
            await fs.rm(runDir, { recursive: true, force: true }).catch(() => undefined)
          }
        }),
        { numRuns: 200, seed: 20261215 }
      )
    } finally {
      client.close()
      await fs.rm(tmpBase, { recursive: true, force: true }).catch(() => undefined)
    }
  }, 180_000)

  it('crosses real 400-message production cold-shard boundaries, hits epoch=0 fast path on cold start without full-table read, and detects cold-shard-1 edits', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-400-boundary-'))
    const dbPath = path.join(tmpRoot, 'prod-400.db')
    const pathProvider = makePathProvider(tmpRoot)
    const nodeFs = new NodeFileSystem()

    let client = createClient({ url: `file:${dbPath}` })
    try {
      await createSqliteSchema(client)
      const db1 = drizzle(client as never)
      const repo1 = new SessionRepository(db1 as never)
      // Use default production shard options (400 / 400)!
      const fs1 = new SessionFileService(pathProvider, nodeFs)
      const persist1 = new SessionDiskPersistenceService(repo1, fs1)
      const sessionId = 's-prod-400'
      const baseTs = 1_700_200_000_000

      // Seed 1,250 messages -> 2 cold shards (0..399, 400..799) + 450 hot tail (800..1249)
      const messages = Array.from({ length: 1_250 }, (_, i) => ({
        id: `m-${i}`,
        sessionId,
        role: i % 2 === 0 ? 'user' : 'assistant',
        isSummary: false,
        orderIndex: i,
        createdAt: baseTs + i * 1000,
        parts: [
          {
            id: `p-${i}`,
            messageId: `m-${i}`,
            sessionId,
            type: 'text',
            data: { text: `prod msg ${i} 🦊` },
            createdAt: baseTs + i * 1000
          }
        ]
      }))
      await repo1.upsertAggregate({
        session: {
          id: sessionId,
          title: 'Prod 400 Boundary',
          vaultId: VAULT_ID,
          providerId: 'openai',
          modelId: 'gpt-4o',
          createdAt: baseTs,
          updatedAt: baseTs + 1_250_000
        },
        messages
      })
      await persist1.flushNow(sessionId)
      persist1.dispose()
      client.close()

      // Cold restart: new SQLite connection (epoch === 0) + new SessionFileService + new SessionDiskPersistenceService
      client = createClient({ url: `file:${dbPath}` })
      const db2 = drizzle(client as never)
      const repo2 = new SessionRepository(db2 as never)
      const fs2 = new SessionFileService(pathProvider, nodeFs)
      const persist2 = new SessionDiskPersistenceService(repo2, fs2)
      const fullAggSpy = vi.spyOn(repo2, 'getSessionAggregate')

      // Append 1 hot tail message + stream edit it
      await repo2.insertMessageWithParts(
        { id: 'm-1250', sessionId, role: 'user', orderIndex: 1250 },
        [
          {
            id: 'p-1250',
            messageId: 'm-1250',
            sessionId,
            type: 'text',
            data: { text: 'tail-1250' }
          }
        ]
      )
      await repo2.replaceMessageParts(
        'm-1250',
        sessionId,
        [
          {
            id: 'p-1250-v2',
            messageId: 'm-1250',
            sessionId,
            type: 'text',
            data: { text: 'tail-1250-final' }
          }
        ],
        { orderIndex: 1250, providerId: 'openai', modelId: 'gpt-4o' }
      )

      expect(repo2.getColdPrefixEpoch(sessionId)).toBe(0)
      await persist2.flushNow(sessionId)

      // MUST use incremental cold-shard fast path on epoch=0 cold start (zero full-table getSessionAggregate!)
      expect(fullAggSpy).not.toHaveBeenCalled()

      // Now suddenly edit message #15 inside cold shard 1!
      await repo2.replaceMessageParts(
        'm-15',
        sessionId,
        [
          {
            id: 'p-15-edited',
            messageId: 'm-15',
            sessionId,
            type: 'text',
            data: { text: 'edited-in-shard-1' }
          }
        ],
        { orderIndex: 15, providerId: 'openai', modelId: 'gpt-4o' }
      )
      expect(repo2.getColdPrefixEpoch(sessionId)).toBeGreaterThan(0)
      await persist2.flushNow(sessionId)

      // Rehydrate from disk and confirm BOTH shard-1 edit AND hot-tail edit match SQLite 100%
      const rehydrated = await new SessionFileService(pathProvider, nodeFs).readSession(sessionId)
      expect(rehydrated.coldShards).toHaveLength(2)
      expect(rehydrated.messages).toHaveLength(1_251)
      expect(rehydrated.messages[15].parts[0].data.text).toBe('edited-in-shard-1')
      expect(rehydrated.messages[1250].parts[0].data.text).toBe('tail-1250-final')

      persist2.dispose()
    } finally {
      client.close()
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => undefined)
    }
  }, 60_000)
})
