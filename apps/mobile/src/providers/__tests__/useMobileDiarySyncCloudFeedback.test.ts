import { afterEach, describe, expect, it, vi } from 'vitest'

let diarySavedListeners: Array<() => void> = []

type EffectCleanup = (() => void) | void
interface EffectSlot {
  deps: unknown[] | undefined
  cleanup: EffectCleanup
  pendingRun: (() => EffectCleanup) | null
}

const hookSlots: unknown[] = []
const effectSlots: EffectSlot[] = []
let slotCursor = 0

function resetReactHarness() {
  for (const slot of effectSlots) slot.cleanup?.()
  hookSlots.length = 0
  effectSlots.length = 0
  slotCursor = 0
}

function depsChanged(prev: unknown[] | undefined, next: unknown[] | undefined): boolean {
  if (!prev || !next || prev.length !== next.length) return true
  return prev.some((val, i) => !Object.is(val, next[i]))
}

function renderWithEffects<T>(renderFn: () => T): T {
  slotCursor = 0
  const result = renderFn()
  for (const slot of effectSlots) {
    if (slot.pendingRun) {
      const run = slot.pendingRun
      slot.pendingRun = null
      slot.cleanup?.()
      slot.cleanup = run()
    }
  }
  return result
}

vi.mock('react', () => ({
  useRef: (initial: unknown) => {
    const idx = slotCursor++
    if (!(idx in hookSlots)) hookSlots[idx] = { current: initial }
    return hookSlots[idx]
  },
  useState: (initial: unknown) => {
    const idx = slotCursor++
    if (!(idx in hookSlots)) {
      hookSlots[idx] = typeof initial === 'function' ? (initial as () => unknown)() : initial
    }
    const setState = (next: unknown) => {
      hookSlots[idx] =
        typeof next === 'function' ? (next as (prev: unknown) => unknown)(hookSlots[idx]) : next
    }
    return [hookSlots[idx], setState]
  },
  useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
  useMemo: <T>(factory: () => T) => factory(),
  useEffect: (fn: () => EffectCleanup, deps?: unknown[]) => {
    const idx = slotCursor++
    const existing = hookSlots[idx] as EffectSlot | undefined
    if (!existing) {
      const slot: EffectSlot = { deps, cleanup: undefined, pendingRun: fn }
      hookSlots[idx] = slot
      effectSlots.push(slot)
    } else if (depsChanged(existing.deps, deps)) {
      existing.deps = deps
      existing.pendingRun = fn
    }
  }
}))

vi.mock('@baishou/shared/cache', () => ({
  subscribeDiaryListSavedPatch: vi.fn((cb: () => void) => {
    diarySavedListeners.push(cb)
    return () => {
      diarySavedListeners = diarySavedListeners.filter((item) => item !== cb)
    }
  })
}))

vi.mock('../../services/mobile-baishou-cloud-session.store', () => ({
  mobileBaiShouCloudSessionStore: {
    ensureLoaded: vi.fn(),
    getCached: vi.fn(),
    isSyncReady: vi.fn(),
    setSubscriptionStatus: vi.fn()
  },
  subscribeMobileCloudAutoSyncTrigger: vi.fn(() => () => {}),
  subscribeMobileCloudSessionChange: vi.fn(() => () => {})
}))

vi.mock('../../services/mobile-baishou-cloud-api.client', () => ({
  mobileBaiShouCloudApiClient: {
    getOverview: vi.fn()
  }
}))

import { useMobileDiarySyncCloudFeedback } from '../mobile-sync-entry-visibility.util'

describe('useMobileDiarySyncCloudFeedback', () => {
  afterEach(() => {
    resetReactHarness()
    diarySavedListeners = []
  })

  it('clears hasPendingSync and shows justSynced when planning marks discovered changes without counting as a new mutation', () => {
    const render = (isSyncingNow: boolean) =>
      renderWithEffects(() =>
        useMobileDiarySyncCloudFeedback({
          diarySyncMode: 'official-cloud',
          isSyncingNow
        })
      )

    render(false)
    // 手动同步进入规划态：isSyncingNow 翻转为 true
    let state = render(true)

    // 规划阶段发现变更，使用 countAsMutation: false 仅点亮待同步黄点
    state.markPendingChanges({ countAsMutation: false })
    state = render(true)
    expect(state.hasPendingSync).toBe(true)

    // 同步完成：由于同步期间未产生新的本地数据写入，黄点应被清空并展示绿色已同步反馈
    state.markSyncCompleted()
    state = render(false)
    expect(state.hasPendingSync).toBe(false)
    expect(state.justSynced).toBe(true)
  })

  it('keeps hasPendingSync true when planning discovers changes and sync is cancelled without completing', () => {
    const render = (isSyncingNow: boolean) =>
      renderWithEffects(() =>
        useMobileDiarySyncCloudFeedback({
          diarySyncMode: 'official-cloud',
          isSyncingNow
        })
      )

    render(false)
    let state = render(true)
    state.markPendingChanges({ countAsMutation: false })
    state = render(false)
    expect(state.hasPendingSync).toBe(true)
    expect(state.justSynced).toBe(false)
  })

  it('keeps hasPendingSync true when a real mutation occurs while syncing is in progress', () => {
    const render = (isSyncingNow: boolean) =>
      renderWithEffects(() =>
        useMobileDiarySyncCloudFeedback({
          diarySyncMode: 'official-cloud',
          isSyncingNow
        })
      )

    render(false)
    let state = render(true)
    state.markPendingChanges({ countAsMutation: false })
    for (const cb of diarySavedListeners) cb()
    state = render(true)
    expect(state.hasPendingSync).toBe(true)

    state.markSyncCompleted()
    state = render(false)
    expect(state.hasPendingSync).toBe(true)
  })
})
