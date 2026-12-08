import { beforeEach, describe, expect, it, vi } from 'vitest'

const hookSlots: unknown[] = []
let slotCursor = 0

function resetRenderCursor() {
  slotCursor = 0
}

function resetHookState() {
  hookSlots.length = 0
  resetRenderCursor()
}

vi.mock('react', () => ({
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
  useRef: (initial: unknown) => {
    const idx = slotCursor++
    if (!(idx in hookSlots)) hookSlots[idx] = { current: initial }
    return hookSlots[idx]
  },
  useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn
}))

vi.mock('expo-router', () => ({
  useFocusEffect: vi.fn()
}))

const { mockEnsureLoaded, mockPeekCached, mockGetSubStatus, mockListCloudFiles, mockScanLocal } =
  vi.hoisted(() => ({
    mockEnsureLoaded: vi.fn(),
    mockPeekCached: vi.fn(),
    mockGetSubStatus: vi.fn(),
    mockListCloudFiles: vi.fn(),
    mockScanLocal: vi.fn()
  }))

vi.mock('../../../services/mobile-baishou-cloud-session.store', () => ({
  mobileBaiShouCloudSessionStore: {
    ensureLoaded: () => mockEnsureLoaded(),
    peekCached: () => mockPeekCached(),
    getSubscriptionStatus: () => mockGetSubStatus()
  }
}))

vi.mock('../../../services/mobile-baishou-cloud-versions.service', () => ({
  listMobileCloudDiaryFiles: () => mockListCloudFiles()
}))

vi.mock('../../DiaryScreen/diary-local-history-manage.util', () => ({
  scanMobileLocalDiaryHistoryEntries: (...args: unknown[]) => mockScanLocal(...args)
}))

import { useOfficialCloudVersionsIndex } from '../useOfficialCloudVersionsIndex'

describe('useOfficialCloudVersionsIndex cross-vault isolation (e87544a)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetHookState()
    mockEnsureLoaded.mockResolvedValue(undefined)
    mockPeekCached.mockReturnValue({
      accessToken: 'tok-demo',
      dekHex: 'a'.repeat(64)
    })
    mockGetSubStatus.mockReturnValue('active')
  })

  it('filters out orphan local snapshots belonging to unknown vaults while retaining current workspace and cloud vaults', async () => {
    mockListCloudFiles.mockResolvedValue([
      {
        filePath: 'CloudOnlyVault/Journals/2026/12/2026-12-01.md',
        versionCount: 2,
        latestUpdatedAt: '2026-12-01T08:00:00.000Z',
        sizeBytes: 120
      }
    ])

    mockScanLocal.mockResolvedValue([
      {
        vaultKey: 'vlt_personal',
        dateKey: '2026-12-01',
        snapshotCount: 3,
        latestCreatedAt: '2026-12-01T09:00:00.000Z',
        totalSizeBytes: 300
      },
      {
        vaultKey: 'vlt_other_account_secret',
        dateKey: '2026-11-30',
        snapshotCount: 4,
        latestCreatedAt: '2026-11-30T10:00:00.000Z',
        totalSizeBytes: 400
      }
    ])

    const services = {
      vaultService: {
        getAllVaults: () => [{ id: 'vlt_personal', name: 'Personal' }],
        getActiveVault: () => ({ id: 'vlt_personal', name: 'Personal' })
      },
      pathService: {
        getGlobalRegistryDirectory: vi.fn().mockResolvedValue('/root-alice/.baishou'),
        getRootDirectory: vi.fn().mockResolvedValue('/root-alice')
      },
      fileSystem: {
        exists: vi.fn(async (p: string) => p.endsWith('Personal/Journals/2026/12/2026-12-01.md'))
      }
    } as any

    const useVersionsIndexHarness = () =>
      useOfficialCloudVersionsIndex({
        services,
        t: ((k: string) => k) as any,
        toast: { showError: vi.fn() }
      })

    resetRenderCursor()
    const first = useVersionsIndexHarness()
    await first.loadHistoryIndex()

    resetRenderCursor()
    const latest = useVersionsIndexHarness()
    const vaultKeys = latest.groups.map((g) => g.vaultKey)
    expect(vaultKeys).toContain('vlt_personal')
    expect(vaultKeys).toContain('CloudOnlyVault')
    expect(vaultKeys).not.toContain('vlt_other_account_secret')
  })
})
