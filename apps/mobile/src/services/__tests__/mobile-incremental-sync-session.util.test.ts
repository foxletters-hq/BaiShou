import { describe, expect, it } from 'vitest'
import {
  INTERRUPTED_SYNC_SESSION_MAX_AGE_MS,
  isInterruptedSyncSessionResumable,
  shouldClearInterruptedSyncSessionOnPlan
} from '../mobile-incremental-sync-session.util'

describe('mobile-incremental-sync-session.util', () => {
  const now = 1_700_000_000_000

  it('always clears interrupted session when pendingChangeCount is 0', () => {
    expect(
      shouldClearInterruptedSyncSessionOnPlan(
        {
          startedAt: now - 10_000,
          updatedAt: now - 5_000,
          total: 364,
          completed: 358,
          mode: 'sync'
        },
        364,
        0,
        now
      )
    ).toBe(true)

    expect(
      shouldClearInterruptedSyncSessionOnPlan(
        {
          startedAt: now - 10_000,
          updatedAt: now - 5_000,
          total: 10,
          completed: 4,
          mode: 'sync',
          scope: 'changes'
        },
        120,
        0,
        now
      )
    ).toBe(true)
  })

  it('clears legacy skip-inflated 358/364 session when real pending changes are small (e.g. 8 files)', () => {
    const legacySession = {
      startedAt: now - 30_000,
      updatedAt: now - 20_000,
      total: 364,
      completed: 358,
      mode: 'sync' as const
    }
    expect(shouldClearInterruptedSyncSessionOnPlan(legacySession, 364, 8, now)).toBe(true)
  })

  it('keeps active changes-scoped session when remaining items align with pendingChangeCount', () => {
    const session = {
      startedAt: now - 30_000,
      updatedAt: now - 15_000,
      total: 10,
      completed: 4,
      mode: 'sync' as const,
      scope: 'changes' as const
    }
    expect(isInterruptedSyncSessionResumable(session)).toBe(true)
    expect(shouldClearInterruptedSyncSessionOnPlan(session, 364, 6, now)).toBe(false)
    expect(shouldClearInterruptedSyncSessionOnPlan(session, 364, 8, now)).toBe(false)
  })

  it('clears changes-scoped session when expired or drifted far from pending changes', () => {
    const expiredSession = {
      startedAt: now - INTERRUPTED_SYNC_SESSION_MAX_AGE_MS - 60_000,
      updatedAt: now - INTERRUPTED_SYNC_SESSION_MAX_AGE_MS - 1,
      total: 10,
      completed: 4,
      mode: 'sync' as const,
      scope: 'changes' as const
    }
    expect(shouldClearInterruptedSyncSessionOnPlan(expiredSession, 364, 6, now)).toBe(true)

    const mostlyResolvedSession = {
      startedAt: now - 20_000,
      updatedAt: now - 10_000,
      total: 30,
      completed: 5,
      mode: 'sync' as const,
      scope: 'changes' as const
    }
    // 原本剩 25 项未完成，现在仅剩 2 项，说明状态已由其他轮次推进，应清除旧 5/30 计数
    expect(shouldClearInterruptedSyncSessionOnPlan(mostlyResolvedSession, 364, 2, now)).toBe(true)

    const outgrownSession = {
      startedAt: now - 20_000,
      updatedAt: now - 10_000,
      total: 8,
      completed: 6,
      mode: 'sync' as const,
      scope: 'changes' as const
    }
    // 原本仅剩 2 项，如今累积了 25 项新变更，旧 6/8 续传计数已失真
    expect(shouldClearInterruptedSyncSessionOnPlan(outgrownSession, 364, 25, now)).toBe(true)
  })
})
