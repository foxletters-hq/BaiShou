import * as fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import { drizzle } from 'drizzle-orm/libsql'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionRepository, SnapshotRepository } from '@baishou/database'
import {
  classifyIncrementalSyncPaths,
  deriveLegacyVaultId,
  extractSessionIdFromSessionJsonFileName,
  formatSessionColdShardFileName,
  isSessionColdShardFileName,
  parseSessionColdShardFileName
} from '@baishou/shared'
import { md5Hex } from '../../fs/md5'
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

describe('Session Cold Shards — Sealing, Zero-Rewrite & Directory Isolation', () => {
  let tmpRoot: string
  let client: ReturnType<typeof createClient>
  let sessionRepo: SessionRepository
  let snapshotRepo: SnapshotRepository
  let nodeFs: NodeFileSystem
  let fileService: SessionFileService
  let syncService: SessionSyncService
  let manager: SessionManagerService

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-cold-shard-'))
    client = createClient({ url: `file:${path.join(tmpRoot, 'test-agent.db')}` })
    await createTestSqliteSchema(client)
    const db = drizzle(client as never)
    sessionRepo = new SessionRepository(db as never)
    snapshotRepo = new SnapshotRepository(db as never)
    nodeFs = new NodeFileSystem()
    // 单测使用小批次 (hotTailMinMessages: 4, coldShardBatchSize: 4) 验证封存切分逻辑
    fileService = new SessionFileService(buildMockPathProvider(tmpRoot), nodeFs, undefined, {
      hotTailMinMessages: 4,
      coldShardBatchSize: 4
    })
    syncService = new SessionSyncService(sessionRepo, fileService)
    manager = new SessionManagerService(sessionRepo, fileService, syncService)
  })

  afterEach(async () => {
    client.close()
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
  })

  it('1) seals .part-0001.json + hot main JSON once cold messages reach batch threshold, and respects latestSnapshot.tailStartMessageId', async () => {
    const sessionId = 'sess-seal-1'
    await manager.upsertSession({
      id: sessionId,
      title: '长对话分片测试',
      vaultId: VAULT_ID,
      providerId: 'openai',
      modelId: 'gpt-4o'
    })

    // 写入 9 条消息 (0..8)：热区至少保留 4 条 (5..8)，早于热区有 5 条 (0..4) >= 批次 4 -> 封存 0..3 为 part-0001，热主文件保留 4..8 (5 条)
    for (let i = 0; i < 9; i++) {
      await sessionRepo.insertMessageWithParts(
        {
          id: `m-${i}`,
          sessionId,
          role: i % 2 === 0 ? 'user' : 'assistant',
          orderIndex: i
        },
        [
          {
            id: `p-${i}`,
            messageId: `m-${i}`,
            sessionId,
            type: 'text',
            data: { text: `message body #${i}`, seq: 0 }
          }
        ]
      )
    }
    await manager.flushSessionToDisk(sessionId)

    const sessionsDir = path.join(tmpRoot, VAULT_NAME, 'Sessions')
    const mainRaw = await fs.readFile(path.join(sessionsDir, `${sessionId}.json`), 'utf8')
    const mainParsed = JSON.parse(mainRaw)
    expect(mainParsed.coldShards).toHaveLength(1)
    expect(mainParsed.coldShards[0]).toMatchObject({
      part: 1,
      fileName: `${sessionId}.part-0001.json`,
      minOrderIndex: 0,
      maxOrderIndex: 3,
      messageCount: 4,
      firstMessageId: 'm-0',
      lastMessageId: 'm-3'
    })
    expect(mainParsed.messages.map((m: { id: string }) => m.id)).toEqual([
      'm-4',
      'm-5',
      'm-6',
      'm-7',
      'm-8'
    ])

    const shard1Raw = await fs.readFile(
      path.join(sessionsDir, `${sessionId}.part-0001.json`),
      'utf8'
    )
    expect(md5Hex(shard1Raw)).toBe(mainParsed.coldShards[0].md5)
    const shard1Parsed = JSON.parse(shard1Raw)
    expect(shard1Parsed.messages.map((m: { id: string }) => m.id)).toEqual([
      'm-0',
      'm-1',
      'm-2',
      'm-3'
    ])

    // 验证 compressionSnapshots 尾部保护：若最新快照 tailStartMessageId 指向 m-5，即使再追加到 14 条消息，m-5..m-13 必须全部留在热主文件中，不可封存 m-4..m-7！
    await snapshotRepo.appendSnapshot({
      sessionId,
      summaryText: '阶段摘要',
      coveredUpToMessageId: 'm-4',
      tailStartMessageId: 'm-5',
      messageCount: 5,
      tokenCount: 120
    })
    for (let i = 9; i < 14; i++) {
      await sessionRepo.insertMessageWithParts(
        { id: `m-${i}`, sessionId, role: 'user', orderIndex: i },
        [
          {
            id: `p-${i}`,
            messageId: `m-${i}`,
            sessionId,
            type: 'text',
            data: { text: `tail #${i}` }
          }
        ]
      )
    }
    await manager.flushSessionToDisk(sessionId)

    const afterSnapMain = JSON.parse(
      await fs.readFile(path.join(sessionsDir, `${sessionId}.json`), 'utf8')
    )
    expect(afterSnapMain.coldShards).toHaveLength(1)
    expect(afterSnapMain.messages[0].id).toBe('m-4')
    expect(afterSnapMain.messages.map((m: { id: string }) => m.id)).toContain('m-5')
    expect(afterSnapMain.messages).toHaveLength(10)
  })

  it('2) enforces zero-rewrite on sealed .part-0001.json across subsequent message flushes (mtime & writeFile count unchanged)', async () => {
    const sessionId = 'sess-zero-rewrite'
    await manager.upsertSession({
      id: sessionId,
      title: '增量零重写验证',
      vaultId: VAULT_ID,
      providerId: 'openai',
      modelId: 'gpt-4o'
    })

    for (let i = 0; i < 8; i++) {
      await sessionRepo.insertMessageWithParts(
        { id: `msg-${i}`, sessionId, role: i % 2 === 0 ? 'user' : 'assistant', orderIndex: i },
        [
          {
            id: `part-${i}`,
            messageId: `msg-${i}`,
            sessionId,
            type: 'text',
            data: { text: `round ${i}` }
          }
        ]
      )
    }
    await manager.flushSessionToDisk(sessionId)

    const sessionsDir = path.join(tmpRoot, VAULT_NAME, 'Sessions')
    const shard1Path = path.join(sessionsDir, `${sessionId}.part-0001.json`)
    const frozenDate = new Date('2025-01-01T00:00:00.000Z')
    await fs.utimes(shard1Path, frozenDate, frozenDate)
    const statBefore = await fs.stat(shard1Path)

    const writeSpy = vi.spyOn(nodeFs, 'writeFile')
    const fullAggSpy = vi.spyOn(sessionRepo, 'getSessionAggregate')

    // 连续追加 4 轮新消息 (msg-8 .. msg-11)，第 12 条消息会触发封存 part-0002.json，但 part-0001.json 全程绝不可重写，且全表 getSessionAggregate 零调用！
    for (let i = 8; i < 12; i++) {
      await sessionRepo.insertMessageWithParts(
        { id: `msg-${i}`, sessionId, role: i % 2 === 0 ? 'user' : 'assistant', orderIndex: i },
        [
          {
            id: `part-${i}`,
            messageId: `msg-${i}`,
            sessionId,
            type: 'text',
            data: { text: `incremental round ${i}` }
          }
        ]
      )
      await manager.flushSessionToDisk(sessionId)
    }

    const shard1Writes = writeSpy.mock.calls.filter(([targetPath]) =>
      String(targetPath).endsWith(`${sessionId}.part-0001.json`)
    )
    const shard2Writes = writeSpy.mock.calls.filter(([targetPath]) =>
      String(targetPath).endsWith(`${sessionId}.part-0002.json`)
    )
    expect(shard1Writes).toHaveLength(0)
    expect(shard2Writes).toHaveLength(1)
    expect(fullAggSpy).not.toHaveBeenCalled()

    const statAfter = await fs.stat(shard1Path)
    expect(Math.trunc(statAfter.mtimeMs)).toBe(Math.trunc(statBefore.mtimeMs))
  })

  it('4) never mistakes .part-XXXX.json for standalone sessions in directory scans or incremental sync path classification', async () => {
    const sessionId = 'sess-scan-safe'
    await manager.upsertSession({
      id: sessionId,
      title: '目录扫描防误判',
      vaultId: VAULT_ID,
      providerId: 'openai',
      modelId: 'gpt-4o'
    })
    for (let i = 0; i < 9; i++) {
      await sessionRepo.insertMessageWithParts(
        { id: `s-${i}`, sessionId, role: 'user', orderIndex: i },
        [
          {
            id: `sp-${i}`,
            messageId: `s-${i}`,
            sessionId,
            type: 'text',
            data: { text: `text ${i}` }
          }
        ]
      )
    }
    await manager.flushSessionToDisk(sessionId)

    const sessionsDir = path.join(tmpRoot, VAULT_NAME, 'Sessions')
    const rawDirEntries = await fs.readdir(sessionsDir)
    expect(rawDirEntries).toContain(`${sessionId}.json`)
    expect(rawDirEntries).toContain(`${sessionId}.part-0001.json`)

    const listed = await fileService.listAllSessions()
    expect(listed.map((item) => item.id)).toEqual([sessionId])

    const listedAcross = await fileService.listSessionsAcrossVaults([VAULT_NAME])
    expect(listedAcross.map((item) => item.id)).toEqual([sessionId])

    expect(isSessionColdShardFileName(`${sessionId}.part-0001.json`)).toBe(true)
    expect(isSessionColdShardFileName(`${sessionId}.json`)).toBe(false)
    expect(parseSessionColdShardFileName(`/a/b/${sessionId}.part-0012.json`)).toEqual({
      sessionId,
      part: 12,
      fileName: `${sessionId}.part-0012.json`
    })
    expect(formatSessionColdShardFileName(sessionId, 3)).toBe(`${sessionId}.part-0003.json`)
    expect(extractSessionIdFromSessionJsonFileName(`${sessionId}.part-0001.json`)).toBe(sessionId)
    expect(extractSessionIdFromSessionJsonFileName(`${sessionId}.json`)).toBe(sessionId)

    const classified = classifyIncrementalSyncPaths([
      `${VAULT_NAME}/Sessions/${sessionId}.part-0001.json`,
      `${VAULT_NAME}/Sessions/${sessionId}.json`
    ])
    expect(classified.sessions).toBe(true)
    expect(classified.sessionRefs).toEqual([{ vaultName: VAULT_NAME, sessionId }])
  })
})
