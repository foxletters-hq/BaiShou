import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { logger, type LoggerLevel } from '@baishou/shared'

vi.mock('react-native', () => ({
  Platform: {
    OS: 'android',
    Version: 35
  },
  AppState: {
    addEventListener: vi.fn(() => ({ remove: vi.fn() }))
  },
  BackHandler: {
    addEventListener: vi.fn(() => ({ remove: vi.fn() }))
  }
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => {}),
    removeItem: vi.fn(async () => {})
  }
}))

const diagnosticLogs: Array<{ level: string; message: string; extra?: unknown }> = []
vi.mock('../../services/mobile-diagnostic-log.service', () => ({
  appendDiagnosticBreadcrumb: vi.fn(),
  appendDiagnosticLog: (level: string, message: string, extra?: unknown) => {
    diagnosticLogs.push({ level, message, extra })
  },
  bootstrapDiagnosticLogFromDisk: vi.fn(async () => {}),
  flushDiagnosticLogNow: vi.fn(async () => {}),
  installMobileDiagnosticLogCapture: vi.fn()
}))

import {
  AUTO_SYNC_ERROR_COOLDOWN_MS,
  AUTO_SYNC_PROMPT_COOLDOWN_MS,
  createAutoSyncCooldownController,
  hasCrossAccountSyncConfigConflict,
  mergeMobileAutoSyncReason,
  resolveMobilePendingRemoteHeadAfterSync,
  shouldClearAutoSyncCooldownForTrigger
} from '../useOfficialCloudAutoSync'
import {
  clearPendingMobileCloudAutoSyncTrigger,
  consumePendingMobileCloudAutoSyncTrigger,
  emitMobileCloudAutoSyncTrigger,
  MOBILE_CLOUD_AUTO_SYNC_PENDING_TTL_MS,
  mobileBaiShouCloudSessionStore
} from '../../services/mobile-baishou-cloud-session.store'
import { installMobileDiagnosticLog } from '../../services/install-mobile-diagnostic-log'

