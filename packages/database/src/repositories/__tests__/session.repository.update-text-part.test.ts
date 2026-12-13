import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { createClient, type Client } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildAssistantDisplayTimelineFromParts, normalizePartData } from '@baishou/shared'
import { EMBEDDED_AGENT_MIGRATIONS } from '../../embedded-agent-migrations'
import { MigrationService } from '../../migration.service'
import type { AppDatabase } from '../../types'
import { SessionRepository } from '../session.repository'

describe('SessionRepository.updateMessageTextPart (reasoning & multi-part edit safety)', () => {
  let tempDir: string
  let client: Client
  let db: AppDatabase
  let repo: SessionRepository

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-edit-text-part-'))
    const dbPath = path.join(tempDir, 'agent.db')
    client = createClient({ url: `file:${dbPath}` })
    db = drizzle(client) as unknown as AppDatabase
    const migrationService = new MigrationService(db, client, '', EMBEDDED_AGENT_MIGRATIONS)
    await migrationService.runMigrations()
    repo = new SessionRepository(db)
  })

  afterEach(async () => {
    client.close()
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
  })

  async function seedSession(sessionId: string): Promise<void> {
    await repo.upsertSession({
      id: sessionId,
      title: 'Test Session',
      providerId: 'doubao',
      modelId: 'doubao-seed-character-260628',
      vaultId: 'vlt_test_001'
    })
  }

  it('preserves isReasoning part and never duplicates text across consecutive assistant edits', async () => {
    const sessionId = 'sess-reasoning-edit'
    const msgId = 'msg-assistant-1'
    await seedSession(sessionId)
    await repo.insertMessageWithParts(
      {
        id: msgId,
        sessionId,
        role: 'assistant',
        orderIndex: 1
      },
      [
        {
          id: 'part-reasoning',
          messageId: msgId,
          sessionId,
          type: 'text',
          data: { text: '先分析用户的想法', isReasoning: true, seq: 0 }
        },
        {
          id: 'part-answer',
          messageId: msgId,
          sessionId,
          type: 'text',
          data: { text: '原始回复内容', seq: 1 }
        }
      ]
    )

    await repo.updateMessageTextPart(msgId, '第1次修改')
    await repo.updateMessageTextPart(msgId, '第2次修改')
    await repo.updateMessageTextPart(msgId, '第3次修改')

    const parts = await repo.getPartsByMessageIds([msgId])
    expect(parts).toHaveLength(2)

    const reasoningPart = parts.find((p) => p.id === 'part-reasoning')
    const answerPart = parts.find((p) => p.id === 'part-answer')
    expect(normalizePartData(reasoningPart?.data)).toEqual({
      text: '先分析用户的想法',
      isReasoning: true,
      seq: 0
    })
    expect(normalizePartData(answerPart?.data)).toEqual({
      text: '第3次修改',
      seq: 1
    })

    const timeline = buildAssistantDisplayTimelineFromParts(parts)
    expect(
      timeline.map((item) => ({ kind: item.kind, text: 'text' in item ? item.text : '' }))
    ).toEqual([
      { kind: 'reasoning', text: '先分析用户的想法' },
      { kind: 'text', text: '第3次修改' }
    ])
  })

  it('collapses multiple visible text parts into a single edited part while keeping reasoning and tools intact', async () => {
    const sessionId = 'sess-multi-text-edit'
    const msgId = 'msg-assistant-multi'
    await seedSession(sessionId)
    await repo.insertMessageWithParts(
      {
        id: msgId,
        sessionId,
        role: 'assistant',
        orderIndex: 1
      },
      [
        {
          id: 'p-r1',
          messageId: msgId,
          sessionId,
          type: 'text',
          data: { text: '第一步思考', isReasoning: true, seq: 0 }
        },
        {
          id: 'p-t1',
          messageId: msgId,
          sessionId,
          type: 'text',
          data: { text: '重复段落一', seq: 1 }
        },
        {
          id: 'p-tool',
          messageId: msgId,
          sessionId,
          type: 'tool',
          data: {
            callId: 'call-1',
            name: 'web_search',
            arguments: { query: 'weather' },
            status: 'completed',
            result: 'sunny',
            seq: 2
          }
        },
        {
          id: 'p-r2',
          messageId: msgId,
          sessionId,
          type: 'text',
          data: { text: '第二步思考', isReasoning: true, seq: 3 }
        },
        {
          id: 'p-t2',
          messageId: msgId,
          sessionId,
          type: 'text',
          data: { text: '重复段落二', seq: 4 }
        },
        {
          id: 'p-t3',
          messageId: msgId,
          sessionId,
          type: 'text',
          data: { text: '重复段落三', seq: 5 }
        }
      ]
    )

    await repo.updateMessageTextPart(msgId, '整理后的单段正文')

    const parts = await repo.getPartsByMessageIds([msgId])
    expect(parts.map((p) => p.id).sort()).toEqual(['p-r1', 'p-r2', 'p-t3', 'p-tool'])

    const visibleTexts = parts.filter(
      (p) => p.type === 'text' && !normalizePartData(p.data).isReasoning
    )
    expect(visibleTexts).toHaveLength(1)
    expect(normalizePartData(visibleTexts[0]?.data)).toEqual({
      text: '整理后的单段正文',
      seq: 5
    })

    const ftsOld = await client.execute({
      sql: `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH '"重" "复" "段" "落"'`,
      args: []
    })
    expect(ftsOld.rows).toHaveLength(0)

    const ftsNew = await client.execute({
      sql: `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH '"整" "理" "后"'`,
      args: []
    })
    expect(ftsNew.rows.map((r) => r.part_id)).toEqual(['p-t3'])
  })

  it('inserts a new visible text part without corrupting reasoning when editing a reasoning-only message', async () => {
    const sessionId = 'sess-reasoning-only'
    const msgId = 'msg-reasoning-only'
    await seedSession(sessionId)
    await repo.insertMessageWithParts(
      {
        id: msgId,
        sessionId,
        role: 'assistant',
        orderIndex: 1
      },
      [
        {
          id: 'p-only-reasoning',
          messageId: msgId,
          sessionId,
          type: 'text',
          data: { text: '只有思考内容', isReasoning: true, seq: 0 }
        }
      ]
    )

    await repo.updateMessageTextPart(msgId, '补充的正式回答')

    const parts = await repo.getPartsByMessageIds([msgId])
    expect(parts).toHaveLength(2)
    expect(normalizePartData(parts.find((p) => p.id === 'p-only-reasoning')?.data)).toEqual({
      text: '只有思考内容',
      isReasoning: true,
      seq: 0
    })
    const timeline = buildAssistantDisplayTimelineFromParts(parts)
    expect(
      timeline.map((item) => ({ kind: item.kind, text: 'text' in item ? item.text : '' }))
    ).toEqual([
      { kind: 'reasoning', text: '只有思考内容' },
      { kind: 'text', text: '补充的正式回答' }
    ])
  })

  it('preserves user skillRefs/fileRefs and clears stale displayText while ignoring in_progress markers', async () => {
    const sessionId = 'sess-user-meta'
    const userMsgId = 'msg-user-1'
    await seedSession(sessionId)
    await repo.insertMessageWithParts(
      {
        id: userMsgId,
        sessionId,
        role: 'user',
        orderIndex: 0
      },
      [
        {
          id: 'p-user-text',
          messageId: userMsgId,
          sessionId,
          type: 'text',
          data: {
            text: '旧文本',
            displayText: '旧展示文本',
            skillRefs: [{ command: 'plan', content: 'prompt' }],
            fileRefs: [{ relativePath: 'notes/a.md' }],
            seq: 0
          }
        },
        {
          id: 'p-marker',
          messageId: userMsgId,
          sessionId,
          type: 'text',
          data: { text: '', streamStatus: 'in_progress', seq: 1 }
        }
      ]
    )

    await repo.updateMessageTextPart(userMsgId, '更新后的用户文本')

    const parts = await repo.getPartsByMessageIds([userMsgId])
    const edited = parts.find((p) => p.id === 'p-user-text')
    expect(normalizePartData(edited?.data)).toEqual({
      text: '更新后的用户文本',
      skillRefs: [{ command: 'plan', content: 'prompt' }],
      fileRefs: [{ relativePath: 'notes/a.md' }],
      seq: 0
    })
    expect(parts.find((p) => p.id === 'p-marker')).toBeDefined()
  })
})
