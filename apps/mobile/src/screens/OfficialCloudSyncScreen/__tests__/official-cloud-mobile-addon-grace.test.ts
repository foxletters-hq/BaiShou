import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  Platform: { OS: 'android' }
}))

vi.mock('@baishou/ui/native', () => ({
  launchAvatarImageLibraryAsync: vi.fn(),
  requestAvatarLibraryPermission: vi.fn()
}))

import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  canPurchaseBaiShouCloudAddon,
  resolveAddonCheckoutGraceAlert,
  type BaiShouCloudSubscriptionDto
} from '@baishou/shared'
import { friendlyMobileSyncError } from '../../../utils/friendly-sync-error'
import { buildDownloadQuotaHelpBreakdown } from '../official-cloud-quota-help.util'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')
const servicesDir = join(screenDir, '..', '..', 'services')

const mockT = ((
  key: string,
  defaultValue?: string | Record<string, unknown>,
  opts?: Record<string, unknown>
) => {
  const base = typeof defaultValue === 'string' ? defaultValue : key
  const params = typeof defaultValue === 'object' && defaultValue !== null ? defaultValue : opts
  if (!params) return base
  return base.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(params[k] ?? ''))
}) as unknown as TFunction

const GB = 1024 * 1024 * 1024
const ADDON_PLAN = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'addon_download_10gb')!

function buildSub(overrides: Partial<BaiShouCloudSubscriptionDto>): BaiShouCloudSubscriptionDto {
  return {
    planId: 'breeze_monthly',
    status: 'expired_readonly',
    storageQuotaBytes: 2 * GB,
    storageUsedBytes: 256 * 1024 * 1024,
    historyQuotaBytes: 2 * GB,
    historyUsedBytes: 64 * 1024 * 1024,
    historyRetentionDays: 30,
    monthlyDownloadQuotaBytes: 5 * GB,
    monthlyDownloadUsedBytes: 5 * GB,
    maxDevices: 4,
    maxSingleFileSizeBytes: 100 * 1024 * 1024,
    headRevision: 15,
    currentPeriodEnd: '2026-11-01T00:00:00.000Z',
    readonlyPeriodEnd: '2026-12-01T00:00:00.000Z',
    frozenPeriodEnd: '2026-12-08T00:00:00.000Z',
    ...overrides
  }
}

