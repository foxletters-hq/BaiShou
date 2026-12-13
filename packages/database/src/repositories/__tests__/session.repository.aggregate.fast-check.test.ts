import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { createClient, type Client } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { SessionRepository } from '../session.repository'
import type { AppDatabase } from '../../types'
import { FTS_SYNC_TRIGGER_STATEMENTS } from '../../schema/fts'
import { buildSafeFts5MatchExpr } from '../../utils/fts5-query.util'
import { markAgentMessagesFtsAvailable } from '../../utils/agent-messages-fts.util'

async function createTestSqliteDb(options?: { withFts?: boolean; withFtsTrigger?: boolean }) {
  const withFts = options?.withFts ?? true
  const withFtsTrigger = options?.withFtsTrigger ?? true
  const client = createClient({ url: ':memory:' })

  await client.execute(`
    CREATE TABLE agent_sessions (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL DEFAULT '',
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
      created_at INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL DEFAULT 1
    )
  `)
  await client.execute(`
    CREATE TABLE agent_messages (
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
      created_at INTEGER NOT NULL DEFAULT 1
    )
  `)
  await client.execute(`
    CREATE TABLE agent_parts (
      id TEXT PRIMARY KEY NOT NULL,
      message_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      type TEXT NOT NULL,
      data TEXT,
      created_at INTEGER NOT NULL DEFAULT 1
    )
  `)
  await client.execute(`
    CREATE TABLE compression_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      summary_text TEXT NOT NULL,
      covered_up_to_message_id TEXT NOT NULL,
      tail_start_message_id TEXT,
      message_count INTEGER NOT NULL,
      token_count INTEGER,
      created_at INTEGER NOT NULL DEFAULT 1
    )
  `)

  if (withFts) {
    await client.execute(`
      CREATE VIRTUAL TABLE agent_messages_fts USING fts5(
        part_id UNINDEXED,
        message_id UNINDEXED,
        session_id UNINDEXED,
        content,
        tokenize='unicode61'
      )
    `)
    if (withFtsTrigger) {
      for (const stmt of FTS_SYNC_TRIGGER_STATEMENTS) {
        await client.execute(stmt)
      }
    }
    markAgentMessagesFtsAvailable(client, true)
  }

  const db = drizzle(client) as unknown as AppDatabase
  const repo = new SessionRepository(db)
  return { client, db, repo }
}

interface FullDbSnapshot {
  sessions: Array<Record<string, unknown>>
  messages: Array<Record<string, unknown>>
  partsByMessage: Record<string, Array<Record<string, unknown>>>
  ftsRows: Array<Record<string, unknown>>
  ftsMisalignedCount: number
  snapshots: Array<Record<string, unknown>>
}

function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(row).sort()) {
    const val = row[key]
    out[key] = typeof val === 'bigint' ? Number(val) : val
  }
  return out
}

