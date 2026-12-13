import { renderHook, act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSyncStore } from '@baishou/store'

const toastMock = vi.hoisted(() => ({
  showSuccess: vi.fn(),
  showWarning: vi.fn(),
  showError: vi.fn(),
  showInfo: vi.fn()
}))

const dialogMock = vi.hoisted(() => ({
  confirm: vi.fn()
}))

vi.mock('@baishou/ui', () => ({
  useToast: () => toastMock,
  useDialog: () => dialogMock
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_k: string, fallback?: string) => fallback ?? _k
    })
  }
})

import {
  flushActiveDiaryEditorBeforeSync,
  isActiveDiaryEditorDirty,
  registerActiveDiaryEditorSyncBridge
} from '../../lib/active-diary-editor-sync-bridge'
import {
  resetDesktopSubscriptionGateCacheForTesting,
  verifyOfficialCloudSubscriptionForSync
} from '../official-cloud-sync-guard.helper'
import {
  queueOfficialCloudFollowUpSync,
  resetOrchestratedSyncCoordinatorForTesting,
  useOrchestratedSync
} from '../useOrchestratedSync'

describe('desktop active diary editor sync bridge & subscription gate cache', () => {
  beforeEach(() => {
    registerActiveDiaryEditorSyncBridge(null)
    resetDesktopSubscriptionGateCacheForTesting()
    resetOrchestratedSyncCoordinatorForTesting()
    useSyncStore.getState().reset()
    vi.clearAllMocks()
  })

  afterEach(() => {
    registerActiveDiaryEditorSyncBridge(null)
    resetDesktopSubscriptionGateCacheForTesting()
    resetOrchestratedSyncCoordinatorForTesting()
    useSyncStore.getState().reset()
    vi.useRealTimers()
  })

  it('flushes dirty diary editor before manual sync and propagates failure cleanly', async () => {
    expect(isActiveDiaryEditorDirty()).toBe(false)
    expect(await flushActiveDiaryEditorBeforeSync()).toBe('clean')

    const flushSave = vi.fn().mockResolvedValue(true)
    registerActiveDiaryEditorSyncBridge({ isDirty: true, flushSave })
    expect(isActiveDiaryEditorDirty()).toBe(true)
    expect(await flushActiveDiaryEditorBeforeSync()).toBe('saved')
    expect(flushSave).toHaveBeenCalledTimes(1)

    const failingFlush = vi.fn().mockResolvedValue(false)
    registerActiveDiaryEditorSyncBridge({ isDirty: true, flushSave: failingFlush })
    expect(await flushActiveDiaryEditorBeforeSync()).toBe('failed')
  })

  it('caches active subscription check for silent auto-sync to avoid repeated overview RTTs', async () => {
    const getAccountOverview = vi.fn().mockResolvedValue({
      subscription: { status: 'active' }
    })
    const getSessionState = vi.fn().mockResolvedValue({
      apiBaseUrl: 'https://api.example.com',
      loggedIn: true,
      unlocked: true,
      user: { id: 'user-cache-1', email: 'user@example.com' },
      subscriptionStatus: 'active'
    })

    Object.assign(window, {
      api: {
        baishouCloud: {
          getSessionState,
          getAccountOverview
        }
      }
    })

    const mockT = ((_k: string, fallback?: string) => fallback ?? _k) as never

    const first = await verifyOfficialCloudSubscriptionForSync(true, mockT)
    expect(first).toEqual({ allowed: true, status: 'active' })
    expect(getAccountOverview).toHaveBeenCalledTimes(1)

    const second = await verifyOfficialCloudSubscriptionForSync(true, mockT)
    expect(second).toEqual({ allowed: true, status: 'active' })
    expect(getAccountOverview).toHaveBeenCalledTimes(1)
  })

  it('coalesces manual click into in-flight background sync without double planSync or SyncInProgressError', async () => {
    let resolvePlan: ((v: unknown) => void) | null = null
    const planSync = vi.fn(
      () =>
        new Promise((resolve) => {
          resolvePlan = resolve
        })
    )
    const orchestratedSync = vi.fn().mockResolvedValue({
      uploaded: ['default/生活记录/2.日记/2026-11-23.md'],
      downloaded: [],
      deletedRemote: [],
      deletedLocal: [],
      conflicted: [],
      skipped: [],
      duration: 120,
      sessionId: 'sess-1'
    })

    Object.assign(window, {
      api: {
        incrementalSync: {
          getConfig: vi.fn().mockResolvedValue({
            target: 'baishou-cloud',
            enabled: true,
            cloudReady: true,
            cloudApiBaseUrl: 'https://api.example.com'
          }),
          planSync,
          orchestratedSync,
          onSyncProgress: vi.fn(() => () => {})
        },
        baishouCloud: {
          getSessionState: vi.fn().mockResolvedValue({
            apiBaseUrl: 'https://api.example.com',
            loggedIn: true,
            unlocked: true,
            user: { id: 'user-coalesce-1', email: 'user@example.com' },
            subscriptionStatus: 'active'
          }),
          getAccountOverview: vi.fn().mockResolvedValue({
            subscription: { status: 'active' }
          }),
          recordLastSyncedAt: vi.fn().mockResolvedValue(undefined)
        }
      }
    })

    const { result } = renderHook(() => useOrchestratedSync())

    let bgPromise: Promise<unknown> | null = null
    let manualPromise: Promise<unknown> | null = null

    await act(async () => {
      bgPromise = result.current.runBackgroundOfficialCloudSync('local-mutation')
      await vi.waitFor(() => expect(planSync).toHaveBeenCalledTimes(1))
      // 后台自动同步还在 planSync 阶段，用户此时手动点击右上角同步：应合并而非二次触发 planSync
      manualPromise = result.current.startSync()
    })

    expect(planSync).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolvePlan!({
        changeCount: 1,
        warnings: [],
        requiresDeletePropagationChoice: false,
        deletePropagationBlocked: false,
        requiresHighDivergenceConfirm: false,
        boundaryIssues: { unknownVaultPaths: [] },
        items: [
          {
            filePath: 'default/生活记录/2.日记/2026-11-23.md',
            action: 'upload',
            vaultScope: 'default',
            sizeBytes: 512
          }
        ]
      })
      await Promise.all([bgPromise, manualPromise])
    })

    expect(planSync).toHaveBeenCalledTimes(1)
    expect(orchestratedSync).toHaveBeenCalledTimes(1)
    expect(toastMock.showError).not.toHaveBeenCalled()
    expect(toastMock.showSuccess).toHaveBeenCalledWith('Sync Completed')
  })

  it('auto-runs queued follow-up sync after current round finishes when mutation occurs mid-sync', async () => {
    vi.useFakeTimers()
    const planSync = vi.fn().mockResolvedValue({
      changeCount: 0,
      warnings: [],
      requiresDeletePropagationChoice: false,
      deletePropagationBlocked: false,
      requiresHighDivergenceConfirm: false,
      boundaryIssues: { unknownVaultPaths: [] },
      items: []
    })

    Object.assign(window, {
      api: {
        incrementalSync: {
          getConfig: vi.fn().mockResolvedValue({
            target: 'baishou-cloud',
            enabled: true,
            cloudReady: true,
            cloudApiBaseUrl: 'https://api.example.com'
          }),
          planSync,
          onSyncProgress: vi.fn(() => () => {})
        },
        baishouCloud: {
          getSessionState: vi.fn().mockResolvedValue({
            apiBaseUrl: 'https://api.example.com',
            loggedIn: true,
            unlocked: true,
            user: { id: 'user-followup-1', email: 'user@example.com' },
            subscriptionStatus: 'active'
          }),
          getAccountOverview: vi.fn().mockResolvedValue({
            subscription: { status: 'active' }
          }),
          recordLastSyncedAt: vi.fn().mockResolvedValue(undefined)
        }
      }
    })

    const { result } = renderHook(() => useOrchestratedSync())

    await act(async () => {
      const firstRound = result.current.runBackgroundOfficialCloudSync('local-mutation')
      queueOfficialCloudFollowUpSync('full')
      await firstRound
    })

    expect(planSync).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })

    expect(planSync).toHaveBeenCalledTimes(2)
  })

  it('blocks silent background sync for self-hosted S3/WebDAV and forces confirm dialog on manual sync', async () => {
    for (const selfHostedConfig of [
      {
        target: 's3' as const,
        enabled: true,
        endpoint: 'https://s3.example.com',
        bucket: 'demo-bucket',
        accessKey: 'demo-key',
        secretKey: 'demo-secret'
      },
      {
        target: 'webdav' as const,
        enabled: true,
        webdavUrl: 'https://dav.example.com/dav',
        accessKey: 'demo-user',
        secretKey: 'demo-pass'
      }
    ]) {
      resetOrchestratedSyncCoordinatorForTesting()
      useSyncStore.getState().reset()

      const planSync = vi.fn().mockResolvedValue({
        changeCount: 1,
        warnings: [],
        requiresDeletePropagationChoice: false,
        deletePropagationBlocked: false,
        requiresHighDivergenceConfirm: false,
        boundaryIssues: { unknownVaultPaths: [] },
        items: [
          {
            filePath: 'default/Journals/2026-11-26.md',
            action: 'upload',
            vaultScope: 'default',
            sizeBytes: 128
          }
        ]
      })
      const orchestratedSync = vi.fn()
      const readVaultRegistryFingerprint = vi.fn().mockResolvedValue('fp-1')

      Object.assign(window, {
        api: {
          incrementalSync: {
            getConfig: vi.fn().mockResolvedValue(selfHostedConfig),
            planSync,
            orchestratedSync,
            readVaultRegistryFingerprint,
            onSyncProgress: vi.fn(() => () => {})
          },
          baishouCloud: {}
        }
      })

      const { result } = renderHook(() => useOrchestratedSync())

      // 后台静默自动同步对自建目标一律拒绝，绝不触发 planSync
      await act(async () => {
        const res = await result.current.runBackgroundOfficialCloudSync('local-mutation')
        expect(res).toBeNull()
      })
      expect(planSync).not.toHaveBeenCalled()
      expect(orchestratedSync).not.toHaveBeenCalled()

      // 手动同步即使仅 1 个安全文件也必须弹出确认弹窗，禁止无感直通
      await act(async () => {
        await result.current.startSync()
      })
      expect(planSync).toHaveBeenCalledTimes(1)
      expect(orchestratedSync).not.toHaveBeenCalled()
      expect(useSyncStore.getState().planDialogOpen).toBe(true)
    }
  })

  it('never swallows manual self-hosted sync if clicked while a silent config check is in flight', async () => {
    let resolveConfig: ((cfg: unknown) => void) | null = null
    const getConfig = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveConfig = resolve
        })
    )
    const planSync = vi.fn().mockResolvedValue({
      changeCount: 1,
      warnings: [],
      requiresDeletePropagationChoice: false,
      deletePropagationBlocked: false,
      requiresHighDivergenceConfirm: false,
      boundaryIssues: { unknownVaultPaths: [] },
      items: [
        {
          filePath: 'default/Journals/2026-11-26.md',
          action: 'upload',
          vaultScope: 'default',
          sizeBytes: 128
        }
      ]
    })
    const orchestratedSync = vi.fn()

    Object.assign(window, {
      api: {
        incrementalSync: {
          getConfig,
          planSync,
          orchestratedSync,
          readVaultRegistryFingerprint: vi.fn().mockResolvedValue('fp-2'),
          onSyncProgress: vi.fn(() => () => {})
        },
        baishouCloud: {}
      }
    })

    const { result } = renderHook(() => useOrchestratedSync())

    let bgPromise: Promise<unknown> | null = null
    let manualPromise: Promise<unknown> | null = null

    await act(async () => {
      bgPromise = result.current.runBackgroundOfficialCloudSync('local-mutation')
      await vi.waitFor(() => expect(getConfig).toHaveBeenCalledTimes(1))
      manualPromise = result.current.startSync()
    })

    await act(async () => {
      resolveConfig!({
        target: 's3',
        enabled: true,
        endpoint: 'https://s3.example.com',
        bucket: 'demo-bucket',
        accessKey: 'demo-key',
        secretKey: 'demo-secret'
      })
      await Promise.all([bgPromise, manualPromise])
    })

    expect(planSync).toHaveBeenCalledTimes(1)
    expect(orchestratedSync).not.toHaveBeenCalled()
    expect(useSyncStore.getState().planDialogOpen).toBe(true)
  })

  it('aborts silent official-cloud auto-sync without executing or prompting if target switches to self-hosted mid-plan', async () => {
    let activeTarget: 'baishou-cloud' | 's3' = 'baishou-cloud'
    let resolvePlan: ((v: unknown) => void) | null = null
    const getConfig = vi.fn(async () =>
      activeTarget === 'baishou-cloud'
        ? {
            target: 'baishou-cloud',
            enabled: true,
            cloudReady: true,
            cloudApiBaseUrl: 'https://api.example.com'
          }
        : {
            target: 's3',
            enabled: true,
            endpoint: 'https://s3.example.com',
            bucket: 'demo-bucket',
            accessKey: 'demo-key',
            secretKey: 'demo-secret'
          }
    )
    const planSync = vi.fn(
      () =>
        new Promise((resolve) => {
          resolvePlan = resolve
        })
    )
    const orchestratedSync = vi.fn()

    Object.assign(window, {
      api: {
        incrementalSync: {
          getConfig,
          planSync,
          orchestratedSync,
          onSyncProgress: vi.fn(() => () => {})
        },
        baishouCloud: {
          getSessionState: vi.fn().mockResolvedValue({
            apiBaseUrl: 'https://api.example.com',
            loggedIn: true,
            unlocked: true,
            user: { id: 'user-race-1', email: 'user@example.com' },
            subscriptionStatus: 'active'
          }),
          getAccountOverview: vi.fn().mockResolvedValue({
            subscription: { status: 'active' }
          }),
          recordLastSyncedAt: vi.fn().mockResolvedValue(undefined)
        }
      }
    })

    const { result } = renderHook(() => useOrchestratedSync())

    let bgPromise: Promise<unknown> | null = null
    await act(async () => {
      bgPromise = result.current.runBackgroundOfficialCloudSync('local-mutation')
      await vi.waitFor(() => expect(planSync).toHaveBeenCalledTimes(1))
      // 规划进行中切换为自建 S3
      activeTarget = 's3'
      resolvePlan!({
        changeCount: 1,
        warnings: [],
        requiresDeletePropagationChoice: false,
        deletePropagationBlocked: false,
        requiresHighDivergenceConfirm: false,
        boundaryIssues: { unknownVaultPaths: [] },
        items: [
          {
            filePath: 'default/Journals/2026-11-26.md',
            action: 'upload',
            vaultScope: 'default',
            sizeBytes: 128
          }
        ]
      })
      await bgPromise
    })

    expect(orchestratedSync).not.toHaveBeenCalled()
    expect(useSyncStore.getState().planDialogOpen).toBe(false)
  })
})
