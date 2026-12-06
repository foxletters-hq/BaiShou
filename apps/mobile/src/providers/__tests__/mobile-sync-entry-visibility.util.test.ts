import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { S3SyncConfig } from '@baishou/shared'
import { resolveMobileDiarySyncEntryState } from '../mobile-sync-entry-visibility.util'

const here = dirname(fileURLToPath(import.meta.url))
const mobileSrcRoot = join(here, '..', '..')

const BASE_S3: S3SyncConfig = {
  enabled: false,
  target: 's3',
  endpoint: '',
  region: '',
  bucket: '',
  accessKey: '',
  secretKey: '',
  path: 'memories_sync'
}

describe('resolveMobileDiarySyncEntryState', () => {
  it('hides sync entry when config is null or disabled', () => {
    expect(resolveMobileDiarySyncEntryState({ config: null, session: null })).toEqual({
      syncMode: null,
      isConfigured: false,
      isEnabled: false
    })
    expect(resolveMobileDiarySyncEntryState({ config: BASE_S3, session: null })).toEqual({
      syncMode: null,
      isConfigured: false,
      isEnabled: false
    })
  })

  it('hides sync entry when stale disk config has baishou-cloud enabled=true but user is NOT logged in', () => {
    const staleCloudCfg: S3SyncConfig = {
      ...BASE_S3,
      target: 'baishou-cloud',
      enabled: true,
      cloudApiBaseUrl: 'https://cloud.example.com',
      cloudReady: false
    }
    const result = resolveMobileDiarySyncEntryState({
      config: staleCloudCfg,
      session: { loggedIn: false, unlocked: false, subscriptionStatus: null }
    })
    expect(result).toEqual({
      syncMode: null,
      isConfigured: false,
      isEnabled: false
    })
  })

  it('hides official cloud cloud-button when logged in but E2EE key locked or subscription inactive/expired', () => {
    const readyCfg: S3SyncConfig = {
      ...BASE_S3,
      target: 'baishou-cloud',
      enabled: true,
      cloudApiBaseUrl: 'https://cloud.example.com',
      cloudReady: true
    }

    expect(
      resolveMobileDiarySyncEntryState({
        config: readyCfg,
        session: { loggedIn: true, unlocked: false, subscriptionStatus: 'active' }
      }).syncMode
    ).toBeNull()

    expect(
      resolveMobileDiarySyncEntryState({
        config: readyCfg,
        session: { loggedIn: true, unlocked: true, subscriptionStatus: 'inactive' }
      }).syncMode
    ).toBeNull()

    expect(
      resolveMobileDiarySyncEntryState({
        config: readyCfg,
        session: { loggedIn: true, unlocked: true, subscriptionStatus: 'expired_readonly' }
      }).syncMode
    ).toBeNull()

    expect(
      resolveMobileDiarySyncEntryState({
        config: readyCfg,
        session: { loggedIn: true, unlocked: true, subscriptionStatus: null }
      }).syncMode
    ).toBeNull()
  })

  it('shows official-cloud pill ONLY when enabled, logged in, unlocked, and subscription is active', () => {
    const readyCfg: S3SyncConfig = {
      ...BASE_S3,
      target: 'baishou-cloud',
      enabled: true,
      cloudApiBaseUrl: 'https://cloud.example.com',
      cloudReady: true
    }
    expect(
      resolveMobileDiarySyncEntryState({
        config: readyCfg,
        session: { loggedIn: true, unlocked: true, subscriptionStatus: 'active' }
      })
    ).toEqual({
      syncMode: 'official-cloud',
      isConfigured: true,
      isEnabled: true
    })
  })

  it('hides self-hosted S3/WebDAV button when enabled=true but credentials are incomplete, shows when complete', () => {
    expect(
      resolveMobileDiarySyncEntryState({
        config: { ...BASE_S3, target: 's3', enabled: true, endpoint: 'https://s3.example.com' },
        session: null
      })
    ).toEqual({
      syncMode: null,
      isConfigured: false,
      isEnabled: true
    })

    expect(
      resolveMobileDiarySyncEntryState({
        config: {
          ...BASE_S3,
          target: 's3',
          enabled: true,
          endpoint: 'https://s3.example.com',
          bucket: 'vault',
          accessKey: 'ak',
          secretKey: 'sk'
        },
        session: null
      })
    ).toEqual({
      syncMode: 'self-hosted',
      isConfigured: true,
      isEnabled: true
    })

    expect(
      resolveMobileDiarySyncEntryState({
        config: {
          ...BASE_S3,
          target: 'webdav',
          enabled: true,
          webdavUrl: 'https://dav.example.com/dav',
          accessKey: 'alice'
        },
        session: null
      })
    ).toEqual({
      syncMode: 'self-hosted',
      isConfigured: true,
      isEnabled: true
    })
  })

  it('wires DiaryScreen cloud button to diarySyncMode and guards IncrementalSyncConfigSheet with isIncrementalSyncReady', () => {
    const diaryScreenSrc = readFileSync(
      join(mobileSrcRoot, 'screens', 'DiaryScreen', 'DiaryScreen.tsx'),
      'utf8'
    )
    expect(diaryScreenSrc).toContain('onSyncPress={diarySyncMode ? handleSyncPress : undefined}')
    expect(diaryScreenSrc).toContain('syncMode={diarySyncMode}')
    expect(diaryScreenSrc).toContain('isServerDisconnected={isServerDisconnected}')

    const appBarSrc = readFileSync(
      join(mobileSrcRoot, 'screens', 'DiaryScreen', 'components', 'DiaryAppBar.tsx'),
      'utf8'
    )
    expect(appBarSrc).toContain('<DiarySyncCloudButton')
    expect(appBarSrc).toContain('isServerDisconnected={isServerDisconnected}')

    const cloudButtonSrc = readFileSync(
      join(mobileSrcRoot, 'screens', 'DiaryScreen', 'components', 'DiarySyncCloudButton.tsx'),
      'utf8'
    )
    // 自建 S3/WebDAV 仅常驻展示按钮而不渲染三色连接状态圆点；官方云渲染红(未连接)/黄(待同步)/绿(已连通同步)三态
    expect(cloudButtonSrc).toContain('const statusDotColor = !isOfficialCloud')
    expect(cloudButtonSrc).toContain('? null')
    expect(cloudButtonSrc).toContain(': effectiveDisconnected')
    expect(cloudButtonSrc).toContain('? colors.error')
    expect(cloudButtonSrc).toContain(': effectivePending')
    expect(cloudButtonSrc).toContain('? colors.warning')
    expect(cloudButtonSrc).toContain(': colors.success')

    const sheetSrc = readFileSync(
      join(mobileSrcRoot, 'screens', 'IncrementalSyncConfigSheet.tsx'),
      'utf8'
    )
    expect(sheetSrc).toContain('isIncrementalSyncReady(config)')
    expect(sheetSrc).not.toMatch(
      /const isOfficialCloudActive\s*=\s*config\.target === 'baishou-cloud' && config\.enabled === true/
    )
  })

  it('does not stick hasPendingSync after manual/auto planning discovers pending changes', () => {
    const providerSrc = readFileSync(
      join(mobileSrcRoot, 'providers', 'IncrementalSyncProvider.tsx'),
      'utf8'
    )
    const utilSrc = readFileSync(
      join(mobileSrcRoot, 'providers', 'mobile-sync-entry-visibility.util.ts'),
      'utf8'
    )
    expect(utilSrc).toContain('options?.countAsMutation !== false')
    expect(providerSrc).toContain(
      'onManualPendingChanges: () => markPendingChangesRef.current({ countAsMutation: false })'
    )
    expect(providerSrc).toContain('markPendingChangesRef.current({ countAsMutation: false })')
  })
})