async function readFullDbSnapshot(
  client: Client,
  sessionId: string,
  withFts = true
): Promise<FullDbSnapshot> {
  const sessionsRes = await client.execute({
    sql: `SELECT id, title, vault_id, assistant_id, is_pinned, system_prompt,
                 mounted_notebook_ids, provider_id, model_id,
                 total_input_tokens, total_output_tokens,
                 total_cache_read_input_tokens, total_cache_write_input_tokens,
                 total_cost_micros, created_at, updated_at
          FROM agent_sessions WHERE id = ? ORDER BY id ASC`,
    args: [sessionId]
  })

  const messagesRes = await client.execute({
    sql: `SELECT id, session_id, role, is_summary, ask_id, provider_id, model_id,
                 order_index, input_tokens, output_tokens,
                 cache_read_input_tokens, cache_write_input_tokens,
                 cost_micros, created_at
          FROM agent_messages WHERE session_id = ?
          ORDER BY order_index ASC, id ASC`,
    args: [sessionId]
  })

  // Preserve physical insertion order (rowid ASC) inside each message!
  const partsRes = await client.execute({
    sql: `SELECT id, message_id, session_id, type, data, created_at
          FROM agent_parts WHERE session_id = ?
          ORDER BY message_id ASC, rowid ASC`,
    args: [sessionId]
  })
  const partsByMessage: Record<string, Array<Record<string, unknown>>> = {}
  for (const raw of partsRes.rows) {
    const row = normalizeRow(raw as unknown as Record<string, unknown>)
    const mid = String(row.message_id)
    if (!partsByMessage[mid]) partsByMessage[mid] = []
    partsByMessage[mid]!.push(row)
  }

  let ftsRows: Array<Record<string, unknown>> = []
  let ftsMisalignedCount = 0
  if (withFts) {
    const ftsRes = await client.execute({
      sql: `SELECT part_id, message_id, session_id, content
            FROM agent_messages_fts
            WHERE session_id = ?
            ORDER BY part_id ASC`,
      args: [sessionId]
    })
    ftsRows = ftsRes.rows.map((r) => normalizeRow(r as unknown as Record<string, unknown>))

    // Every FTS rowid MUST point to an existing agent_parts row with matching part_id
    const alignRes = await client.execute(`
      SELECT COUNT(*) AS cnt
      FROM agent_messages_fts f
      LEFT JOIN agent_parts p ON p.rowid = f.rowid
      WHERE p.id IS NULL OR p.id != f.part_id
    `)
    ftsMisalignedCount = Number(alignRes.rows[0]?.cnt ?? 0)
  }

  const snapRes = await client.execute({
    sql: `SELECT session_id, summary_text, covered_up_to_message_id, tail_start_message_id,
                 message_count, token_count, created_at
          FROM compression_snapshots
          WHERE session_id = ?
          ORDER BY id ASC`,
    args: [sessionId]
  })

  return {
    sessions: sessionsRes.rows.map((r) => normalizeRow(r as unknown as Record<string, unknown>)),
    messages: messagesRes.rows.map((r) => normalizeRow(r as unknown as Record<string, unknown>)),
    partsByMessage,
    ftsRows,
    ftsMisalignedCount,
    snapshots: snapRes.rows.map((r) => normalizeRow(r as unknown as Record<string, unknown>))
  }
}

interface SimPart {
  id: string
  messageId: string
  sessionId: string
  type: 'text' | 'tool' | 'attachment' | 'image'
  data: Record<string, unknown>
  createdAt: number
}

interface SimMessage {
  id: string
  sessionId: string
  role: 'user' | 'assistant' | 'tool'
  isSummary: boolean
  orderIndex: number
  inputTokens: number | null
  outputTokens: number | null
  cacheReadInputTokens: number | null
  cacheWriteInputTokens: number | null
  costMicros: number | null
  providerId: string | null
  modelId: string | null
  askId: string | null
  createdAt: number
  parts: SimPart[]
}

interface SimSnapshot {
  coveredUpToMessageId: string
  tailStartMessageId: string | null
  summaryText: string
  messageCount: number
  tokenCount: number | null
  createdAt: number
}

interface SimSession {
  id: string
  title: string
  vaultId: string
  assistantId: string | null
  isPinned: boolean
  systemPrompt: string | null
  providerId: string
  modelId: string
  totalInputTokens: number
  totalOutputTokens: number
  totalCacheReadInputTokens: number
  totalCacheWriteInputTokens: number
  totalCostMicros: number
  createdAt: number
  updatedAt: number
}

const SPECIAL_TEXT_ATOMS = [
  '',
  '   ',
  '普通中文检索词',
  '白守长期记忆测试',
  'hello world alpha',
  'Emoji 🎉🦊🌸🚀 end',
  'lone-high \uD83D mid',
  'lone-low \uDE00 mid',
  'SQL\'quote"semi;comment--/*x*/',
  'line1\nline2\ttab',
  'token_%_match'
] as const

