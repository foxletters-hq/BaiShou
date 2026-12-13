import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from 'i18next'

const {
  mockReconcileUserAvatar,
  mockNotifyThemeRefresh,
  mockNotifyUserProfileRefresh,
  mockSetGlobalFontScale
} = vi.hoisted(() => ({
  mockReconcileUserAvatar: vi.fn(async (..._args: unknown[]) => ({ changed: false })),
  mockNotifyThemeRefresh: vi.fn(),
  mockNotifyUserProfileRefresh: vi.fn(),
  mockSetGlobalFontScale: vi.fn()
}))

vi.mock('../../providers/BaishouProvider', () => ({
  useBaishou: vi.fn(() => ({ dbReady: false, services: null }))
}))

vi.mock('@baishou/ui/native', () => ({
  NativeThemeProvider: ({ children }: { children: unknown }) => children,
  useNativeTheme: () => ({ colors: { bgApp: '#ffffff' } }),
  setGlobalFontScale: (...args: unknown[]) => mockSetGlobalFontScale(...args),
  installNativeFontScaling: vi.fn()
}))

vi.mock('../../lib/device-locale', () => ({
  resolveAppUiLanguage: (savedLanguage: string | undefined, _current: string) =>
    !savedLanguage || savedLanguage === 'system' ? 'zh-TW' : savedLanguage
}))

vi.mock('../../lib/theme-events', () => ({
  notifyThemeRefresh: () => mockNotifyThemeRefresh(),
  subscribeThemeRefresh: vi.fn(() => () => {})
}))

vi.mock('../../lib/user-profile-refresh-signal', () => ({
  notifyUserProfileRefresh: () => mockNotifyUserProfileRefresh()
}))

vi.mock('../../lib/user-avatar-reconcile.util', () => ({
  reconcileUserAvatarProfileAfterStorageChange: (...args: unknown[]) =>
    mockReconcileUserAvatar(...args)
}))

vi.mock('../../utils/mobile-attachment-image-cache', () => ({
  clearAllAttachmentImageCaches: vi.fn()
}))

vi.mock('../../utils/mobile-diary-attachment-resolver', () => ({
  clearDiaryAttachmentAbsPathCache: vi.fn()
}))

vi.mock('../vault-file-watcher.service', () => ({
  vaultFileWatcher: {
    suspendRagSync: vi.fn(() => vi.fn())
  }
}))

vi.mock('../mobile-pending-embed-counts', () => ({
  clearMobileOrganizePendingSnapshot: vi.fn(),
  invalidateMobilePendingEmbedCountsCache: vi.fn(),
  notifyMobilePendingEmbedCountsChanged: vi.fn()
}))

vi.mock('../mobile-graph-data-changed', () => ({
  notifyGraphDataChanged: vi.fn()
}))

import {
  applySyncedMobileLanguageFromSettings,
  runMobileIncrementalAfterSync
} from '../mobile-incremental-sync-after.util'
import { resolveMobileThemePreferenceFromSettings } from '../../providers/NativeAppThemeBridge'
import { uiFontSizeScaleFromLevel, UI_FONT_SIZE_LEVEL_DEFAULT } from '@baishou/shared'

