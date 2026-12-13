import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@baishou/ui/native', () => ({
  launchAvatarImageLibraryAsync: vi.fn(),
  requestAvatarLibraryPermission: vi.fn()
}))

import { resolveMobileMemberBannerDesc } from '../official-cloud-mobile.utils'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')

const mockT = ((_key: string, fallback?: string, opts?: Record<string, unknown>) => {
  if (!fallback) return _key
  if (!opts) return fallback
  return fallback.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(opts[k] ?? ''))
}) as unknown as Parameters<typeof resolveMobileMemberBannerDesc>[0]['t']

describe('OfficialCloudSyncScreen non-blocking entry & background status refresh', () => {
  it('shows syncing banner while initial background overview is in-flight and offline message only after failure', () => {
    const syncingText = resolveMobileMemberBannerDesc({
      sub: null,
      subStatus: 'active',
      refreshing: true,
      overviewError: null,
      formatShortDate: (iso) => (iso ? iso.slice(0, 10) : '未设置'),
      t: mockT
    })
    expect(syncingText).toContain('正在从云端同步最新会员期限与配额明细')

    const offlineText = resolveMobileMemberBannerDesc({
      sub: null,
      subStatus: 'active',
      refreshing: false,
      overviewError: '连接白守云服务超时，请检查当前网络后重试',
      formatShortDate: (iso) => (iso ? iso.slice(0, 10) : '未设置'),
      t: mockT
    })
    expect(offlineText).toContain('暂时无法连接云端刷新最新配额明细')
  })

  it('places online device summary on its own line below subscription expiry without stray middot', () => {
    const activeSub = {
      status: 'active' as const,
      planId: 'breeze_monthly',
      currentPeriodEnd: '2026-12-31T23:59:59.000Z',
      readonlyPeriodEnd: null,
      frozenPeriodEnd: null,
      storageUsedBytes: 0,
      storageQuotaBytes: 1024,
      historyUsedBytes: 0,
      historyQuotaBytes: 1024,
      historyRetentionDays: 30,
      monthlyDownloadUsedBytes: 0,
      monthlyDownloadQuotaBytes: 1024,
      maxSingleFileSizeBytes: 10 * 1024 * 1024,
      maxDevices: 5,
      headRevision: 1
    }
    const text = resolveMobileMemberBannerDesc({
      sub: activeSub,
      subStatus: 'active',
      activeDeviceCount: 2,
      refreshing: false,
      overviewError: null,
      formatShortDate: (iso) => (iso ? iso.slice(0, 10) : '未设置'),
      t: mockT
    })
    expect(text).toBe('有效期至 2026-12-31\n在线设备 2 / 5 台')

    const devicesOnlyText = resolveMobileMemberBannerDesc({
      sub: { ...activeSub, currentPeriodEnd: null },
      subStatus: 'active',
      activeDeviceCount: 1,
      refreshing: false,
      overviewError: null,
      formatShortDate: (iso) => (iso ? iso.slice(0, 10) : '未设置'),
      t: mockT
    })
    expect(devicesOnlyText).toBe('在线设备 1 / 5 台')
  })

  it('unblocks page entry immediately via peekSessionState + local getSessionState and guards auto-enable with syncCfgLoaded', () => {
    const screenSrc = readFileSync(join(screenDir, 'OfficialCloudSyncScreen.tsx'), 'utf8')
    expect(screenSrc).toContain('mobileBaiShouCloudSessionStore.peekSessionState()')
    expect(screenSrc).toContain('setInitializing(false)')
    expect(screenSrc).toContain('syncCfgLoaded')
    expect(screenSrc).toContain('initializing: initializing || !syncCfgLoaded')
    expect(screenSrc).not.toContain('refreshAll().finally(() => setInitializing(false))')

    const mountStart = screenSrc.indexOf(
      'currentSession = await mobileBaiShouCloudSessionStore.getSessionState()'
    )
    const initFalseIdx = screenSrc.indexOf('if (!cancelled) setInitializing(false)', mountStart)
    const refreshBgIdx = screenSrc.indexOf(
      'void refreshAll({ initialSession: currentSession })',
      mountStart
    )
    expect(mountStart).toBeGreaterThan(-1)
    expect(initFalseIdx).toBeGreaterThan(mountStart)
    expect(refreshBgIdx).toBeGreaterThan(initFalseIdx)
  })
})