const richTextArb = fc
  .tuple(fc.constantFrom(...SPECIAL_TEXT_ATOMS), fc.integer({ min: 1, max: 999 }), fc.boolean())
  .map(([atom, tag, includeTag]) => (includeTag && atom.trim() ? `${atom} kw${tag}` : atom))

const partKindArb = fc.constantFrom<'text' | 'reasoning' | 'tool' | 'attachment' | 'image'>(
  'text',
  'reasoning',
  'tool',
  'attachment',
  'image'
)

interface PartSpec {
  kind: 'text' | 'reasoning' | 'tool' | 'attachment' | 'image'
  text: string
  extra: string
  tsOffsetSec: number
}

const partSpecArb: fc.Arbitrary<PartSpec> = fc.record({
  kind: partKindArb,
  text: richTextArb,
  extra: fc.constantFrom('arg1', '中文参数', "O'Reilly;DROP TABLE", '🎉\uD83D'),
  tsOffsetSec: fc.integer({ min: 0, max: 5 })
})

type FuzzOp =
  | {
      op: 'append'
      role: 'user' | 'assistant' | 'tool'
      orderJump: number
      isSummary: boolean
      tokens: number | null
      parts: PartSpec[]
    }
  | {
      op: 'streamMutateLatest'
      appendText: string
      addExtraPart: boolean
      extraPart: PartSpec
      outputTokens: number
    }
  | {
      op: 'editMiddle'
      targetIdxRatio: number
      changeMeta: boolean
      newOrderDelta: number
      mode: 'modifyText' | 'addPart' | 'deletePart' | 'reorderParts' | 'replaceAllParts'
      partSpec: PartSpec
    }
  | {
      op: 'deleteSome'
      targetIdxRatio: number
      deleteCount: number
    }
  | {
      op: 'regenerateTail'
      parts: PartSpec[]
      outputTokens: number
    }
  | {
      op: 'mutateSnapshots'
      action: 'add' | 'update' | 'remove' | 'clear'
      summaryText: string
      tokenCount: number | null
    }
  | {
      op: 'updateSessionMeta'
      title: string
      isPinned: boolean
      systemPrompt: string | null
      totalTokens: number
    }
  | {
      op: 'noopRepeat'
    }

const fuzzOpArb: fc.Arbitrary<FuzzOp> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      op: fc.constant('append' as const),
      role: fc.constantFrom<'user' | 'assistant' | 'tool'>('user', 'assistant', 'tool'),
      orderJump: fc.constantFrom(1, 1, 2, 5, 0, -2),
      isSummary: fc.boolean(),
      tokens: fc.option(fc.integer({ min: 0, max: 120_000 }), { nil: null }),
      parts: fc.array(partSpecArb, { minLength: 0, maxLength: 4 })
    })
  },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant('streamMutateLatest' as const),
      appendText: richTextArb,
      addExtraPart: fc.boolean(),
      extraPart: partSpecArb,
      outputTokens: fc.integer({ min: 1, max: 50_000 })
    })
  },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant('editMiddle' as const),
      targetIdxRatio: fc.double({ min: 0, max: 0.999999, noNaN: true }),
      changeMeta: fc.boolean(),
      newOrderDelta: fc.constantFrom(0, 1, 3, -1),
      mode: fc.constantFrom<
        'modifyText' | 'addPart' | 'deletePart' | 'reorderParts' | 'replaceAllParts'
      >('modifyText', 'addPart', 'deletePart', 'reorderParts', 'replaceAllParts'),
      partSpec: partSpecArb
    })
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant('deleteSome' as const),
      targetIdxRatio: fc.double({ min: 0, max: 0.999999, noNaN: true }),
      deleteCount: fc.integer({ min: 1, max: 3 })
    })
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant('regenerateTail' as const),
      parts: fc.array(partSpecArb, { minLength: 1, maxLength: 3 }),
      outputTokens: fc.integer({ min: 10, max: 30_000 })
    })
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant('mutateSnapshots' as const),
      action: fc.constantFrom<'add' | 'update' | 'remove' | 'clear'>(
        'add',
        'update',
        'remove',
        'clear'
      ),
      summaryText: richTextArb,
      tokenCount: fc.option(fc.integer({ min: 1, max: 99_999 }), { nil: null })
    })
  },
  {
    weight: 1,
    arbitrary: fc.record({
      op: fc.constant('updateSessionMeta' as const),
      title: fc.constantFrom('会话A', "Title's; --", '🎉 百万对话', ''),
      isPinned: fc.boolean(),
      systemPrompt: fc.option(richTextArb, { nil: null }),
      totalTokens: fc.integer({ min: 0, max: 1_500_000 })
    })
  },
  {
    weight: 1,
    arbitrary: fc.record({
      op: fc.constant('noopRepeat' as const)
    })
  }
)

