import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN,
  BAISHOU_CLOUD_USER_AGREEMENT_VERSION,
  BaiShouCloudApiError,
  canPurchaseBaiShouCloudAddon,
  formatBaiShouCloudOperationError,
  resolveAddonCheckoutGraceAlert,
  resolveBaiShouCloudDownloadQuotaState,
  resolveBaiShouCloudDownloadTrafficError,
  resolveBaiShouCloudReadonlyGraceState,
  resolveIndependentAddonLifecycleKind,
  type BaiShouCloudSubscriptionDto
} from '../../index'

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

const ADDON_PLAN = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'addon_download_10gb')!
const SAKURA_PLAN = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'sakura_monthly')!
const GB = 1024 * 1024 * 1024

function makeSub(overrides: Partial<BaiShouCloudSubscriptionDto>): BaiShouCloudSubscriptionDto {
  return {
    planId: 'sakura_monthly',
    status: 'expired_readonly',
    storageQuotaBytes: 100 * 1024 * 1024,
    storageUsedBytes: 10 * 1024 * 1024,
    historyQuotaBytes: 100 * 1024 * 1024,
    historyUsedBytes: 5 * 1024 * 1024,
    historyRetentionDays: 30,
    monthlyDownloadQuotaBytes: 1 * GB,
    monthlyDownloadUsedBytes: 1 * GB,
    maxDevices: 2,
    maxSingleFileSizeBytes: 50 * 1024 * 1024,
    headRevision: 8,
    currentPeriodEnd: '2026-11-01T00:00:00.000Z',
    readonlyPeriodEnd: '2026-12-01T00:00:00.000Z',
    frozenPeriodEnd: '2026-12-08T00:00:00.000Z',
    ...overrides
  }
}

