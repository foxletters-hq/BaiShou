import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionRepository } from '@baishou/database'
import { deriveLegacyVaultId } from '@baishou/shared'
import {
  applyCacheToWindow,
  computeInitialRoundWindowStart
} from '../apps/mobile/src/utils/chat-round-pagination'
import {
  createInitialSessionSwitchRevealState,
  reduceScrollSettleFallback,
  reduceSessionSwitchEffectStep,
  reduceSessionSwitchLayoutTransition
} from '../apps/mobile/src/screens/AgentScreen/components/session-switch-reveal.state'
import { mapSessionMessageFromDb } from '../apps/mobile/src/utils/map-session-message.util'
import {
  captureMobileSessionCacheToken,
  clearAllMobileSessionCaches,
  mobileSessionMessageCache,
  mobileSessionMetaCache
} from '../apps/mobile/src/utils/mobile-session-cache'
import {
  createRealAgentSqliteContext,
  type RealAgentSqliteContext
} from '../benchmarks/helpers/real-sqlite.helper'

/**
 * E2E 场景 3（P0）：
 * 移动端「高速连续切换 10 个冷热混合长会话（含跨伙伴 + >600ms 慢加载）」防闪跳、
 * 滚底定位与首帧延迟指标（热命中 < 150ms）端到端验证。
 */