describe('useOfficialCloudAutoSync cooldown & __DEV__ diagnostic log sink', () => {
  beforeEach(() => {
    diagnosticLogs.length = 0
    clearPendingMobileCloudAutoSyncTrigger()
  })

  it('suppresses repeated confirm dialog auto-prompts for 15 minutes after user dismisses or hits error', () => {
    const controller = createAutoSyncCooldownController()
    const t0 = 1_700_000_000_000

    expect(controller.canRunAutoSync(t0)).toBe(true)
    expect(controller.canSurfacePrompt(t0)).toBe(true)

    // 用户取消后进入 15 分钟弹窗退避，避免 30s 切后台回前台/定时器无限重复弹出
    controller.suppressPrompt(AUTO_SYNC_PROMPT_COOLDOWN_MS, t0)
    expect(controller.canRunAutoSync(t0 + 30_000)).toBe(true)
    expect(controller.canSurfacePrompt(t0 + 30_000)).toBe(false)
    expect(controller.canSurfacePrompt(t0 + AUTO_SYNC_PROMPT_COOLDOWN_MS - 1)).toBe(false)
    expect(controller.canSurfacePrompt(t0 + AUTO_SYNC_PROMPT_COOLDOWN_MS)).toBe(true)

    // 同步报错后进入 5 分钟请求冷却 + 15 分钟弹窗冷却
    controller.recordError(AUTO_SYNC_ERROR_COOLDOWN_MS, t0)
    expect(controller.canRunAutoSync(t0 + 60_000)).toBe(false)
    expect(controller.canRunAutoSync(t0 + AUTO_SYNC_ERROR_COOLDOWN_MS)).toBe(true)
    expect(controller.canSurfacePrompt(t0 + AUTO_SYNC_ERROR_COOLDOWN_MS)).toBe(false)

    // 用户手动点击「立即同步」后清零冷却
    controller.clear()
    expect(controller.canRunAutoSync(t0)).toBe(true)
    expect(controller.canSurfacePrompt(t0)).toBe(true)
  })

  it('forwards logger.error into mobile diagnostic log file in __DEV__ without wrapping console.error', () => {
    const prevDev = (globalThis as Record<string, unknown>).__DEV__
    ;(globalThis as Record<string, unknown>).__DEV__ = true
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      installMobileDiagnosticLog()
      const err = new Error('409 SYNC_REVISION_CONFLICT')
      logger.error('增量同步失败', err)

      const loggedErrors = diagnosticLogs.filter(
        (entry): entry is { level: LoggerLevel; message: string; extra?: unknown } =>
          entry.level === 'error'
      )
      expect(loggedErrors).toHaveLength(1)
      expect(loggedErrors[0]!.message).toContain('增量同步失败')
      expect(loggedErrors[0]!.extra).toBe(err)
      expect(consoleErrorSpy).toHaveBeenCalledTimes(1)
    } finally {
      consoleErrorSpy.mockRestore()
      ;(globalThis as Record<string, unknown>).__DEV__ = prevDev
    }
  })

  it('never downgrades pending local-mutation or remote-head sync reason to patrol', () => {
    expect(mergeMobileAutoSyncReason('local-mutation', 'patrol')).toBe('local-mutation')
    expect(mergeMobileAutoSyncReason('remote-head', 'patrol')).toBe('remote-head')
    expect(mergeMobileAutoSyncReason('patrol', 'local-mutation')).toBe('local-mutation')
    expect(mergeMobileAutoSyncReason('patrol', 'remote-head')).toBe('remote-head')
    expect(mergeMobileAutoSyncReason('remote-head', 'local-mutation')).toBe('local-mutation')
    expect(mergeMobileAutoSyncReason(null, 'patrol')).toBe('patrol')
  })

  it('detects pending remote head after Phase 1 attachment-only download on mobile', async () => {
    const checkRemoteHead = vi.fn().mockResolvedValue({
      headRevision: 31,
      hasRemoteChanges: true
    })

    const observed = await resolveMobilePendingRemoteHeadAfterSync({
      downloadedPaths: ['default/生活记录/2.日记/2026/11/attachment/img-1.jpg'],
      localHeadAfterSync: 29,
      getObservedPendingHead: () => 31,
      getRealtimeStatus: () => 'connected',
      checkRemoteHead
    })
    expect(observed).toBe(31)
    expect(checkRemoteHead).not.toHaveBeenCalled()

    const fallback = await resolveMobilePendingRemoteHeadAfterSync({
      downloadedPaths: ['default/生活记录/2.日记/2026/11/attachment/img-1.jpg'],
      localHeadAfterSync: 29,
      getObservedPendingHead: () => null,
      getRealtimeStatus: () => 'connected',
      checkRemoteHead
    })
    expect(fallback).toBe(31)
    expect(checkRemoteHead).toHaveBeenCalledTimes(1)
  })

  it('clears cooldown on dek-unlocked / cloud-sync-enabled triggers and blocks cross-account auto-sync conflicts', () => {
    expect(shouldClearAutoSyncCooldownForTrigger('dek-unlocked')).toBe(true)
    expect(shouldClearAutoSyncCooldownForTrigger('cloud-sync-enabled')).toBe(true)
    expect(shouldClearAutoSyncCooldownForTrigger('subscription-renewed')).toBe(true)
    expect(shouldClearAutoSyncCooldownForTrigger('diary-saved')).toBe(false)
    expect(shouldClearAutoSyncCooldownForTrigger('diary-deleted')).toBe(false)

    // Same user or legacy unbound config -> allowed
    expect(
      hasCrossAccountSyncConfigConflict({
        configCloudUserId: 'usr_alice',
        sessionUserId: 'usr_alice',
        currentRootPath: '/storage/emulated/0/BaiShou',
        rootOwnersByPath: {
          '/storage/emulated/0/BaiShou': { userId: 'usr_alice' }
        }
      })
    ).toBe(false)
    expect(
      hasCrossAccountSyncConfigConflict({
        configCloudUserId: '',
        sessionUserId: 'usr_alice',
        currentRootPath: '/storage/emulated/0/BaiShou',
        rootOwnersByPath: {}
      })
    ).toBe(false)

    // Disk config cloudUserId mismatch -> blocked
    expect(
      hasCrossAccountSyncConfigConflict({
        configCloudUserId: 'usr_alice',
        sessionUserId: 'usr_bob',
        currentRootPath: '/storage/emulated/0/BaiShou',
        rootOwnersByPath: {}
      })
    ).toBe(true)

    // Local rootOwnersByPath mismatch even when configCloudUserId is missing -> blocked
    expect(
      hasCrossAccountSyncConfigConflict({
        configCloudUserId: '',
        sessionUserId: 'usr_bob',
        currentRootPath: '/storage/emulated/0/BaiShou/',
        rootOwnersByPath: {
          '/storage/emulated/0/BaiShou': { userId: 'usr_alice' }
        }
      })
    ).toBe(true)

    // Unnormalized historical rootOwnersByPath key (trailing slash / Windows path) -> MUST still block!
    expect(
      hasCrossAccountSyncConfigConflict({
        configCloudUserId: '',
        sessionUserId: 'usr_bob',
        currentRootPath: '/storage/emulated/0/BaiShou',
        rootOwnersByPath: {
          '/storage/emulated/0/BaiShou/': { userId: 'usr_alice' }
        }
      })
    ).toBe(true)
    expect(
      hasCrossAccountSyncConfigConflict({
        configCloudUserId: '',
        sessionUserId: 'usr_bob',
        currentRootPath: 'c:/Data/BaiShou',
        rootOwnersByPath: {
          'C:\\Data\\BaiShou\\': { userId: 'usr_alice' }
        }
      })
    ).toBe(true)

    const src = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../useOfficialCloudAutoSync.ts'),
      'utf8'
    )
    expect(src).toContain('shouldClearAutoSyncCooldownForTrigger(reason)')
    expect(src).toContain('cooldownRef.current?.clear()')
    expect(src).toContain('hasCrossAccountSyncConfigConflict(')
    expect(src).toContain('consumePendingMobileCloudAutoSyncTrigger(')
    expect(src).toContain('clearPendingMobileCloudAutoSyncTrigger(')
  })

  it('tracks short-lived pending activation triggers with TTL and clears them on consume or logout', async () => {
    const t0 = 1_700_000_000_000

    // Non-activation trigger does NOT create pending marker
    emitMobileCloudAutoSyncTrigger('diary-saved', t0)
    expect(consumePendingMobileCloudAutoSyncTrigger(t0 + 100)).toBeNull()

    // Activation triggers are preserved until consumed once within TTL
    emitMobileCloudAutoSyncTrigger('cloud-sync-enabled', t0)
    expect(consumePendingMobileCloudAutoSyncTrigger(t0 + 1_000)).toBe('cloud-sync-enabled')
    expect(consumePendingMobileCloudAutoSyncTrigger(t0 + 1_001)).toBeNull()

    // Expired pending trigger beyond TTL is discarded
    emitMobileCloudAutoSyncTrigger('dek-unlocked', t0)
    expect(
      consumePendingMobileCloudAutoSyncTrigger(t0 + MOBILE_CLOUD_AUTO_SYNC_PENDING_TTL_MS + 1)
    ).toBeNull()

    // Logout clears pending activation trigger so previous account trigger never bleeds into next account
    emitMobileCloudAutoSyncTrigger('subscription-renewed', t0)
    await mobileBaiShouCloudSessionStore.clearAuth()
    expect(consumePendingMobileCloudAutoSyncTrigger(t0 + 50)).toBeNull()
  })
})