describe('baishou-cloud-addon-grace & legal/error synchronization', () => {
  const BASE_NOW_MS = Date.parse('2026-11-30T23:15:00.000Z') // 距离 12-01T00:00:00Z 仅剩 45 分钟

  it('classifies <24h critical red alert (minutes & hours) vs >24h amber warning and allows <1h emergency purchase', () => {
    const sub45Min = makeSub({
      status: 'expired_readonly',
      readonlyPeriodEnd: '2026-12-01T00:00:00.000Z'
    })
    expect(canPurchaseBaiShouCloudAddon(sub45Min, null, BASE_NOW_MS)).toBe(true)

    const critical45m = resolveAddonCheckoutGraceAlert({
      plan: ADDON_PLAN,
      sub: sub45Min,
      t: mockT,
      formatDeadline: (iso) => iso.slice(0, 16).replace('T', ' '),
      nowMs: BASE_NOW_MS
    })
    expect(critical45m?.level).toBe('critical')
    expect(critical45m?.remainingLabel).toBe('45 分钟')
    expect(critical45m?.message).toContain('仅剩 45 分钟')
    expect(critical45m?.message).toContain('不会延长只读宽限期与数据清理时间')

    // 刚好剩余 5 小时（本地 status 仍为 active，但已过 currentPeriodEnd）
    const nowMinus5h = Date.parse('2026-11-30T19:00:00.000Z')
    const subLocalReadonly = makeSub({
      status: 'active',
      currentPeriodEnd: '2026-11-30T19:00:00.000Z',
      readonlyPeriodEnd: '2026-12-01T00:00:00.000Z'
    })
    const localGrace = resolveBaiShouCloudReadonlyGraceState(subLocalReadonly, null, nowMinus5h)
    expect(localGrace.isReadonlyGrace).toBe(true)
    expect(localGrace.isCriticalUnder24h).toBe(true)

    const critical5h = resolveAddonCheckoutGraceAlert({
      plan: ADDON_PLAN,
      sub: subLocalReadonly,
      t: mockT,
      formatDeadline: (iso) => iso,
      nowMs: nowMinus5h
    })
    expect(critical5h?.level).toBe('critical')
    expect(critical5h?.remainingLabel).toBe('5 小时')
    expect(critical5h?.message).toContain('仅剩 5 小时')

    // 剩余 5 天（> 24h）-> 琥珀色 warning
    const nowMinus5d = Date.parse('2026-11-26T00:00:00.000Z')
    const amber5d = resolveAddonCheckoutGraceAlert({
      plan: ADDON_PLAN,
      sub: sub45Min,
      t: mockT,
      formatDeadline: (iso) => iso.slice(0, 10),
      nowMs: nowMinus5d
    })
    expect(amber5d?.level).toBe('warning')
    expect(amber5d?.remainingDays).toBe(5)
    expect(amber5d?.message).toContain('剩余约 5 天')
    expect(amber5d?.message).toContain('2026-12-01')

    // 购买常规四季套餐或处于正常有效期内不弹宽限期警告
    expect(
      resolveAddonCheckoutGraceAlert({
        plan: SAKURA_PLAN,
        sub: sub45Min,
        t: mockT,
        formatDeadline: (iso) => iso,
        nowMs: BASE_NOW_MS
      })
    ).toBeNull()

    // 超过 readonlyPeriodEnd 后本地实时演进为 expired_frozen，禁止继续新购加油包
    const afterDeadlineMs = Date.parse('2026-12-01T00:00:01.000Z')
    expect(canPurchaseBaiShouCloudAddon(sub45Min, null, afterDeadlineMs)).toBe(false)
  })

  it('distinguishes active_normal, readonly_capped, and frozen_paused independent addon states', () => {
    const subReadonly = makeSub({
      status: 'expired_readonly',
      readonlyPeriodEnd: '2026-12-02T00:00:00.000Z',
      addonDownloadQuotaBytes: 10 * GB,
      addonDownloadUsedBytes: 2 * GB,
      addonDownloadRemainingBytes: 8 * GB,
      addonDownloadExpiresAt: '2026-12-25T00:00:00.000Z'
    })
    const quotaReadonly = resolveBaiShouCloudDownloadQuotaState(
      subReadonly,
      BAISHOU_CLOUD_FALLBACK_PLANS
    )
    expect(
      resolveIndependentAddonLifecycleKind({
        sub: subReadonly,
        quotaState: quotaReadonly,
        nowMs: Date.parse('2026-11-30T12:00:00.000Z')
      })
    ).toBe('readonly_capped')

    const subFrozen = makeSub({
      status: 'expired_frozen',
      readonlyPeriodEnd: '2026-11-28T00:00:00.000Z',
      frozenPeriodEnd: '2026-12-05T00:00:00.000Z',
      addonDownloadQuotaBytes: 10 * GB,
      addonDownloadUsedBytes: 1 * GB,
      addonDownloadRemainingBytes: 9 * GB,
      addonDownloadExpiresAt: '2026-12-20T00:00:00.000Z'
    })
    const quotaFrozen = resolveBaiShouCloudDownloadQuotaState(
      subFrozen,
      BAISHOU_CLOUD_FALLBACK_PLANS
    )
    expect(
      resolveIndependentAddonLifecycleKind({
        sub: subFrozen,
        quotaState: quotaFrozen,
        nowMs: Date.parse('2026-11-30T12:00:00.000Z')
      })
    ).toBe('frozen_paused')
  })

  it('preserves server readonly deadline details on DOWNLOAD_TRAFFIC_EXCEEDED and aligns 2026-12-01 agreement clause', () => {
    const detailedServerErr = new BaiShouCloudApiError(
      403,
      'DOWNLOAD_TRAFFIC_EXCEEDED',
      '当月下载流量已用尽。当前处于只读宽限期（至 2026-12-01 08:00 截止），购买流量加油包不会延长只读宽限期'
    )
    const preserved = formatBaiShouCloudOperationError(detailedServerErr, mockT, 'fallback')
    expect(preserved).toContain('2026-12-01 08:00')
    expect(preserved).toContain('不会延长只读宽限期')

    const clientReadonlyMsg = resolveBaiShouCloudDownloadTrafficError(
      'DOWNLOAD_TRAFFIC_EXCEEDED',
      mockT,
      {
        isReadonlyGrace: true,
        readonlyDeadline: '2026-12-01 12:00'
      }
    )
    expect(clientReadonlyMsg).toContain('2026-12-01 12:00')
    expect(clientReadonlyMsg).toContain('不延长只读宽限期')

    const defaultMsg = resolveBaiShouCloudDownloadTrafficError('DOWNLOAD_TRAFFIC_EXCEEDED', mockT)
    expect(defaultMsg).toContain('下行流量已用尽')
    expect(defaultMsg).toContain('不延长订阅或只读宽限期')

    expect(BAISHOU_CLOUD_USER_AGREEMENT_VERSION).toBe('2026-12-01')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain(
      '单次购买或兑换的 **10GB 下载流量加油包自生效之时起账面有效期为 30 天**'
    )
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain(
      '若您在只读宽限期剩余不足 30 天时购买或兑换加油包，只读宽限期届满后云端访问将同步停止（若在该加油包 30 天账面有效期内重新续费开通会员，剩余未消耗的加油包额度可恢复继续使用）。'
    )
  })
})
