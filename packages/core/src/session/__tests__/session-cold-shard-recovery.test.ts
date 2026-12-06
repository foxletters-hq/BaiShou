import * as fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import { drizzle } from 'drizzle-orm/libsql'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MessageRepository, SessionRepository, SnapshotRepository } from '@baishou/database'
import { deriveLegacyVaultId } from '@baishou/shared'
import { NodeFileSystem } from '../../fs/node-file-system'
import type { IStoragePathService } from '../../vault/storage-path.types'
import { SessionFileService } from '../session-file.service'
import { SessionManagerService } from '../session-manager.service'
import { SessionSyncService } from '../session-sync.service'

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

async function createTestSqliteSchema(client: ReturnType<typeof createClient>): Promise<void> {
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

function buildMockPathProvider(tmpRoot: string): IStoragePathService {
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

describe('Session Cold Shards — Full Recovery, Partial Sync, Rollback Cleanup & >2000 Range Query', () => {
  let tmpRoot: string
  let client: ReturnType<typeof createClient>
  let sessionRepo: SessionRepository
  let messageRepo: MessageRepository
  let snapshotRepo: SnapshotRepository
  let fileService: SessionFileService
  let syncService: SessionSyncService
  let manager: SessionManagerService

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-shard-recover-'))
    client = createClient({ url: `file:${path.join(tmpRoot, 'test-agent.db')}` })
    await createTestSqliteSchema(client)
    const db = drizzle(client as never)
    sessionRepo = new SessionRepository(db as never)
    messageRepo = new MessageRepository(db as never)
    snapshotRepo = new SnapshotRepository(db as never)
    fileService = new SessionFileService(
      buildMockPathProvider(tmpRoot),
      new NodeFileSystem(),
      undefined,
      { hotTailMinMessages: 4, coldShardBatchSize: 4 }
    )
    syncService = new SessionSyncService(sessionRepo, fileService)
    manager = new SessionManagerService(sessionRepo, fileService, syncService)
  })

  afterEach(async () => {
    client.close()
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
  })

  it('3) recovers 100% of messages, parts and snapshots after wiping SQLite, and preserves early DB rows if a cold shard arrives late', async () => {
    const sessionId = 'sess-recover-full'
    await manager.upsertSession({
      id: sessionId,
      title: '跨端恢复无损测试',
      vaultId: VAULT_ID,
      providerId: 'anthropic',
      modelId: 'claude-3-7-sonnet'
    })

    for (let i = 0; i < 13; i++) {
      const msgId = `r-${i}`
      const parts =
        i % 2 === 1
          ? [
              {
                id: `p-${i}-tool`,
                messageId: msgId,
                sessionId,
                type: 'tool' as const,
                data: { toolName: 'recall_memory', seq: 0, result: `hit-${i}` }
              },
              {
                id: `p-${i}-txt`,
                messageId: msgId,
                sessionId,
                type: 'text' as const,
                data: { text: `assistant answer #${i}`, seq: 1 }
              }
            ]
          : [
              {
                id: `p-${i}-usr`,
                messageId: msgId,
                sessionId,
                type: 'text' as const,
                data: { text: `user question #${i}`, seq: 0 }
              }
            ]
      await sessionRepo.insertMessageWithParts(
        {
          id: msgId,
          sessionId,
          role: i % 2 === 0 ? 'user' : 'assistant',
          orderIndex: i,
          inputTokens: 100 + i,
          outputTokens: 50 + i
        },
        parts
      )
    }
    await snapshotRepo.appendSnapshot({
      sessionId,
      summaryText: '冷区摘要',
      coveredUpToMessageId: 'r-7',
      tailStartMessageId: 'r-8',
      messageCount: 8,
      tokenCount: 256
    })
    await manager.flushSessionToDisk(sessionId)

    // 清空 SQLite（仅删 DB，保留磁盘 .json 与 .part-0001 / .part-0002）
    await sessionRepo.deleteSessions([sessionId])
    expect(await sessionRepo.getSessionById(sessionId)).toBeNull()

    await syncService.fullScanArchives({ activeVaultName: VAULT_NAME })

    const restored = await sessionRepo.getMessagesFromOrderIndex(sessionId, 0)
    expect(restored).toHaveLength(13)
    expect(restored.map((m) => m.id)).toEqual(Array.from({ length: 13 }, (_, i) => `r-${i}`))
    expect(restored[1]!.parts.map((p) => p.type)).toEqual(['tool', 'text'])
    expect((restored[1]!.parts[1]!.data as { text: string }).text).toBe('assistant answer #1')
    const restoredSnaps = await snapshotRepo.listSnapshotsBySession(sessionId)
    expect(restoredSnaps[restoredSnaps.length - 1]?.tailStartMessageId).toBe('r-8')

    // 模拟跨端乱序同步：主文件已更新（新增 r-13），但 part-0001.json 在另一端暂时缺失；本地 SQLite 已有的 r-0..r-3 绝不可被清空！
    const sessionsDir = path.join(tmpRoot, VAULT_NAME, 'Sessions')
    const shard1Path = path.join(sessionsDir, `${sessionId}.part-0001.json`)
    const savedShard1 = await fs.readFile(shard1Path, 'utf8')
    await fs.unlink(shard1Path)

    await syncService.syncSessionFile(sessionId)
    const duringPartial = await sessionRepo.getMessagesFromOrderIndex(sessionId, 0)
    expect(duringPartial).toHaveLength(13)
    expect(duringPartial[0]!.id).toBe('r-0')

    // 分片稍后同步落盘，再次触发 syncSessionFile 完整对齐
    await fs.writeFile(shard1Path, savedShard1, 'utf8')
    await syncService.syncSessionFile(`${sessionId}.part-0001`)
    const afterFullArrival = await sessionRepo.getMessagesFromOrderIndex(sessionId, 0)
    expect(afterFullArrival).toHaveLength(13)
  })

  it('5) cleans up invalidated .part-*.json shards on message rollback/truncate and removes all shards when deleting session', async () => {
    const sessionId = 'sess-rollback'
    await manager.upsertSession({
      id: sessionId,
      title: '回滚与删除清理',
      vaultId: VAULT_ID,
      providerId: 'openai',
      modelId: 'gpt-4o'
    })

    // 写入 12 条消息 (0..11) -> 产生 part-0001 (0..3), part-0002 (4..7) + 热主文件 (8..11)
    for (let i = 0; i < 12; i++) {
      await sessionRepo.insertMessageWithParts(
        { id: `t-${i}`, sessionId, role: 'user', orderIndex: i },
        [
          {
            id: `tp-${i}`,
            messageId: `t-${i}`,
            sessionId,
            type: 'text',
            data: { text: `msg ${i}` }
          }
        ]
      )
    }
    await manager.flushSessionToDisk(sessionId)

    const sessionsDir = path.join(tmpRoot, VAULT_NAME, 'Sessions')
    expect(await fs.readdir(sessionsDir)).toEqual(
      expect.arrayContaining([
        `${sessionId}.json`,
        `${sessionId}.part-0001.json`,
        `${sessionId}.part-0002.json`
      ])
    )

    // 回滚到 orderIndex <= 5（仅剩 6 条消息 0..5：热区保留 4 条 2..5，冷区候选仅 2 条 < 4 -> 两个冷分片全部失效回收！）
    await sessionRepo.deleteMessagesAfter(sessionId, 5)
    await manager.flushSessionToDisk(sessionId)

    const filesAfterRollback = await fs.readdir(sessionsDir)
    expect(filesAfterRollback).toContain(`${sessionId}.json`)
    expect(filesAfterRollback).not.toContain(`${sessionId}.part-0001.json`)
    expect(filesAfterRollback).not.toContain(`${sessionId}.part-0002.json`)

    const mainAfterRollback = JSON.parse(
      await fs.readFile(path.join(sessionsDir, `${sessionId}.json`), 'utf8')
    )
    expect(mainAfterRollback.coldShards).toBeUndefined()
    expect(mainAfterRollback.messages.map((m: { id: string }) => m.id)).toEqual([
      't-0',
      't-1',
      't-2',
      't-3',
      't-4',
      't-5'
    ])

    // 再次扩展到 10 条产生 part-0001.json，然后执行整会话删除 -> 主文件与全部 .part-*.json 均物理清除
    for (let i = 6; i < 10; i++) {
      await sessionRepo.insertMessageWithParts(
        { id: `t-${i}`, sessionId, role: 'user', orderIndex: i },
        [
          {
            id: `tp-${i}`,
            messageId: `t-${i}`,
            sessionId,
            type: 'text',
            data: { text: `re-added ${i}` }
          }
        ]
      )
    }
    await manager.flushSessionToDisk(sessionId)
    expect(await fs.readdir(sessionsDir)).toContain(`${sessionId}.part-0001.json`)

    await manager.deleteSessions([sessionId])
    const remainingFiles = await fs.readdir(sessionsDir)
    expect(remainingFiles.filter((f) => f.startsWith(sessionId))).toEqual([])
  })

  it('6) lifts the 2000-message fetch cap via minOrderIndex / range queries on SessionRepository and MessageRepository', async () => {
    const sessionId = 'sess-over-2000'
    await sessionRepo.upsertSession({
      id: sessionId,
      title: '超 2000 条取数验证',
      vaultId: VAULT_ID,
      providerId: 'openai',
      modelId: 'gpt-4o'
    })

    const total = 2450
    const batchStmts: Array<{ sql: string; args: unknown[] }> = []
    for (let i = 0; i < total; i++) {
      batchStmts.push({
        sql: `INSERT INTO agent_messages (id, session_id, role, is_summary, order_index, created_at) VALUES (?, ?, ?, 0, ?, ?)`,
        args: [`big-${i}`, sessionId, i % 2 === 0 ? 'user' : 'assistant', i, 1_700_000_000 + i]
      })
      batchStmts.push({
        sql: `INSERT INTO agent_parts (id, message_id, session_id, type, data, created_at) VALUES (?, ?, ?, 'text', ?, ?)`,
        args: [
          `big-part-${i}`,
          `big-${i}`,
          sessionId,
          JSON.stringify({ text: `line ${i}` }),
          1_700_000_000 + i
        ]
      })
    }
    await client.batch(batchStmts)

    const allWithParts = await sessionRepo.getMessagesFromOrderIndex(sessionId, 0)
    expect(allWithParts).toHaveLength(2450)
    expect(allWithParts[0]!.id).toBe('big-0')
    expect(allWithParts[2449]!.id).toBe('big-2449')
    expect((allWithParts[2449]!.parts[0]!.data as { text: string }).text).toBe('line 2449')

    const tailOnly = await messageRepo.findBySessionFromOrderIndex(sessionId, 2000)
    expect(tailOnly).toHaveLength(450)
    expect(tailOnly[0]!.orderIndex).toBe(2000)
    expect(tailOnly[449]!.orderIndex).toBe(2449)

    const sliceRange = await sessionRepo.getMessagesByOrderRange(sessionId, {
      minOrderIndex: 400,
      maxOrderIndex: 799
    })
    expect(sliceRange).toHaveLength(400)
    expect(sliceRange[0]!.orderIndex).toBe(400)
    expect(sliceRange[399]!.orderIndex).toBe(799)
  })
})