function buildPartFromSpec(
  partId: string,
  messageId: string,
  sessionId: string,
  baseTsMs: number,
  spec: PartSpec
): SimPart {
  const createdAt = baseTsMs + spec.tsOffsetSec * 1000
  if (spec.kind === 'text') {
    return {
      id: partId,
      messageId,
      sessionId,
      type: 'text',
      data: { text: spec.text },
      createdAt
    }
  }
  if (spec.kind === 'reasoning') {
    return {
      id: partId,
      messageId,
      sessionId,
      type: 'text',
      data: { text: spec.text, isReasoning: true },
      createdAt
    }
  }
  if (spec.kind === 'tool') {
    return {
      id: partId,
      messageId,
      sessionId,
      type: 'tool',
      data: { name: 'search_notes', arguments: { q: spec.extra }, result: spec.text },
      createdAt
    }
  }
  if (spec.kind === 'attachment') {
    return {
      id: partId,
      messageId,
      sessionId,
      type: 'attachment',
      data: { fileName: 'doc.md', textContent: spec.text },
      createdAt
    }
  }
  return {
    id: partId,
    messageId,
    sessionId,
    type: 'image',
    data: { fileName: 'img.png', filePath: `/tmp/${partId}.png` },
    createdAt
  }
}

function cloneAggregate(session: SimSession, messages: SimMessage[], snapshots: SimSnapshot[]) {
  return {
    session: { ...session },
    messages: messages.map((m) => ({
      ...m,
      parts: m.parts.map((p) => ({ ...p, data: { ...p.data } }))
    })),
    snapshots: snapshots.map((s) => ({ ...s }))
  }
}