describe('E2E Scenario 3 (P0): Rapid 10 cold/hot mixed long-session switches (cross-assistant + >600ms slow load)', () => {
  const vaultId = deriveLegacyVaultId('Personal')
  const assistants = ['latte', 'assistant-planner', 'assistant-reviewer'] as const
  const SESSION_COUNT = 10
  const MESSAGES_PER_SESSION = 48

  let sqliteCtx: RealAgentSqliteContext
  let sessionRepo: SessionRepository

  beforeEach(async () => {
    clearAllMobileSessionCaches()
    sqliteCtx = await createRealAgentSqliteContext('baishou-e2e-s3-')
    sessionRepo = new SessionRepository(sqliteCtx.db)

    // 在真实 SQLite 中预置 10 个长会话（每个 48 条消息，跨 3 个伙伴）
    for (let s = 0; s < SESSION_COUNT; s += 1) {
      const sessionId = `rapid-sess-${String(s).padStart(2, '0')}`
      const assistantId = assistants[s % assistants.length]!
      const updatedAt = new Date(1_780_000_000_000 + s * 60_000)

      await sessionRepo.upsertAggregate({
        session: {
          id: sessionId,
          title: `Long Session #${s}`,
          vaultId,
          assistantId,
          isPinned: false,
          providerId: 'demo-provider',
          modelId: `demo-model-${s % 2}`,
          totalInputTokens: 2000 + s * 100,
          totalOutputTokens: 1500 + s * 50,
          totalCacheReadInputTokens: 0,
          totalCacheWriteInputTokens: 0,
          totalCostMicros: 300,
          createdAt: new Date(updatedAt.getTime() - 120_000),
          updatedAt
        },
        messages: Array.from({ length: MESSAGES_PER_SESSION }, (_, idx) => {
          const msgId = `${sessionId}-m-${idx}`
          const role = idx % 2 === 0 ? 'user' : 'assistant'
          return {
            id: msgId,
            sessionId,
            role,
            isSummary: false,
            orderIndex: idx,
            providerId: 'demo-provider',
            modelId: `demo-model-${s % 2}`,
            createdAt: new Date(updatedAt.getTime() - (MESSAGES_PER_SESSION - idx) * 1000),
            parts: [
              {
                id: `${msgId}-p`,
                messageId: msgId,
                sessionId,
                type: 'text',
                data: {
                  text: `[${sessionId}|${assistantId}] ${role} turn #${idx}`,
                  isReasoning: false
                },
                createdAt: new Date(updatedAt.getTime() - (MESSAGES_PER_SESSION - idx) * 1000)
              }
            ]
          }
        }),
        snapshots: []
      } as never)
    }
  })

  afterEach(async () => {
    clearAllMobileSessionCaches()
    await sqliteCtx.close()
  })

  it('switches across 10 mixed hot/cold long sessions with zero cross-session bleed, bottom-aligned windows, <150ms hot latency, and safe >600ms slow-load cancellation', async () => {
    // 1. 预热 5 个偶数会话到消息 LRU 缓存（热），5 个奇数会话留在冷态（仅在 SQLite）
    for (let s = 0; s < SESSION_COUNT; s += 2) {
      const sessionId = `rapid-sess-${String(s).padStart(2, '0')}`
      const rows = await sessionRepo.getMessagesBySession(sessionId, 60, 0)
      const mapped = rows.map((m) => mapSessionMessageFromDb(m as never))
      mobileSessionMessageCache.set(sessionId, {
        vaultId,
        messages: mapped as never,
        loadedFromEnd: mapped.length,
        fetchHasMore: true,
        compactionAnchor: null,
        compactionAnchorResolved: true
      })
    }

    // 预热元信息缓存，并验证 patch() 对未缓存会话绝不写入缺 assistantId 的半残条目
    const coldPatchResult = mobileSessionMetaCache.patch(vaultId, 'rapid-sess-09', {
      providerId: 'demo-provider',
      modelId: 'demo-model-override'
    })
    expect(coldPatchResult).toBe(false)
    expect(mobileSessionMetaCache.get(vaultId, 'rapid-sess-09')).toBeUndefined()

    const allSessions = await sessionRepo.findAllSessions(20, 0, undefined, undefined, vaultId)
    mobileSessionMetaCache.primeMany(vaultId, allSessions as never)

    // 2. 模拟移动端切会话协调器：联动真实 session-switch-reveal 状态机、reloadEpoch、伙伴切换与滚底对齐
    let activeSessionId: string | null = null
    let activeAssistantId: string | null = null
    let activeDisplayMessages: ReturnType<typeof mapSessionMessageFromDb>[] = []
    let activeHasMore = false
    let reloadEpoch = 0
    let revealState = createInitialSessionSwitchRevealState(null)
    const pendingSlowPromises: Promise<void>[] = []
    const hotSwitchLatenciesMs: number[] = []
    const settledBottomOrderIndexes: number[] = []

    const switchToSession = async (
      targetSessionId: string,
      options?: { simulatedSlowLoadMs?: number; awaitLoad?: boolean }
    ) => {
      const switchStart = performance.now()
      reloadEpoch += 1
      const myEpoch = reloadEpoch
      activeSessionId = targetSessionId

      // 伙伴切换：优先读完整元信息缓存，未命中则回源 DB
      const meta = mobileSessionMetaCache.get(vaultId, targetSessionId)
      const expectedAssistantId =
        meta?.assistantId ??
        allSessions.find((s) => s.id === targetSessionId)?.assistantId ??
        'latte'
      activeAssistantId = expectedAssistantId

      // 热路径：LRU 命中直接即时展示最后 6 轮（走 reveal 状态机 snap_visible，无人工遮罩延迟）
      const cached = mobileSessionMessageCache.get(vaultId, targetSessionId)
      if (cached) {
        const startRound = computeInitialRoundWindowStart(cached.messages as never)
        const windowed = applyCacheToWindow(
          cached.messages as never,
          startRound,
          cached.fetchHasMore
        )
        activeDisplayMessages = windowed.display as never
        activeHasMore = windowed.hasMore

        const layoutStep = reduceSessionSwitchLayoutTransition(revealState, {
          sessionId: targetSessionId,
          messagesCount: activeDisplayMessages.length,
          isSessionLoading: false,
          isStreaming: false,
          isCachedSessionSwitch: true
        })
        revealState = layoutStep.state
        expect(layoutStep.action.type).toBe('snap_visible')
        expect(revealState.isVisible).toBe(true)
        expect(revealState.showLoadingHint).toBe(false)

        hotSwitchLatenciesMs.push(performance.now() - switchStart)
        return { source: 'cache' as const }
      }

      // 冷路径：先隐藏并展示流光提示，加载期间绝不提前揭露空白屏
      const coldLayout = reduceSessionSwitchLayoutTransition(revealState, {
        sessionId: targetSessionId,
        messagesCount: 0,
        isSessionLoading: true,
        isStreaming: false,
        isCachedSessionSwitch: false
      })
      revealState = coldLayout.state
      expect(revealState.isVisible).toBe(false)
      expect(revealState.showLoadingHint).toBe(true)

      const loadingStep = reduceSessionSwitchEffectStep(revealState, {
        sessionId: targetSessionId,
        pendingSwitchSessionId: null,
        messagesCount: 0,
        isSessionLoading: true,
        isStreaming: false,
        isCachedSessionSwitch: false,
        scrollSettledSessionId: null
      })
      revealState = loadingStep.state
      // >600ms 慢加载期间绝不启用兜底定时器提前揭露空白屏
      expect(loadingStep.needsScrollSettleFallback).toBe(false)
      expect(reduceScrollSettleFallback(revealState, true).state.isVisible).toBe(false)

      // 异步查真实 SQLite（可模拟 >600ms 慢加载）
      const token = captureMobileSessionCacheToken(targetSessionId)
      const loadPromise = (async () => {
        if (options?.simulatedSlowLoadMs) {
          await new Promise((resolve) => setTimeout(resolve, options.simulatedSlowLoadMs))
        }
        const rows = await sessionRepo.getMessagesBySession(targetSessionId, 60, 0)
        const mapped = rows.map((m) => mapSessionMessageFromDb(m as never))

        // 写回缓存仍受代际令牌保护
        mobileSessionMessageCache.setIfCurrent(
          targetSessionId,
          {
            vaultId,
            messages: mapped as never,
            loadedFromEnd: mapped.length,
            fetchHasMore: true,
            compactionAnchor: null,
            compactionAnchorResolved: true
          },
          token
        )

        // 若加载期间用户已经切到其他会话，绝不覆盖前台展示（防串屏！）
        if (myEpoch !== reloadEpoch || activeSessionId !== targetSessionId) {
          return
        }

        const startRound = computeInitialRoundWindowStart(mapped as never)
        const windowed = applyCacheToWindow(mapped as never, startRound, true)
        activeDisplayMessages = windowed.display as never
        activeHasMore = windowed.hasMore

        // 数据就绪且父级滚底完成后，状态机解除遮罩、淡入可见
        const settledStep = reduceSessionSwitchEffectStep(revealState, {
          sessionId: targetSessionId,
          pendingSwitchSessionId: null,
          messagesCount: activeDisplayMessages.length,
          isSessionLoading: false,
          isStreaming: false,
          isCachedSessionSwitch: false,
          scrollSettledSessionId: targetSessionId
        })
        revealState = settledStep.state
        expect(revealState.isVisible).toBe(true)
        expect(revealState.showLoadingHint).toBe(false)
      })()

      pendingSlowPromises.push(loadPromise)
      if (options?.awaitLoad !== false) {
        await loadPromise
      }
      return { source: 'db' as const }
    }

    // 3. 高速交错切换全部 10 个会话：
    // 先触发一个 >600ms 的冷会话慢加载（rapid-sess-01），不等待它完成即连续快切其余会话！
    await switchToSession('rapid-sess-01', { simulatedSlowLoadMs: 650, awaitLoad: false })

    // 连续高速切换：热 → 冷 → 热 → 热 → 冷 → 热 → 冷 → 热 → 冷（全部 10 个不同会话，跨 3 伙伴）
    const rapidSequence = [
      'rapid-sess-00',
      'rapid-sess-03',
      'rapid-sess-02',
      'rapid-sess-04',
      'rapid-sess-05',
      'rapid-sess-06',
      'rapid-sess-07',
      'rapid-sess-08',
      'rapid-sess-09'
    ]

    for (const sid of rapidSequence) {
      const expectedIndex = Number(sid.slice(-2))
      const expectedAssistant = assistants[expectedIndex % assistants.length]!
      await switchToSession(sid, { awaitLoad: true })

      // 每次落定后严格断言：零串屏、伙伴正确、窗口对齐到最新底部消息
      expect(activeSessionId).toBe(sid)
      expect(activeAssistantId).toBe(expectedAssistant)
      expect(activeDisplayMessages.length).toBeGreaterThan(0)
      expect(activeHasMore).toBe(true)

      const tailMessage = activeDisplayMessages[activeDisplayMessages.length - 1]!
      expect(tailMessage.id).toBe(`${sid}-m-${MESSAGES_PER_SESSION - 1}`)
      expect(tailMessage.content).toContain(`[${sid}|${expectedAssistant}]`)
      expect(tailMessage.orderIndex).toBe(MESSAGES_PER_SESSION - 1)
      settledBottomOrderIndexes.push(tailMessage.orderIndex!)
    }

    // 4. 等待之前 >600ms 慢加载的 rapid-sess-01 迟到返回，断言它绝未污染当前活跃会话 rapid-sess-09！
    await Promise.all(pendingSlowPromises)
    expect(activeSessionId).toBe('rapid-sess-09')
    expect(activeAssistantId).toBe(assistants[9 % assistants.length])
    expect(activeDisplayMessages[activeDisplayMessages.length - 1]!.id).toBe(
      `rapid-sess-09-m-${MESSAGES_PER_SESSION - 1}`
    )

    // 5. 再对已落定在 LRU 中的热会话执行一次切换，验证全部热切首帧延迟严格 < 150ms
    const revisit = await switchToSession('rapid-sess-08', { awaitLoad: true })
    expect(revisit.source).toBe('cache')
    expect(activeDisplayMessages[activeDisplayMessages.length - 1]!.id).toBe(
      `rapid-sess-08-m-${MESSAGES_PER_SESSION - 1}`
    )

    expect(hotSwitchLatenciesMs.length).toBeGreaterThanOrEqual(6)
    const maxHotLatencyMs = Math.max(...hotSwitchLatenciesMs)
    expect(maxHotLatencyMs).toBeLessThan(150)
    expect(settledBottomOrderIndexes.every((idx) => idx === MESSAGES_PER_SESSION - 1)).toBe(true)
  })
})