describe('Mobile post-sync immediate config refresh & theme bridge compatibility', () => {
  let changeLanguageSpy: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    vi.clearAllMocks()
    changeLanguageSpy?.mockRestore()
    await i18n.changeLanguage('zh')
    changeLanguageSpy = vi.spyOn(i18n, 'changeLanguage')
    mockReconcileUserAvatar.mockResolvedValue({ changed: false })
  })

  it('triggers notifyThemeRefresh, notifyUserProfileRefresh and applies synced settings.language without writing back to disk', async () => {
    const settingsStore: Record<string, unknown> = {
      settings: {
        themeMode: 'dark',
        themeColor: '#6B8E23',
        fontSizeLevel: 4,
        language: 'en'
      }
    }
    const setSpy = vi.fn()
    const runSelectiveResync = vi.fn().mockResolvedValue(undefined)

    await runMobileIncrementalAfterSync(
      {
        uploaded: 0,
        downloaded: 1,
        deletedLocal: 0,
        deletedRemote: 0,
        conflicts: 0,
        skipped: 0,
        failed: 0,
        downloadedPaths: ['.baishou/settings/app_preferences.json'],
        deletedLocalPaths: [],
        deletedRemotePaths: [],
        uploadedPaths: [],
        conflictedPaths: [],
        failedPaths: []
      },
      {
        settingsManager: {
          get: vi.fn(async (key: string) => settingsStore[key] ?? null),
          set: setSpy
        } as never,
        pathService: {
          getRootDirectory: vi.fn(async () => '/storage/emulated/0/BaiShou')
        } as never,
        fileSystem: {} as never,
        bootstrapper: {
          getRegisteredDeps: () => ({
            shadowIndexSyncService: { syncJournalsBatch: vi.fn() }
          }),
          runSelectiveResync
        } as never,
        reportPostSync: vi.fn(),
        refreshCheckpointForPaths: vi.fn().mockResolvedValue(undefined),
        resolveActiveUserProfileSyncRelPath: vi.fn().mockResolvedValue(null)
      }
    )

    expect(runSelectiveResync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ settings: true, skipEnsures: true })
    )
    expect(mockNotifyThemeRefresh).toHaveBeenCalledTimes(1)
    expect(mockNotifyUserProfileRefresh).toHaveBeenCalledTimes(1)
    expect(changeLanguageSpy).toHaveBeenCalledWith('en')
    expect(i18n.language).toBe('en')
    expect(setSpy).not.toHaveBeenCalled()
  })

  it('falls back to feature_settings.language and never overwrites language when disk has no language field', async () => {
    const emptySettingsManager = {
      get: vi.fn(async () => ({}))
    }
    expect(await applySyncedMobileLanguageFromSettings(emptySettingsManager as never)).toBeNull()
    expect(changeLanguageSpy).not.toHaveBeenCalled()

    const featureOnlyManager = {
      get: vi.fn(async (key: string) =>
        key === 'feature_settings' ? { language: 'ja' } : { themeMode: 'light' }
      )
    }
    expect(await applySyncedMobileLanguageFromSettings(featureOnlyManager as never)).toBe('ja')
    expect(changeLanguageSpy).toHaveBeenCalledWith('ja')

    changeLanguageSpy.mockClear()
    // Already 'ja' -> no redundant changeLanguage call
    expect(await applySyncedMobileLanguageFromSettings(featureOnlyManager as never)).toBeNull()
    expect(changeLanguageSpy).not.toHaveBeenCalled()

    // 'system' resolves via resolveAppUiLanguage -> 'zh-TW'
    const systemLangManager = {
      get: vi.fn(async (key: string) => (key === 'settings' ? { language: 'system' } : {}))
    }
    expect(await applySyncedMobileLanguageFromSettings(systemLangManager as never)).toBe('zh-TW')
    expect(changeLanguageSpy).toHaveBeenCalledWith('zh-TW')
  })

  it('skips theme/language refresh when downloaded paths do not include settings', async () => {
    const runSelectiveResync = vi.fn().mockResolvedValue(undefined)
    await runMobileIncrementalAfterSync(
      {
        uploaded: 0,
        downloaded: 1,
        deletedLocal: 0,
        deletedRemote: 0,
        conflicts: 0,
        skipped: 0,
        failed: 0,
        downloadedPaths: ['Personal/Journals/2026/11/2026-11-29.md'],
        deletedLocalPaths: [],
        deletedRemotePaths: [],
        uploadedPaths: [],
        conflictedPaths: [],
        failedPaths: []
      },
      {
        settingsManager: {
          get: vi.fn(async () => ({ language: 'en' }))
        } as never,
        pathService: {
          getRootDirectory: vi.fn(async () => '/storage/emulated/0/BaiShou'),
          getActiveVaultNameForContext: vi.fn(async () => 'Personal')
        } as never,
        fileSystem: {} as never,
        bootstrapper: {
          getRegisteredDeps: () => ({
            shadowIndexSyncService: { syncJournalsBatch: vi.fn().mockResolvedValue(undefined) }
          }),
          runSelectiveResync
        } as never,
        reportPostSync: vi.fn(),
        refreshCheckpointForPaths: vi.fn().mockResolvedValue(undefined),
        resolveActiveUserProfileSyncRelPath: vi.fn().mockResolvedValue(null)
      }
    )

    expect(mockNotifyThemeRefresh).not.toHaveBeenCalled()
    expect(mockNotifyUserProfileRefresh).not.toHaveBeenCalled()
    expect(changeLanguageSpy).not.toHaveBeenCalled()
  })

  it('resolves seedColor with themeColor fallback and resets defaults when disk settings are empty', () => {
    // Desktop-only themeColor is honored on mobile
    expect(
      resolveMobileThemePreferenceFromSettings({
        themeMode: 'dark',
        themeColor: '#5BA8F5',
        fontSizeLevel: 4
      })
    ).toEqual({
      themeMode: 'dark',
      seedColor: '#5BA8F5',
      contentFontScale: uiFontSizeScaleFromLevel(4)
    })

    // seedColor takes precedence when both exist
    expect(
      resolveMobileThemePreferenceFromSettings({
        themeMode: 'light',
        seedColor: '#E07A5F',
        themeColor: '#5BA8F5',
        fontSizeLevel: 1
      })
    ).toEqual({
      themeMode: 'light',
      seedColor: '#E07A5F',
      contentFontScale: uiFontSizeScaleFromLevel(1)
    })

    // Missing / empty settings reset back to defaults cleanly (e.g., after switching to empty account dir)
    expect(resolveMobileThemePreferenceFromSettings({})).toEqual({
      themeMode: 'system',
      seedColor: undefined,
      contentFontScale: uiFontSizeScaleFromLevel(UI_FONT_SIZE_LEVEL_DEFAULT)
    })
  })

  it('reloads vault_registry and aligns diaryStack before indexing synced journals', async () => {
    const order: string[] = []
    const syncJournalsBatch = vi.fn(async () => {
      order.push('syncJournalsBatch')
    })
    const initRegistry = vi.fn(async () => {
      order.push('initRegistry')
    })
    const ensureDiaryStackAligned = vi.fn(async () => {
      order.push('ensureDiaryStackAligned')
      return true
    })

    await runMobileIncrementalAfterSync(
      {
        uploaded: 0,
        downloaded: 2,
        deletedLocal: 0,
        deletedRemote: 0,
        conflicts: 0,
        skipped: 0,
        failed: 0,
        downloadedPaths: ['vault_registry.json', 'Personal/Journals/2026-11-28.md'],
        deletedLocalPaths: [],
        deletedRemotePaths: [],
        uploadedPaths: [],
        conflictedPaths: [],
        failedPaths: []
      },
      {
        settingsManager: { get: vi.fn(async () => ({})) } as never,
        pathService: {
          getRootDirectory: vi.fn(async () => '/storage/emulated/0/BaiShou'),
          getActiveVaultNameForContext: vi.fn(async () => 'Personal')
        } as never,
        fileSystem: {} as never,
        vaultService: {
          initRegistry,
          getActiveVault: () => ({ id: 'vlt_cloud_1', name: 'Personal' })
        } as never,
        bootstrapper: {
          getRegisteredDeps: () => ({ shadowIndexSyncService: { syncJournalsBatch } }),
          runSelectiveResync: vi.fn().mockResolvedValue(undefined)
        } as never,
        reportPostSync: vi.fn(),
        refreshCheckpointForPaths: vi.fn().mockResolvedValue(undefined),
        resolveActiveUserProfileSyncRelPath: vi.fn().mockResolvedValue(null),
        ensureDiaryStackAligned
      }
    )

    expect(order).toEqual(['initRegistry', 'ensureDiaryStackAligned', 'syncJournalsBatch'])
    expect(syncJournalsBatch).toHaveBeenCalledWith(['2026-11-28'], true)
  })
})