describe('SessionRepository.upsertAggregate fast-check equivalence fuzzing', () => {
  it('proves incremental upsertAggregate is 100% equivalent to fresh-DB full insert across 220 random multi-step state machine sequences (all 5 tables + FTS5 + part order)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fuzzOpArb, { minLength: 2, maxLength: 10 }),
        fc.boolean(),
        async (ops, withFtsTrigger) => {
          const sessionId = 'sess-fc-eq'
          const baseTs = 1_700_000_000_000
          const incEnv = await createTestSqliteDb({ withFts: true, withFtsTrigger })

          try {
            const session: SimSession = {
              id: sessionId,
              title: '初始会话',
              vaultId: 'vlt_1234567890abcdef',
              assistantId: 'latte',
              isPinned: false,
              systemPrompt: 'system prompt',
              providerId: 'openai',
              modelId: 'gpt-4o',
              totalInputTokens: 0,
              totalOutputTokens: 0,
              totalCacheReadInputTokens: 0,
              totalCacheWriteInputTokens: 0,
              totalCostMicros: 0,
              createdAt: baseTs,
              updatedAt: baseTs
            }
            let messages: SimMessage[] = []
            let snapshots: SimSnapshot[] = []
            let nextMsgSeq = 1
            let nextPartSeq = 1
            let maxOrder = 0
            const seenSearchTokens = new Set<string>()

            const trackTokens = (msg: SimMessage) => {
              for (const p of msg.parts) {
                const candidate =
                  p.type === 'text' && !p.data.isReasoning
                    ? String(p.data.text ?? '')
                    : p.type === 'attachment'
                      ? String(p.data.textContent ?? '')
                      : ''
                const match = candidate.match(/kw\d+/)
                if (match) seenSearchTokens.add(match[0])
              }
            }

            for (let stepIdx = 0; stepIdx < ops.length; stepIdx++) {
              const op = ops[stepIdx]!
              const stepTs = baseTs + (stepIdx + 1) * 5_000
              session.updatedAt = stepTs

              if (op.op === 'append') {
                const msgId = `m-${nextMsgSeq++}`
                const orderIndex = Math.max(0, maxOrder + op.orderJump)
                if (orderIndex > maxOrder) maxOrder = orderIndex
                const parts = op.parts.map((ps) =>
                  buildPartFromSpec(`p-${nextPartSeq++}`, msgId, sessionId, stepTs, ps)
                )
                const msg: SimMessage = {
                  id: msgId,
                  sessionId,
                  role: op.role,
                  isSummary: op.isSummary,
                  orderIndex,
                  inputTokens: op.tokens,
                  outputTokens: op.tokens !== null ? Math.floor(op.tokens / 2) : null,
                  cacheReadInputTokens: null,
                  cacheWriteInputTokens: null,
                  costMicros: op.tokens !== null ? op.tokens * 2 : null,
                  providerId: op.role === 'assistant' ? 'openai' : null,
                  modelId: op.role === 'assistant' ? 'gpt-4o' : null,
                  askId: op.role === 'assistant' ? `ask-${nextMsgSeq}` : null,
                  createdAt: stepTs,
                  parts
                }
                messages.push(msg)
                trackTokens(msg)
              } else if (op.op === 'streamMutateLatest') {
                const target = [...messages].reverse().find((m) => m.role === 'assistant')
                if (target) {
                  target.outputTokens = op.outputTokens
                  const firstText = target.parts.find((p) => p.type === 'text')
                  if (firstText) {
                    firstText.data = {
                      ...firstText.data,
                      text: `${String(firstText.data.text ?? '')}${op.appendText}`
                    }
                  } else {
                    target.parts.push(
                      buildPartFromSpec(`p-${nextPartSeq++}`, target.id, sessionId, stepTs, {
                        kind: 'text',
                        text: op.appendText,
                        extra: '',
                        tsOffsetSec: 0
                      })
                    )
                  }
                  if (op.addExtraPart) {
                    target.parts.push(
                      buildPartFromSpec(
                        `p-${nextPartSeq++}`,
                        target.id,
                        sessionId,
                        stepTs,
                        op.extraPart
                      )
                    )
                  }
                  trackTokens(target)
                }
              } else if (op.op === 'editMiddle' && messages.length > 0) {
                const idx = Math.floor(op.targetIdxRatio * messages.length)
                const target = messages[idx]!
                if (op.changeMeta) {
                  target.orderIndex = Math.max(0, target.orderIndex + op.newOrderDelta)
                  target.isSummary = !target.isSummary
                  target.costMicros = (target.costMicros ?? 0) + 17
                  target.createdAt = stepTs
                }
                if (op.mode === 'modifyText' && target.parts.length > 0) {
                  const p = target.parts[0]!
                  if (p.type === 'text') {
                    p.data = { ...p.data, text: op.partSpec.text }
                  } else if (p.type === 'tool') {
                    p.data = { ...p.data, result: op.partSpec.text }
                  } else if (p.type === 'attachment') {
                    p.data = { ...p.data, textContent: op.partSpec.text }
                  }
                } else if (op.mode === 'addPart') {
                  // Intentionally share createdAt with existing part to test same-timestamp ordering
                  const sharedTs = target.parts[0]?.createdAt ?? stepTs
                  target.parts.push(
                    buildPartFromSpec(`p-${nextPartSeq++}`, target.id, sessionId, sharedTs, {
                      ...op.partSpec,
                      tsOffsetSec: 0
                    })
                  )
                } else if (op.mode === 'deletePart' && target.parts.length > 0) {
                  target.parts.splice(0, 1)
                } else if (op.mode === 'reorderParts' && target.parts.length >= 2) {
                  // Swap first two parts WITHOUT mutating their createdAt so we specifically test
                  // pure part-order changes when two parts already share the exact same createdAt!
                  const tmp = target.parts[0]!
                  target.parts[0] = target.parts[1]!
                  target.parts[1] = tmp
                } else if (op.mode === 'replaceAllParts') {
                  target.parts = [
                    buildPartFromSpec(
                      `p-${nextPartSeq++}`,
                      target.id,
                      sessionId,
                      stepTs,
                      op.partSpec
                    )
                  ]
                }
                trackTokens(target)
              } else if (op.op === 'deleteSome' && messages.length > 0) {
                const idx = Math.floor(op.targetIdxRatio * messages.length)
                messages.splice(idx, op.deleteCount)
              } else if (op.op === 'regenerateTail') {
                if (messages.length > 0 && messages[messages.length - 1]!.role === 'assistant') {
                  messages.pop()
                }
                const msgId = `m-${nextMsgSeq++}`
                maxOrder += 1
                const msg: SimMessage = {
                  id: msgId,
                  sessionId,
                  role: 'assistant',
                  isSummary: false,
                  orderIndex: maxOrder,
                  inputTokens: 1200,
                  outputTokens: op.outputTokens,
                  cacheReadInputTokens: 600,
                  cacheWriteInputTokens: 0,
                  costMicros: 55,
                  providerId: 'deepseek',
                  modelId: 'deepseek-reasoner',
                  askId: `regen-${nextMsgSeq}`,
                  createdAt: stepTs,
                  parts: op.parts.map((ps) =>
                    buildPartFromSpec(`p-${nextPartSeq++}`, msgId, sessionId, stepTs, ps)
                  )
                }
                messages.push(msg)
                trackTokens(msg)
              } else if (op.op === 'mutateSnapshots') {
                if (op.action === 'clear') {
                  snapshots = []
                } else if (op.action === 'remove' && snapshots.length > 0) {
                  snapshots.pop()
                } else if (op.action === 'update' && snapshots.length > 0) {
                  const last = snapshots[snapshots.length - 1]!
                  last.summaryText = op.summaryText || 'updated summary'
                  last.tokenCount = op.tokenCount
                  last.createdAt = stepTs
                } else if (messages.length > 0) {
                  const covered = messages[Math.floor((messages.length - 1) / 2)]!
                  const nextAfter = messages[Math.floor((messages.length - 1) / 2) + 1]
                  snapshots.push({
                    coveredUpToMessageId: covered.id,
                    tailStartMessageId: nextAfter?.id ?? null,
                    summaryText: op.summaryText || `摘要 #${stepIdx}`,
                    messageCount: Math.floor((messages.length - 1) / 2) + 1,
                    tokenCount: op.tokenCount,
                    createdAt: stepTs
                  })
                }
              } else if (op.op === 'updateSessionMeta') {
                session.title = op.title
                session.isPinned = op.isPinned
                session.systemPrompt = op.systemPrompt
                session.totalInputTokens = op.totalTokens
              }

              const agg = cloneAggregate(session, messages, snapshots)
              await incEnv.repo.upsertAggregate(agg)

              // Verify FTS rowid alignment after EVERY single incremental step
              const midAlign = await incEnv.client.execute(`
                  SELECT COUNT(*) AS cnt
                  FROM agent_messages_fts f
                  LEFT JOIN agent_parts p ON p.rowid = f.rowid
                  WHERE p.id IS NULL OR p.id != f.part_id
                `)
              expect(Number(midAlign.rows[0]?.cnt ?? 0)).toBe(0)
            }

            // Compare FINAL incremental DB state against a brand-new empty DB written once
            const finalAgg = cloneAggregate(session, messages, snapshots)
            const freshEnv = await createTestSqliteDb({ withFts: true, withFtsTrigger })
            try {
              await freshEnv.repo.upsertAggregate(finalAgg)

              const incSnap = await readFullDbSnapshot(incEnv.client, sessionId, true)
              const freshSnap = await readFullDbSnapshot(freshEnv.client, sessionId, true)

              expect(incSnap.ftsMisalignedCount).toBe(0)
              expect(freshSnap.ftsMisalignedCount).toBe(0)
              expect(incSnap).toEqual(freshSnap)

              // Cross-check real FTS5 MATCH queries for both live & deleted tokens
              for (const tok of seenSearchTokens) {
                const expr = buildSafeFts5MatchExpr(tok, 'AND')
                if (!expr) continue
                const [incHits, freshHits] = await Promise.all([
                  incEnv.client.execute({
                    sql: `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ? ORDER BY part_id ASC`,
                    args: [expr]
                  }),
                  freshEnv.client.execute({
                    sql: `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ? ORDER BY part_id ASC`,
                    args: [expr]
                  })
                ])
                expect(incHits.rows.map((r) => String(r.part_id))).toEqual(
                  freshHits.rows.map((r) => String(r.part_id))
                )
              }
            } finally {
              freshEnv.client.close()
            }
          } finally {
            incEnv.client.close()
          }
        }
      ),
      { numRuns: 220, seed: 20261204 }
    )
  }, 120_000)

  it('handles 100KB tool output, lone surrogates, missing message.sessionId, and cold-shard same-length/emoji edits across fresh DB connections with 100% equivalence', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<'sameLengthText' | 'emojiText' | 'toolEdit' | 'middleSwap' | 'unchanged'>(
          'sameLengthText',
          'emojiText',
          'toolEdit',
          'middleSwap',
          'unchanged'
        ),
        fc.integer({ min: 0, max: 3 }),
        async (editKind, coldIdx) => {
          const sessionId = 'sess-cold-eq'
          const baseTs = 1_700_100_000_000
          const env1 = await createTestSqliteDb({ withFts: true, withFtsTrigger: true })
          const freshEnv = await createTestSqliteDb({ withFts: true, withFtsTrigger: true })
          try {
            const hugeToolResult = 'A'.repeat(102_400) + '🎉\uD83D'
            const makeColdMsgs = () =>
              [0, 1, 2, 3].map((i) => ({
                id: `mc-${i}`,
                role: i % 2 === 0 ? 'user' : 'assistant',
                isSummary: false,
                orderIndex: i,
                createdAt: baseTs + i * 1000,
                parts: [
                  {
                    id: `pc-${i}-txt`,
                    type: 'text',
                    data: { text: i === 1 ? 'cold 🎉 alpha1' : `cold msg 000${i}` },
                    createdAt: baseTs + i * 1000
                  },
                  ...(i === 2
                    ? [
                        {
                          id: `pc-${i}-tool`,
                          type: 'tool',
                          data: { name: 'read_big', result: hugeToolResult },
                          createdAt: baseTs + i * 1000
                        }
                      ]
                    : [])
                ]
              }))

            const hotMsg0 = {
              id: 'mh-4',
              sessionId,
              role: 'user',
              isSummary: false,
              orderIndex: 4,
              createdAt: baseTs + 4000,
              parts: [
                {
                  id: 'ph-4',
                  messageId: 'mh-4',
                  sessionId,
                  type: 'text',
                  data: { text: 'hot tail msg' },
                  createdAt: baseTs + 4000
                }
              ]
            }
            const coldShardsV1 = [
              {
                part: 1,
                fileName: `${sessionId}.part-0001.json`,
                minOrderIndex: 0,
                maxOrderIndex: 3,
                messageCount: 4,
                firstMessageId: 'mc-0',
                lastMessageId: 'mc-3',
                md5: 'md5-v1'
              }
            ]
            const baseSession = {
              id: sessionId,
              title: 'ColdShardEq',
              vaultId: 'vlt_1234567890abcdef',
              assistantId: 'latte',
              providerId: 'openai',
              modelId: 'gpt-4o',
              createdAt: baseTs,
              updatedAt: baseTs + 5000
            }

            // Step 1: initial write (notice cold messages omit message.sessionId to test fallback!)
            await env1.repo.upsertAggregate({
              session: baseSession,
              coldShards: coldShardsV1,
              messages: [...makeColdMsgs(), hotMsg0]
            })

            // Simulate cold restart (new Drizzle wrapper with cleared WeakMap cache if new client;
            // here we test SAME DB with mutated cold zone + new md5 AND also test missing md5!)
            const mutatedCold = makeColdMsgs()
            let nextMd5 = 'md5-v1'
            if (editKind === 'sameLengthText') {
              // Exact same length as 'cold msg 000X' or 'cold 🎉 alpha1'
              const p = mutatedCold[coldIdx]!.parts[0]!
              const oldText = String((p.data as { text: string }).text)
              p.data = { text: 'Z'.repeat(oldText.length) }
              nextMd5 = 'md5-v2-same-len'
            } else if (editKind === 'emojiText') {
              const p = mutatedCold[coldIdx]!.parts[0]!
              p.data = { text: '🦊🌸✨🚀🎉' }
              nextMd5 = 'md5-v2-emoji'
            } else if (editKind === 'toolEdit') {
              mutatedCold[2]!.parts[1]!.data = {
                name: 'read_big',
                result: 'B'.repeat(102_400) + 'ok'
              }
              nextMd5 = 'md5-v2-tool'
            } else if (editKind === 'middleSwap') {
              // Change middle message ID while keeping first='mc-0' and last='mc-3' and same count=4
              mutatedCold[1]!.id = 'mc-1-replaced'
              mutatedCold[1]!.parts[0]!.id = 'pc-1-replaced'
              nextMd5 = 'md5-v2-mid'
            }

            const hotMsg1 = {
              id: 'mh-5',
              sessionId,
              role: 'assistant',
              isSummary: false,
              orderIndex: 5,
              createdAt: baseTs + 6000,
              parts: [
                {
                  id: 'ph-5',
                  messageId: 'mh-5',
                  sessionId,
                  type: 'text',
                  data: { text: 'new tail reply 🎉' },
                  createdAt: baseTs + 6000
                }
              ]
            }

            // Simulate a brand-new cold-start client wrapper (no in-memory prevSig!) by omitting md5
            // OR passing a fresh DB handle — here we test cold-shard without md5 (legacy files)
            const coldShardsV2 = [
              {
                ...coldShardsV1[0]!,
                ...(editKind === 'unchanged' ? { md5: nextMd5 } : { md5: undefined })
              }
            ]
            const finalAggregate = {
              session: { ...baseSession, updatedAt: baseTs + 7000 },
              coldShards: coldShardsV2,
              messages: [...mutatedCold, hotMsg0, hotMsg1]
            }

            await env1.repo.upsertAggregate(finalAggregate)
            await freshEnv.repo.upsertAggregate(finalAggregate)

            const incSnap = await readFullDbSnapshot(env1.client, sessionId, true)
            const freshSnap = await readFullDbSnapshot(freshEnv.client, sessionId, true)

            expect(incSnap.ftsMisalignedCount).toBe(0)
            expect(incSnap).toEqual(freshSnap)
          } finally {
            env1.client.close()
            freshEnv.client.close()
          }
        }
      ),
      { numRuns: 40, seed: 20261205 }
    )
  }, 60_000)
})
