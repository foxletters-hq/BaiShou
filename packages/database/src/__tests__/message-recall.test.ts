import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { createClient, type Client } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as os from 'node:os'
import { deriveLegacyVaultId } from '@baishou/shared'
import { MessageRepository } from '../repositories/message.repository'
import { MessageRecallOps } from '../repositories/message.repository.recall'
import { FTS_SYNC_TRIGGER_STATEMENTS } from '../schema/fts'

const VAULT_A = deriveLegacyVaultId('RecallVaultA')
const VAULT_B = deriveLegacyVaultId('RecallVaultB')

function toUnixSec(date: Date): number {
  return Math.floor(date.getTime() / 1000)
}

describe('MessageRecallOps & enhanced MessageSearchOps metadata', () => {
  let tempDir: string
  let client: Client
  let repo: MessageRepository
  let recallOps: MessageRecallOps

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-recall-db-'))
    const dbPath = path.join(tempDir, 'agent.db')
    client = createClient({ url: `file:${dbPath}` })
    const db = drizzle(client)
    repo = new MessageRepository(db as never)
    recallOps = new MessageRecallOps(db as never)

    await client.execute(`
      CREATE TABLE IF NOT EXISTS agent_sessions (
        id TEXT PRIMARY KEY NOT NULL,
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
      CREATE TABLE IF NOT EXISTS agent_messages (
        id TEXT PRIMARY KEY NOT NULL,
        session_id TEXT NOT NULL,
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
        created_at INTEGER NOT NULL
      )
    `)
    await client.execute(`
      CREATE TABLE IF NOT EXISTS agent_parts (
        id TEXT PRIMARY KEY NOT NULL,
        message_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        data TEXT,
        created_at INTEGER NOT NULL
      )
    `)
    await client.execute(`
      CREATE VIRTUAL TABLE IF NOT EXISTS agent_messages_fts USING fts5(
        part_id UNINDEXED,
        message_id UNINDEXED,
        session_id UNINDEXED,
        content,
        tokenize='unicode61'
      )
    `)
    for (const stmt of FTS_SYNC_TRIGGER_STATEMENTS) {
      await client.execute(stmt)
    }

    await client.execute({
      sql: `INSERT INTO agent_sessions (id, title, vault_id, provider_id, model_id) VALUES (?, ?, ?, 'openai', 'gpt-4o')`,
      args: ['sess-a', '陪伴长会话', VAULT_A]
    })
    await client.execute({
      sql: `INSERT INTO agent_sessions (id, title, vault_id, provider_id, model_id) VALUES (?, ?, ?, 'deepseek', 'deepseek-chat')`,
      args: ['sess-b', '外仓隔离会话', VAULT_B]
    })

    const baseMs = new Date(2026, 5, 10, 20, 0, 0).getTime()
    for (let i = 1; i <= 5; i++) {
      const msgId = `msg-${i}`
      const sec = toUnixSec(new Date(baseMs + i * 60_000))
      const role = i % 2 === 1 ? 'user' : 'assistant'
      await client.execute({
        sql: `INSERT INTO agent_messages (id, session_id, role, order_index, created_at) VALUES (?, 'sess-a', ?, ?, ?)`,
        args: [msgId, role, i, sec]
      })
      const text =
        i === 3
          ? `第三条核心约定锚点消息：${'完整的未压缩长段落细节记录，'.repeat(30)}`
          : `普通相邻对话第 ${i} 条`
      await client.execute({
        sql: `INSERT INTO agent_parts (id, message_id, session_id, type, data, created_at) VALUES (?, ?, 'sess-a', 'text', ?, ?)`,
        args: [`part-text-${i}`, msgId, JSON.stringify({ text }), sec]
      })
      if (i === 3) {
        await client.execute({
          sql: `INSERT INTO agent_parts (id, message_id, session_id, type, data, created_at) VALUES (?, ?, 'sess-a', 'attachment', ?, ?)`,
          args: [
            'part-att-3',
            msgId,
            JSON.stringify({
              name: 'coffee.jpg',
              fileName: 'coffee.jpg',
              filePath: '/vault/Attachments/sess-a/coffee_1760000999.jpg',
              mimeType: 'image/jpeg',
              isImage: true
            }),
            sec + 1
          ]
        })
      }
    }

    // Foreign vault message
    const secB = toUnixSec(new Date(baseMs))
    await client.execute({
      sql: `INSERT INTO agent_messages (id, session_id, role, order_index, created_at) VALUES ('msg-b1', 'sess-b', 'user', 1, ?)`,
      args: [secB]
    })
    await client.execute({
      sql: `INSERT INTO agent_parts (id, message_id, session_id, type, data, created_at) VALUES ('part-b1', 'msg-b1', 'sess-b', 'text', ?, ?)`,
      args: [JSON.stringify({ text: '外仓机密内容' }), secB]
    })
  })

  afterEach(async () => {
    client.close()
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  })

  it('expands adjacent turns around target messageId with full >160 char text and image metadata', async () => {
    const res = await recallOps.recallMessages(VAULT_A, 'sess-a', {
      aroundMessageId: 'msg-3',
      contextTurns: 1
    })
    expect(res.session?.sessionTitle).toBe('陪伴长会话')
    expect(res.messages.map((m) => m.messageId)).toEqual(['msg-2', 'msg-3', 'msg-4'])

    const center = res.messages[1]!
    expect(center.content.length).toBeGreaterThan(350)
    expect(center.truncated).toBe(false)
    expect(center.imageAttachments).toHaveLength(1)
    expect(center.imageAttachments[0]?.fileName).toBe('coffee_1760000999.jpg')
  })

  it('resolves image attachment by prefix stem or messageId and enforces vault isolation', async () => {
    const byStem = await recallOps.resolveSessionImageAttachment(VAULT_A, 'sess-a', {
      imageFileName: 'coffee.jpg'
    })
    expect(byStem.attachment?.fileName).toBe('coffee_1760000999.jpg')
    expect(byStem.attachment?.messageId).toBe('msg-3')

    const byMsgId = await recallOps.resolveSessionImageAttachment(VAULT_A, 'sess-a', {
      messageId: 'msg-3'
    })
    expect(byMsgId.attachment?.partId).toBe('part-att-3')

    // Cross-vault access must fail closed
    const crossVault = await recallOps.recallMessages(VAULT_A, 'sess-b', {})
    expect(crossVault.session).toBeNull()
    expect(crossVault.messages).toEqual([])
  })

  it('enriches message_search keyword hits with messageId, sessionId, orderIndex, and imageFileNames', async () => {
    const hits = await repo.searchMessagesByKeyword('核心约定锚点', 10, VAULT_A)
    expect(hits).toHaveLength(1)
    expect(hits[0]?.messageId).toBe('msg-3')
    expect(hits[0]?.sessionId).toBe('sess-a')
    expect(hits[0]?.orderIndex).toBe(3)
    expect(hits[0]?.imageFileNames).toEqual(['coffee_1760000999.jpg'])
  })

  it('supports keyword + startTime/endTime filtering and aroundOrderIndex expansion', async () => {
    const filtered = await recallOps.recallMessages(VAULT_A, 'sess-a', {
      keyword: '核心约定锚点',
      startTime: '2026-06-10 20:02',
      endTime: '2026-06-10 20:04'
    })
    expect(filtered.messages.map((m) => m.messageId)).toEqual(['msg-3'])

    const aroundOrder = await recallOps.recallMessages(VAULT_A, 'sess-a', {
      aroundOrderIndex: 3,
      contextTurns: 1
    })
    expect(aroundOrder.messages.map((m) => m.orderIndex)).toEqual([2, 3, 4])
  })
})
