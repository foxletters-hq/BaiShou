import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NodeFileSystem } from '@baishou/core'
import { SessionRepository } from '@baishou/database'
import { deriveLegacyVaultId } from '@baishou/shared'
import {
  autoHealMobileDerivativeVaults,
  invalidateAutoHealRootCache,
  resetAutoHealMemoryStateForTest
} from '../apps/mobile/src/services/mobile-vault-auto-heal.service'
import {
  ensureAgentMessagesFtsRowidAligned,
  verifyAgentMessagesFtsRowidAligned
} from '../packages/database/src/agent-fts-migration'
import {
  createRealAgentSqliteContext,
  type RealAgentSqliteContext
} from '../benchmarks/helpers/real-sqlite.helper'

/**
 * E2E 场景 5（P1）：
 * 双端「大对话（>200 条）删/改/搜 FTS5 一致性 + 归档导入/切存储根自愈缓存失效」端到端回归。
 * 使用真实磁盘 SQLite (FTS5 + rowid triggers) + 真实临时文件系统 + SessionRepository +
 * autoHealMobileDerivativeVaults + invalidateAutoHealRootCache。
 */
describe('E2E Scenario 5 (P1): Large conversation (>200 msgs) FTS5 CRUD consistency & archive/root-switch auto-heal cache invalidation', () => {
  const vaultId = deriveLegacyVaultId('Personal')

  let sqliteCtx: RealAgentSqliteContext
  let tempRootA: string
  let tempRootB: string
  let nodeFs: NodeFileSystem

  beforeEach(async () => {
    resetAutoHealMemoryStateForTest()
    sqliteCtx = await createRealAgentSqliteContext('baishou-e2e-s5-')
    tempRootA = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-e2e-s5-rootA-'))
    tempRootB = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-e2e-s5-rootB-'))
    nodeFs = new NodeFileSystem()
  })

  afterEach(async () => {
    resetAutoHealMemoryStateForTest()
    await sqliteCtx.close()
    await fs.rm(tempRootA, { recursive: true, force: true })
    await fs.rm(tempRootB, { recursive: true, force: true })
  })

  it('maintains strict FTS5 rowid alignment across >220-message insert, edit, single delete, and tail truncate', async () => {
    const repo = new SessionRepository(sqliteCtx.db)
    const sessionId = 'e2e-s5-large-fts-220'
    const TOTAL_MESSAGES = 220

    const messages = Array.from({ length: TOTAL_MESSAGES }, (_, idx) => {
      const msgId = `${sessionId}-m-${idx}`
      const role = idx % 2 === 0 ? ('user' as const) : ('assistant' as const)
      const parts: Array<{
        id: string
        messageId: string
        sessionId: string
        type: 'text'
        data: Record<string, unknown>
        createdAt: Date
      }> = []

      // 每 10 条偶数助手消息附加一条思考内容（绝不应进入 FTS）
      if (idx % 10 === 1) {
        parts.push({
          id: `${msgId}-reasoning`,
          messageId: msgId,
          sessionId,
          type: 'text',
          data: {
            text: `Hidden internal reasoning secretthought${idx} should never index`,
            isReasoning: true
          },
          createdAt: new Date(1_780_000_000_000 + idx * 1000)
        })
      }

      // 混合验证布尔 false 与字符串 'false' 兼容过滤
      parts.push({
        id: `${msgId}-text`,
        messageId: msgId,
        sessionId,
        type: 'text',
        data: {
          text: `Large conversation entry #${idx} containing uniqueindexmark${idx} for search verification.`,
          isReasoning: idx === 150 ? 'false' : false
        },
        createdAt: new Date(1_780_000_000_000 + idx * 1000)
      })

      return {
        id: msgId,
        sessionId,
        role,
        isSummary: false,
        orderIndex: idx,
        providerId: 'demo-provider',
        modelId: 'demo-model',
        createdAt: new Date(1_780_000_000_000 + idx * 1000),
        parts
      }
    })

    await repo.upsertAggregate({
      session: {
        id: sessionId,
        title: 'Large FTS5 Regression Session',
        vaultId,
        assistantId: 'latte',
        isPinned: false,
        providerId: 'demo-provider',
        modelId: 'demo-model',
        totalInputTokens: 5000,
        totalOutputTokens: 5000,
        totalCacheReadInputTokens: 0,
        totalCacheWriteInputTokens: 0,
        totalCostMicros: 1000,
        createdAt: new Date(1_780_000_000_000),
        updatedAt: new Date(1_780_000_300_000)
      },
      messages,
      snapshots: []
    } as never)

    // 1. 初始搜索：验证 220 条正常文本（含 isReasoning='false' 的 #150）全部可搜，且思考内容未被索引
    const hit150 = await sqliteCtx.executeSql(
      `SELECT part_id, message_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ?`,
      ['uniqueindexmark150']
    )
    expect(hit150.rows).toHaveLength(1)
    expect(hit150.rows[0]?.message_id).toBe(`${sessionId}-m-150`)

    const hitReasoning = await sqliteCtx.executeSql(
      `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ?`,
      ['secretthought1']
    )
    expect(hitReasoning.rows).toHaveLength(0)

    const initialFtsCount = await sqliteCtx.executeSql(
      `SELECT COUNT(*) AS cnt FROM agent_messages_fts WHERE session_id = ?`,
      [sessionId]
    )
    expect(Number(initialFtsCount.rows[0]?.cnt)).toBe(TOTAL_MESSAGES)

    // 2. 编辑第 150 条消息：旧词立即消失，新词立即可搜
    await repo.updateMessageTextPart(
      `${sessionId}-m-150`,
      'Rewritten message #150 with freshftsmarker150 replacement.'
    )
    const oldHit150 = await sqliteCtx.executeSql(
      `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ?`,
      ['uniqueindexmark150']
    )
    expect(oldHit150.rows).toHaveLength(0)

    const newHit150 = await sqliteCtx.executeSql(
      `SELECT part_id, message_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ?`,
      ['freshftsmarker150']
    )
    expect(newHit150.rows).toHaveLength(1)
    expect(newHit150.rows[0]?.message_id).toBe(`${sessionId}-m-150`)

    // 3. 删除单条消息 #150：触发 rowid 精准清理，搜索归零
    await repo.deleteMessage(sessionId, `${sessionId}-m-150`)
    const afterDelete150 = await sqliteCtx.executeSql(
      `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ?`,
      ['freshftsmarker150']
    )
    expect(afterDelete150.rows).toHaveLength(0)

    // 4. 截断删除 #180 及之后 40 条消息：验证无残留幽灵 FTS 行，且 #0..#179（除 #150）全部健在
    await repo.deleteMessageAndFollowing(sessionId, `${sessionId}-m-180`)
    const remainingFtsCount = await sqliteCtx.executeSql(
      `SELECT COUNT(*) AS cnt FROM agent_messages_fts WHERE session_id = ?`,
      [sessionId]
    )
    expect(Number(remainingFtsCount.rows[0]?.cnt)).toBe(179)

    const truncatedHit = await sqliteCtx.executeSql(
      `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ?`,
      ['uniqueindexmark219']
    )
    expect(truncatedHit.rows).toHaveLength(0)

    const survivingHit = await sqliteCtx.executeSql(
      `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ?`,
      ['uniqueindexmark179']
    )
    expect(survivingHit.rows).toHaveLength(1)

    // 5. 校验 agent_messages_fts.rowid 与 agent_parts.rowid 100% 一一对齐，且幂等迁移不再重复执行
    expect(await verifyAgentMessagesFtsRowidAligned(sqliteCtx.executeSql)).toBe(true)
    expect(
      await verifyAgentMessagesFtsRowidAligned(sqliteCtx.executeSql, { sampleOnly: true })
    ).toBe(true)
    expect(await ensureAgentMessagesFtsRowidAligned(sqliteCtx.executeSql)).toBe(false)
  })

  it('invalidates clean auto-heal root cache on archive import and storage root switch while preserving populated vaults', async () => {
    // 1. 准备干净的存储根 rootA（仅有真实 Personal 小窝与注册表）
    await fs.mkdir(path.join(tempRootA, 'Personal', 'Journals', '2026', '06'), { recursive: true })
    await fs.writeFile(
      path.join(tempRootA, 'Personal', 'Journals', '2026', '06', '2026-06-01.md'),
      '---\nid: 1\ndate: 2026-06-01\n---\nAlice authentic personal diary.\n',
      'utf8'
    )
    await fs.writeFile(
      path.join(tempRootA, 'vault_registry.json'),
      JSON.stringify(
        [
          {
            id: deriveLegacyVaultId('Personal'),
            name: 'Personal',
            createdAt: '2026-06-01T00:00:00.000Z'
          }
        ],
        null,
        2
      ),
      'utf8'
    )

    // 首次自愈：确认干净，写入 cleanAutoHealRootsMemory 快路径缓存
    const firstHeal = await autoHealMobileDerivativeVaults({
      fileSystem: nodeFs,
      storageRoot: tempRootA,
      activeVaultName: 'Personal'
    })
    expect(firstHeal.healed).toBe(false)
    expect(firstHeal.removedVaults).toEqual([])

    // 2. 模拟同进程归档导入在 rootA 落盘空壳衍生小窝 Personal42（DERIVATIVE_DIR_PATTERN 要求 2+ 位数字）与脏注册表条目
    await fs.mkdir(path.join(tempRootA, 'Personal42', 'Sessions'), { recursive: true })
    await fs.writeFile(
      path.join(tempRootA, 'vault_registry.json'),
      JSON.stringify(
        [
          {
            id: deriveLegacyVaultId('Personal'),
            name: 'Personal',
            createdAt: '2026-06-01T00:00:00.000Z'
          },
          {
            id: deriveLegacyVaultId('Personal42'),
            name: 'Personal42',
            createdAt: '2026-06-02T00:00:00.000Z'
          }
        ],
        null,
        2
      ),
      'utf8'
    )

    // 未失效前命中干净缓存直接跳过
    const cachedSkip = await autoHealMobileDerivativeVaults({
      fileSystem: nodeFs,
      storageRoot: tempRootA,
      activeVaultName: 'Personal'
    })
    expect(cachedSkip.healed).toBe(false)

    // 归档导入后调用 invalidateAutoHealRootCache → 立刻重新扫描并清理空壳 Personal42
    invalidateAutoHealRootCache(tempRootA)
    const healedAfterImport = await autoHealMobileDerivativeVaults({
      fileSystem: nodeFs,
      storageRoot: tempRootA,
      activeVaultName: 'Personal'
    })
    expect(healedAfterImport.healed).toBe(true)
    expect(healedAfterImport.removedVaults).toContain('Personal42')
    await expect(fs.stat(path.join(tempRootA, 'Personal42'))).rejects.toThrow()
    // 真实 Personal 日记完好无损
    const keptDiary = await fs.readFile(
      path.join(tempRootA, 'Personal', 'Journals', '2026', '06', '2026-06-01.md'),
      'utf8'
    )
    expect(keptDiary).toContain('Alice authentic personal diary.')

    // 3. 切换存储根到 rootB：同时包含空壳 Personal99 与含真实日记的 Personal12
    await fs.mkdir(path.join(tempRootB, 'Personal', 'Journals'), { recursive: true })
    await fs.mkdir(path.join(tempRootB, 'Personal99', 'Sessions'), { recursive: true })
    await fs.mkdir(path.join(tempRootB, 'Personal12', 'Journals', '2026', '06'), {
      recursive: true
    })
    await fs.writeFile(
      path.join(tempRootB, 'Personal12', 'Journals', '2026', '06', '2026-06-03.md'),
      '---\nid: 2\ndate: 2026-06-03\n---\nReal content inside Personal12 must never be deleted.\n',
      'utf8'
    )
    await fs.writeFile(
      path.join(tempRootB, 'vault_registry.json'),
      JSON.stringify(
        [
          { id: deriveLegacyVaultId('Personal'), name: 'Personal' },
          { id: deriveLegacyVaultId('Personal99'), name: 'Personal99' },
          { id: deriveLegacyVaultId('Personal12'), name: 'Personal12' }
        ],
        null,
        2
      ),
      'utf8'
    )

    invalidateAutoHealRootCache()
    const rootBHeal = await autoHealMobileDerivativeVaults({
      fileSystem: nodeFs,
      storageRoot: tempRootB,
      activeVaultName: 'Personal'
    })
    expect(rootBHeal.healed).toBe(true)
    expect(rootBHeal.removedVaults).toContain('Personal99')
    expect(rootBHeal.removedVaults).not.toContain('Personal12')
    await expect(fs.stat(path.join(tempRootB, 'Personal99'))).rejects.toThrow()
    const preserved = await fs.readFile(
      path.join(tempRootB, 'Personal12', 'Journals', '2026', '06', '2026-06-03.md'),
      'utf8'
    )
    expect(preserved).toContain('Real content inside Personal12 must never be deleted.')
  })
})
