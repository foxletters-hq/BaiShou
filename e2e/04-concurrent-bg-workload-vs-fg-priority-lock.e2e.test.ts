import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SessionRepository,
  SettingsRepository,
  ShadowIndexRepository,
  waitForExpoAgentDatabaseIdle,
  withExpoAgentDatabaseLock,
  withExpoAgentDatabaseLockAndBusyRetry,
  type UpsertShadowIndexPayload
} from '@baishou/database'
import { deriveLegacyVaultId, logger } from '@baishou/shared'
import {
  createRealAgentSqliteContext,
  createRealShadowSqliteContext,
  type RealAgentSqliteContext,
  type RealShadowSqliteContext
} from '../benchmarks/helpers/real-sqlite.helper'

/**
 * E2E 场景 4（P1）：
 * 后台大批量嵌入/图谱/水合并发时，前台高优读写无队头阻塞与慢锁告警端到端验证。
 * 使用真实磁盘 Agent SQLite + 真实磁盘 Shadow Index SQLite + SessionRepository(low/high) +
 * SettingsRepository + ShadowIndexRepository + withExpoAgentDatabaseLockAndBusyRetry。
 */
describe('E2E Scenario 4 (P1): Concurrent background embedding/graph/hydration vs foreground high-priority R/W without HOL blocking or slow locks', () => {
  const vaultId = deriveLegacyVaultId('Personal')

  let agentCtx: RealAgentSqliteContext
  let shadowCtx: RealShadowSqliteContext

  beforeEach(async () => {
    agentCtx = await createRealAgentSqliteContext('baishou-e2e-s4-agent-')
    shadowCtx = await createRealShadowSqliteContext('baishou-e2e-s4-shadow-')
  })

  afterEach(async () => {
    await waitForExpoAgentDatabaseIdle()
    await agentCtx.close()
    await shadowCtx.close()
    vi.restoreAllMocks()
  })

  it('preempts queued low-priority hydration/graph writes for foreground high-priority reads/writes with zero slow-lock warnings', async () => {
    const warnSpy = vi.spyOn(logger, 'warn')

    const fgSessionRepo = new SessionRepository(agentCtx.db, { lockPriority: 'high' })
    const bgSessionRepo = fgSessionRepo.withLockPriority('low')
    const settingsRepo = new SettingsRepository(agentCtx.db)
    const shadowRepo = new ShadowIndexRepository(shadowCtx.db, vaultId)

    // 1. 预置前台要读取的会话与设置，以及 400 篇待回填 embed_content_hash 的日记
    const fgSessionId = 'e2e-s4-fg-session'
    await fgSessionRepo.upsertSession({
      id: fgSessionId,
      title: 'Foreground Active Chat',
      vaultId,
      assistantId: 'latte',
      providerId: 'demo-provider',
      modelId: 'demo-model'
    })
    await fgSessionRepo.insertMessageWithParts(
      {
        id: 'fg-m0',
        sessionId: fgSessionId,
        role: 'user',
        orderIndex: 0,
        createdAt: new Date('2026-06-02T09:00:00.000Z')
      },
      [
        {
          id: 'fg-p0',
          type: 'text',
          data: { text: 'Foreground diary question', isReasoning: false }
        }
      ]
    )
    await settingsRepo.set('feature_settings', { theme: 'light', fontSize: 15 })

    const diaryPayloads: UpsertShadowIndexPayload[] = Array.from({ length: 400 }, (_, idx) => {
      const dateObj = new Date(Date.UTC(2025, 0, 1 + idx, 8, 0, 0))
      const iso = dateObj.toISOString()
      const day = iso.slice(0, 10)
      return {
        date: iso,
        createdAt: iso,
        updatedAt: iso,
        contentHash: `s4-hash-${idx}`,
        isFavorite: false,
        hasMedia: false,
        rawContent: `Diary entry #${idx} for concurrent background embedding benchmark.`,
        tags: 'daily',
        filePath: `Journals/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}.md`
      }
    })
    const diaryRowIds = await shadowRepo.batchUpsert(diaryPayloads)
    expect(diaryRowIds).toHaveLength(400)

    // 2. 同时发射 3 路高并发后台负载：
    //    (a) 低优会话批量水合 (10 个会话)
    //    (b) 低优模拟图谱抽取批次 (12 次低优临界区)
    //    (c) 影子索引 400 条日记 embed_content_hash 批量回填
    const events: string[] = []
    let bgGraphDoneCount = 0

    const bgHydrationPromises = Array.from({ length: 10 }, (_, idx) =>
      bgSessionRepo.upsertAggregate({
        session: {
          id: `bg-hydrated-${idx}`,
          title: `Background Hydrated #${idx}`,
          vaultId,
          assistantId: 'latte',
          isPinned: false,
          providerId: 'demo-provider',
          modelId: 'demo-model',
          totalInputTokens: 100,
          totalOutputTokens: 100,
          totalCacheReadInputTokens: 0,
          totalCacheWriteInputTokens: 0,
          totalCostMicros: 10,
          createdAt: new Date('2026-06-02T08:00:00.000Z'),
          updatedAt: new Date('2026-06-02T08:00:00.000Z')
        },
        messages: [
          {
            id: `bg-hydrated-${idx}-m0`,
            sessionId: `bg-hydrated-${idx}`,
            role: 'user',
            isSummary: false,
            orderIndex: 0,
            createdAt: new Date('2026-06-02T08:00:00.000Z'),
            parts: [
              {
                id: `bg-hydrated-${idx}-p0`,
                messageId: `bg-hydrated-${idx}-m0`,
                sessionId: `bg-hydrated-${idx}`,
                type: 'text',
                data: { text: `Hydrated content #${idx}`, isReasoning: false },
                createdAt: new Date('2026-06-02T08:00:00.000Z')
              }
            ]
          }
        ],
        snapshots: []
      } as never)
    )

    const bgGraphPromises = Array.from({ length: 12 }, (_, idx) =>
      withExpoAgentDatabaseLock(
        agentCtx.db,
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 4))
          bgGraphDoneCount += 1
          events.push(`bg-graph-${idx}`)
        },
        'low',
        `e2e-bg-graph-${idx}`
      )
    )

    const bgShadowBackfill = shadowRepo.updateEmbedContentHashes(
      diaryRowIds.map((id, idx) => ({
        id,
        embedContentHash: `embed-sha256-${String(idx).padStart(4, '0')}`
      }))
    )

    // 3. 在后台任务排队期间并发执行前台高优操作（读消息、写设置、前台保存新日记）
    await new Promise((resolve) => setTimeout(resolve, 2))
    const fgStartMs = performance.now()

    const [fgMessages, fgSettingsBefore, fgDiaryRowId] = await Promise.all([
      fgSessionRepo.getMessagesBySession(fgSessionId, 50, 0).then((rows) => {
        events.push(`fg-chat-read@bgDone=${bgGraphDoneCount}`)
        return rows
      }),
      settingsRepo.get<{ theme: string; fontSize: number }>('feature_settings'),
      shadowRepo.upsert({
        date: '2026-06-02T12:00:00.000Z',
        createdAt: '2026-06-02T12:00:00.000Z',
        updatedAt: '2026-06-02T12:00:00.000Z',
        contentHash: 'fg-live-diary-hash',
        isFavorite: true,
        hasMedia: false,
        rawContent: 'Alice wrote a foreground diary entry while background embedding ran.',
        tags: 'foreground',
        filePath: 'Journals/2026/06/2026-06-02.md'
      })
    ])

    await settingsRepo.set('feature_settings', { theme: 'dark', fontSize: 16 })
    const fgElapsedMs = performance.now() - fgStartMs
    const bgDoneWhenFgFinished = bgGraphDoneCount

    await Promise.all([...bgHydrationPromises, ...bgGraphPromises, bgShadowBackfill])
    await waitForExpoAgentDatabaseIdle()

    // 4. 断言：前台未被全部后台任务队头阻塞、无任何慢锁告警、数据全部落库一致
    expect(fgMessages).toHaveLength(1)
    expect(fgSettingsBefore).toEqual({ theme: 'light', fontSize: 15 })
    expect(fgDiaryRowId).toBeGreaterThan(0)
    expect(fgElapsedMs).toBeLessThan(800)
    // 前台在全部 12 路后台图谱写完之前已抢占完成
    expect(bgDoneWhenFgFinished).toBeLessThan(12)

    const slowLockWarnings = warnSpy.mock.calls.filter((call) =>
      String(call[0] ?? '').includes('[ExpoAgentDbLock] slow lock')
    )
    expect(slowLockWarnings).toHaveLength(0)

    // 校验所有前台与后台写入最终一致性
    expect(await settingsRepo.get('feature_settings')).toEqual({ theme: 'dark', fontSize: 16 })
    expect(await shadowRepo.count()).toBe(401)
    const fgDiary = await shadowRepo.findByDate('2026-06-02T12:00:00.000Z')
    expect(fgDiary?.rawContent).toContain('foreground diary entry')
    const allSessions = await fgSessionRepo.findAllSessions(50, 0, undefined, undefined, vaultId)
    expect(allSessions.length).toBe(11)
  })

  it('releases the DB lock during SQLITE_BUSY backoff so foreground high-priority work runs immediately', async () => {
    const order: string[] = []
    let lowAttempts = 0

    const lowBusyJob = withExpoAgentDatabaseLockAndBusyRetry(
      agentCtx.db,
      async () => {
        lowAttempts += 1
        order.push(`low-attempt-${lowAttempts}`)
        if (lowAttempts === 1) {
          throw new Error('SQLITE_BUSY: database is locked')
        }
        return 'low-recovered'
      },
      'low',
      'e2e-low-busy-job',
      { maxAttempts: 3, baseDelayMs: 40 }
    )

    // 等 low 首次失败进入锁外退避睡眠（40ms），期间发射前台高优请求
    await new Promise((resolve) => setTimeout(resolve, 10))
    const fgStart = performance.now()
    const fgResult = await withExpoAgentDatabaseLockAndBusyRetry(
      agentCtx.db,
      async () => {
        order.push('high-during-backoff')
        return 'high-ok'
      },
      'high',
      'e2e-high-during-backoff'
    )
    const fgDurationMs = performance.now() - fgStart

    const lowResult = await lowBusyJob
    expect(fgResult).toBe('high-ok')
    expect(lowResult).toBe('low-recovered')
    // 前台必须在低优第 2 次重试之前插队完成，而非被持锁退避堵住
    expect(order).toEqual(['low-attempt-1', 'high-during-backoff', 'low-attempt-2'])
    expect(fgDurationMs).toBeLessThan(35)
  })
})