describe('Mobile Official Cloud Addon Readonly Grace & Frozen Paused Transparency', () => {
  it('formats mobile quota breakdown for readonly_capped and expired_frozen paused independent addon', () => {
    const nowMs = Date.parse('2026-11-30T10:00:00.000Z')
    const readonlySub = buildSub({
      status: 'expired_readonly',
      readonlyPeriodEnd: '2026-12-02T00:00:00.000Z',
      addonDownloadQuotaBytes: 10 * GB,
      addonDownloadUsedBytes: 3 * GB,
      addonDownloadRemainingBytes: 7 * GB,
      addonDownloadExpiresAt: '2026-12-26T00:00:00.000Z'
    })
    const readonlyBreakdown = buildDownloadQuotaHelpBreakdown({
      sub: readonlySub,
      plans: BAISHOU_CLOUD_FALLBACK_PLANS,
      activeTier: 'breeze',
      t: mockT,
      nowMs
    })
    expect(readonlyBreakdown.hasActiveAddon).toBe(true)
    expect(readonlyBreakdown.addonTone).toBe('warning')
    expect(readonlyBreakdown.addonLine).toContain('当前可下载至 2026-12-02')
    expect(readonlyBreakdown.addonLine).toContain('加油包账面有效期至 2026-12-26')
    expect(readonlyBreakdown.inlineAddonRiskNote).toContain('2026-12-02')

    const frozenSub = buildSub({
      status: 'expired_frozen',
      readonlyPeriodEnd: '2026-11-28T00:00:00.000Z',
      addonDownloadQuotaBytes: 10 * GB,
      addonDownloadUsedBytes: 2 * GB,
      addonDownloadRemainingBytes: 8 * GB,
      addonDownloadExpiresAt: '2026-12-20T00:00:00.000Z'
    })
    const frozenBreakdown = buildDownloadQuotaHelpBreakdown({
      sub: frozenSub,
      plans: BAISHOU_CLOUD_FALLBACK_PLANS,
      activeTier: 'breeze',
      t: mockT,
      nowMs
    })
    expect(frozenBreakdown.hasActiveAddon).toBe(false)
    expect(frozenBreakdown.addonTone).toBe('paused')
    expect(frozenBreakdown.addonLine).toContain('已随只读宽限期结束暂停使用')
    expect(frozenBreakdown.addonLine).toContain('2026-12-20 前续费会员可恢复剩余 8 GB')
    expect(frozenBreakdown.inlineAddonRiskNote).toContain('已随只读宽限期结束暂停使用')
  })

  it('keeps <1h purchase allowed, computes mobile <24h / >24h alerts, and preserves server readonly hint in friendlyMobileSyncError', () => {
    const sub30m = buildSub({
      status: 'expired_readonly',
      readonlyPeriodEnd: '2026-12-01T00:00:00.000Z'
    })
    const now30mLeft = Date.parse('2026-11-30T23:30:00.000Z')
    expect(canPurchaseBaiShouCloudAddon(sub30m, 'expired_readonly', now30mLeft)).toBe(true)

    const criticalAlert = resolveAddonCheckoutGraceAlert({
      plan: ADDON_PLAN,
      sub: sub30m,
      t: mockT,
      formatDeadline: (iso) => iso.slice(0, 16).replace('T', ' '),
      nowMs: now30mLeft
    })
    expect(criticalAlert?.level).toBe('critical')
    expect(criticalAlert?.message).toContain('仅剩 30 分钟')

    const detailedErr =
      '[BaiShouCloud] GET /v1/sync/download-url failed (403 DOWNLOAD_TRAFFIC_EXCEEDED): 下载流量不足；当前处于只读宽限期（至 2026-12-01 截止），购买加油包不延长只读宽限期'
    expect(friendlyMobileSyncError(detailedErr, mockT)).toContain('购买加油包不延长只读宽限期')
    expect(
      friendlyMobileSyncError('DOWNLOAD_TRAFFIC_EXCEEDED', mockT, {
        isReadonlyGrace: true,
        readonlyDeadline: '2026-12-01 00:00'
      })
    ).toContain('2026-12-01 00:00')
  })

  it('wires mobile checkout alert, plans card readonly copy, celebration readonly deadline, and poller propagation', () => {
    const checkoutSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileCheckoutModal.tsx'),
      'utf8'
    )
    const alertSrc = readFileSync(join(screenDir, 'OfficialCloudMobileAddonGraceAlert.tsx'), 'utf8')
    const plansCardSrc = readFileSync(join(screenDir, 'OfficialCloudMobilePlansCard.tsx'), 'utf8')
    const plansScreenSrc = readFileSync(join(screenDir, 'OfficialCloudPlansScreen.tsx'), 'utf8')
    const celebrateSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileCelebrationModal.tsx'),
      'utf8'
    )
    const pollerSrc = readFileSync(
      join(servicesDir, 'mobile-baishou-cloud-order-poller.service.ts'),
      'utf8'
    )

    expect(checkoutSrc).toContain('<OfficialCloudMobileAddonGraceAlert')
    expect(alertSrc).toContain('accessibilityRole="alert"')
    expect(alertSrc).toContain('resolveAddonCheckoutGraceAlert')
    expect(plansCardSrc).toContain('addon_card_desc_readonly')
    expect(plansScreenSrc).toContain('canPurchaseBaiShouCloudAddon')
    expect(celebrateSrc).toContain('celebrate_addon_readonly_desc')
    expect(celebrateSrc).toContain('celebrate_addon_readonly_pill')
    expect(pollerSrc).toContain('readonlyDeadline:')
  })
})
