import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import {
  advanceMonotonicSyncPercent,
  createThrottledSyncProgressPublisher,
  mapSyncPhaseProgressToPercent,
  type IncrementalSyncPlanPreview
} from '@baishou/shared'
import { useSyncStore } from '@baishou/store'
import {
  inspectReadonlyGracePlan,
  verifyOfficialCloudSubscriptionForSync
} from '../../../hooks/official-cloud-sync-guard.helper'

function makePreview(items: IncrementalSyncPlanPreview['items']): IncrementalSyncPlanPreview {
  return {
    activeVaultName: 'default',
    registeredVaults: ['default'],
    vaultSummaries: [],
    items,
    warnings: [],
    changeCount: items.length,
    skippedCount: 0,
    totalUploadBytes: 0,
    totalDownloadBytes: 0,
    boundaryIssues: {
      unknownVaultPaths: [],
      diskVaultsNotInRegistry: [],
      registryVaultsMissingOnDisk: []
    },
    requiresHighDivergenceConfirm: false,
    deletePropagationBlocked: false
  }
}

describe('Official Cloud Live Acceptance Fixes (Tasks 1–6 + White/Neutral Top-Bar Pill)', () => {
  beforeEach(() => {
    useSyncStore.getState().reset()
  })

  it('Task 1: cancel() drops buffered progress frames so 403 mid-sync never flushes zombie 71/191 after error', () => {
    vi.useFakeTimers()
    try {
      const emitted: Array<{ current: number; total: number }> = []
      const pub = createThrottledSyncProgressPublisher((ev) => {
        emitted.push({ current: ev.current, total: ev.total })
      }, 100)

      // Immediate first tick
      pub.publish({ phase: 'syncing', current: 1, total: 191 })
      expect(emitted).toEqual([{ current: 1, total: 191 }])

      // Buffered tick within 100ms throttle window (e.g. file 71/191 right before 403 error)
      pub.publish({ phase: 'syncing', current: 71, total: 191 })
      expect(emitted).toHaveLength(1)

      // Error occurs -> cancel() instead of flush()
      pub.cancel()
      vi.advanceTimersByTime(500)
      pub.flush()

      expect(emitted).toEqual([{ current: 1, total: 191 }])
    } finally {
      vi.useRealTimers()
    }
  })

  it('Task 1: monotonic progress percentage never jumps backwards across phases and resets on idle/error', () => {
    const seq = [
      { phase: 'scanning' as const, current: 0, total: 1 },
      { phase: 'scanning' as const, current: 1, total: 1 },
      { phase: 'comparing' as const, current: 0, total: 1 },
      { phase: 'comparing' as const, current: 1, total: 1 },
      { phase: 'syncing' as const, current: 0, total: 191 },
      { phase: 'syncing' as const, current: 71, total: 191 },
      { phase: 'syncing' as const, current: 191, total: 191 },
      { phase: 'finalizing' as const, current: 1, total: 1 }
    ]

    let pct: number | null = null
    const history: number[] = []
    for (const ev of seq) {
      pct = advanceMonotonicSyncPercent(pct, ev)
      expect(pct).not.toBeNull()
      history.push(pct!)
    }

    for (let i = 1; i < history.length; i++) {
      expect(history[i]!).toBeGreaterThanOrEqual(history[i - 1]!)
    }
    expect(history[0]).toBeGreaterThanOrEqual(1)
    expect(history[history.length - 1]).toBeLessThanOrEqual(99)
    expect(mapSyncPhaseProgressToPercent({ phase: 'syncing', current: 71, total: 191 })).toBe(47)

    useSyncStore.getState().setStatus('syncing')
    useSyncStore.getState().setProgress({ phase: 'syncing', current: 71, total: 191 })
    expect(useSyncStore.getState().progressPercent).toBe(47)
    useSyncStore.getState().setStatus('idle')
    expect(useSyncStore.getState().progressPercent).toBeNull()

    const appSrc = fs.readFileSync(path.resolve(__dirname, '../../../App.tsx'), 'utf8')
    expect(appSrc).toContain("if (currentStatus !== 'syncing' && currentStatus !== 'planning')")
  })

  it('Task 2 + White Pill: hides OfficialCloudTitleBarPill unless active, blocks uploads in 30-day readonly grace, and removes primary tint from TitleBar pill', async () => {
    const titleBarSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../components/TitleBar/index.tsx'),
      'utf8'
    )
    expect(titleBarSrc).toContain("session?.subscriptionStatus === 'active'")
    expect(titleBarSrc).toContain("overview?.subscription?.status === 'active'")
    expect(titleBarSrc).toContain('BAISHOU_CLOUD_STATUS_CHANGED_EVENT')

    const titleBarCss = fs.readFileSync(
      path.resolve(__dirname, '../../../components/TitleBar/TitleBar.module.css'),
      'utf8'
    )
    const pillStart = titleBarCss.indexOf('.officialAutoSyncPill {')
    const pillSection = titleBarCss.slice(pillStart)
    expect(pillStart).toBeGreaterThan(0)
    expect(pillSection).not.toContain('--color-primary')
    expect(pillSection).toContain('var(--bg-surface)')
    expect(pillSection).toContain('font-variant-numeric: tabular-nums')

    const mockT = ((_k: string, fallback?: string) => fallback ?? _k) as never

    const uploadOnlyPlan = makePreview([
      { filePath: 'default/a.md', action: 'upload', vaultScope: 'default', sizeBytes: 120 }
    ])
    expect(inspectReadonlyGracePlan(uploadOnlyPlan, mockT)).toEqual({
      canPull: false,
      message: '当前会员处于 30 天只读宽限期，暂不支持上传新增或修改内容，续费后即可恢复双向同步'
    })

    const mixedPlan = makePreview([
      { filePath: 'default/a.md', action: 'upload', vaultScope: 'default', sizeBytes: 120 },
      { filePath: 'default/b.md', action: 'download', vaultScope: 'default', sizeBytes: 240 }
    ])
    expect(inspectReadonlyGracePlan(mixedPlan, mockT)).toEqual({
      canPull: true,
      skippedUploadsNotice:
        '当前会员处于 30 天只读宽限期，已为你拉取云端更新；本地新增或修改内容需续费后上传'
    })
    ;(globalThis as Record<string, unknown>).window = {
      api: {
        baishouCloud: {
          getSessionState: vi.fn().mockResolvedValue({
            loggedIn: true,
            unlocked: true,
            subscriptionStatus: 'expired_frozen'
          }),
          getAccountOverview: vi.fn().mockResolvedValue({
            subscription: { status: 'expired_frozen' }
          })
        }
      }
    }
    const gate = await verifyOfficialCloudSubscriptionForSync(false, mockT)
    expect(gate).toEqual({
      allowed: false,
      status: 'expired_frozen',
      warningMessage: '当前会员已到期暂停，请先续费订阅后再恢复云同步'
    })
  })

  it('Tasks 3, 4, 5, 6: removes peaceBadge, restores 3-col history quota, adds recovery-key reset tab & guide, and implements unified order deferred channel', () => {
    const plansSrc = fs.readFileSync(path.join(__dirname, 'OfficialCloudPlansSection.tsx'), 'utf8')
    expect(plansSrc).not.toContain('安心之选')
    expect(plansSrc).not.toContain('planCardRecommended')
    expect(plansSrc).toContain('${styles.planActionBtn} ${styles.primaryBtn}')
    expect(plansSrc).toContain('当前周期不可降级')
    expect(plansSrc).toContain('disabled={isDowngradeDisabled}')
    expect(plansSrc).toContain('<Modal')
    expect(plansSrc).toContain('<PackagePlus')
    expect(plansSrc).not.toContain('➕')

    const quotaCss = fs.readFileSync(path.join(__dirname, 'OfficialCloudLayers.module.css'), 'utf8')
    expect(quotaCss).toContain('grid-template-columns: repeat(3, minmax(0, 1fr));')

    const keyModalSrc = fs.readFileSync(path.join(__dirname, 'OfficialCloudKeyModal.tsx'), 'utf8')
    const keyGuideSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudKeyGuideBlocks.tsx'),
      'utf8'
    )
    expect(keyModalSrc).toContain('验证原密码修改')
    expect(keyModalSrc).toContain('用应急恢复码重设')
    expect(keyGuideSrc).toContain('应急恢复码有什么用？')
    expect(keyGuideSrc).toContain('换新电脑 / 新手机首次解锁时填写')
    expect(keyGuideSrc).toContain('使用恢复码重设密码')

    const checkoutSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudCheckoutModal.tsx'),
      'utf8'
    )
    const ordersSrc = fs.readFileSync(path.join(__dirname, 'OfficialCloudOrdersModal.tsx'), 'utf8')
    expect(ordersSrc).toContain('待支付确认')
    expect(checkoutSrc).toContain('正在生成统一订单号…')
  })

  it('Batch 3 polish: removes duplicate loading icons, adds official contact footer, constrains nickname width, and upgrades celebration modal', () => {
    const controlSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudSyncControlSection.tsx'),
      'utf8'
    )
    expect(controlSrc).toContain('{!(isSyncing || isPlanning) ? <RefreshCw size={13} /> : null}')
    expect(controlSrc).toContain('{!testingConn ? <ShieldCheck size={13} /> : null}')

    const headerSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudAccountHeader.tsx'),
      'utf8'
    )
    expect(headerSrc).toContain('{!savingNickname ? <Check size={13} /> : null}')
    expect(headerSrc).toContain('{!loggingOut ? <LogOut size={13} /> : null}')
    expect(headerSrc).toContain('layerStyles.nicknameInputBox')

    const supportSrc = fs.readFileSync(path.join(__dirname, 'OfficialCloudSupportCard.tsx'), 'utf8')
    expect(supportSrc).toContain('234030411')
    expect(supportSrc).toContain('618635637')
    expect(supportSrc).toContain('ansontrio1004@gmail.com')

    const pageSrc = fs.readFileSync(path.join(__dirname, 'OfficialCloudSyncPage.tsx'), 'utf8')
    expect(pageSrc).toContain('<OfficialCloudSupportCard />')
    expect(pageSrc).toContain('isOpen={plansModalOpen}')

    const celebrateSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudCelebrationModal.tsx'),
      'utf8'
    )
    expect(celebrateSrc).toContain('resolveTierHeroDisplay')
    expect(celebrateSrc).toContain('celebratePlanHeroTitle')
    expect(celebrateSrc).toContain('celebrateExpiryPill')
    expect(celebrateSrc).toContain('celebrateGlowPulse')
    expect(celebrateSrc).not.toContain('➕')
  })

  it('Live Acceptance Item 1: cleans IPC fetch errors, preserves cached active subscription when server is offline, and clarifies unchanging recovery code', () => {
    const preloadSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../../../preload/baishou-cloud.api.ts'),
      'utf8'
    )
    expect(preloadSrc).toContain('cleanIpcInvokeError')
    expect(preloadSrc).toContain('Error invoking remote method')

    const headerSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudAccountHeader.tsx'),
      'utf8'
    )
    expect(headerSrc).toContain('session.subscriptionStatus')
    expect(headerSrc).toContain('isOfflineWithoutOverview')
    expect(headerSrc).toContain('member_plaque_offline_cached_desc')

    const pageSrc = fs.readFileSync(path.join(__dirname, 'OfficialCloudSyncPage.tsx'), 'utf8')
    expect(pageSrc).toContain('overviewError')

    const zhLocale = (
      JSON.parse(
        fs.readFileSync(
          path.resolve(
            __dirname,
            '../../../../../../../../packages/shared/src/i18n/locales/zh/official-cloud.json'
          ),
          'utf8'
        )
      ) as { official_cloud: Record<string, string> }
    ).official_cloud
    expect(zhLocale.key_change_intro).toContain('无需重新上传')
    expect(zhLocale.key_change_intro).toContain('原应急恢复码保持有效')
    expect(zhLocale.key_change_intro).not.toContain('生成新的「应急恢复码」')
    expect(zhLocale.btn_confirm_change_key).toBe('确认更新加密密码')
    expect(zhLocale.toast_key_changed).toContain('原应急恢复码继续有效')
  })

  it('tracks 30-day independent add-on pack, gates add-on & post-grace cloud versions, and updates honest cleanup-queue copy', () => {
    const quotaSrc = fs.readFileSync(path.join(__dirname, 'OfficialCloudQuotaCard.tsx'), 'utf8')
    expect(quotaSrc).toContain('resolveBaiShouCloudDownloadQuotaState')
    expect(quotaSrc).toContain('HelpTooltip')
    expect(quotaSrc).toContain('quota_download_addon_independent_detail')
    expect(quotaSrc).not.toContain('quota_addon_suffix')
    expect(quotaSrc).not.toContain('quota_addon_independent_line')

    const plansSrc = fs.readFileSync(path.join(__dirname, 'OfficialCloudPlansSection.tsx'), 'utf8')
    expect(plansSrc).toContain('canPurchaseAddon')
    expect(plansSrc).toContain('disabled={!canPurchaseAddon}')
    expect(plansSrc).toContain('btn_addon_requires_membership')
    expect(plansSrc).toContain('addonDownloadExpiresAt')

    const checkoutSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudCheckoutModal.tsx'),
      'utf8'
    )
    expect(checkoutSrc).toContain('checkout_modal_title_addon')

    const celebrateSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudCelebrationModal.tsx'),
      'utf8'
    )
    expect(celebrateSrc).toContain('const hasExpiry = Boolean(celebration?.expiresAt)')

    const controlSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudSyncControlSection.tsx'),
      'utf8'
    )
    expect(controlSrc).toContain('canAccessCloudVersions')
    expect(controlSrc).toContain('err_versions_subscription_locked')

    const versionsSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudVersionsModal.tsx'),
      'utf8'
    )
    expect(versionsSrc).toContain('canAccessVersions')

    const zhLocale = (
      JSON.parse(
        fs.readFileSync(
          path.resolve(
            __dirname,
            '../../../../../../../../packages/shared/src/i18n/locales/zh/official-cloud.json'
          ),
          'utf8'
        )
      ) as { official_cloud: Record<string, string> }
    ).official_cloud
    expect(zhLocale.sub_grace_banner).toContain('进入自动清理队列')
    expect(zhLocale.sub_grace_banner).toContain('最晚于 7 天内清理完毕')
    expect(zhLocale.sub_grace_banner).not.toMatch(/在?\s*7\s*天内进入/)
    expect(zhLocale.sub_frozen_banner).toContain('自动清理队列')
    expect(zhLocale.addon_card_desc).toContain('30 天有效')
    expect(zhLocale.adv_versions_desc).toContain('最多留存 5 版')

    const headerSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudAccountHeader.tsx'),
      'utf8'
    )
    expect(headerSrc).toContain('最晚于 7 天内清理完毕')
    expect(headerSrc).not.toMatch(/在?\s*7\s*天内进入/)

    const plansFaqSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudPlansFaqModal.tsx'),
      'utf8'
    )
    expect(plansSrc).toContain('plans_faq_trigger')
    expect(plansSrc).toContain('<OfficialCloudPlansFaqModal')
    expect(plansSrc).not.toContain('<HelpTooltip')
    expect(plansSrc).not.toContain('廉价')
    expect(plansFaqSrc).toContain('plans_faq_modal_title')
    expect(plansFaqSrc).toContain('最晚于 7 天内清理完毕')
    expect(plansFaqSrc).not.toContain('廉价')
    expect(plansFaqSrc).not.toMatch(/在?\s*7\s*天内进入/)
  })

  it('skips silent auto-sync when overview probe fails offline while keeping manual fallback and non-blocking desktop logout', async () => {
    const mockT = ((_k: string, fallback?: string) => fallback ?? _k) as never
    ;(globalThis as Record<string, unknown>).window = {
      api: {
        baishouCloud: {
          getSessionState: vi.fn().mockResolvedValue({
            loggedIn: true,
            unlocked: true,
            subscriptionStatus: 'active'
          }),
          getAccountOverview: vi.fn().mockRejectedValue(new Error('Network request failed'))
        }
      }
    }

    const silentGate = await verifyOfficialCloudSubscriptionForSync(true, mockT)
    expect(silentGate.allowed).toBe(false)

    const manualGate = await verifyOfficialCloudSubscriptionForSync(false, mockT)
    expect(manualGate.allowed).toBe(true)

    const ipcSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../../../main/ipc/baishou-cloud.ipc.ts'),
      'utf8'
    )
    expect(ipcSrc).toContain('createDetachedLogoutClient()')
    expect(ipcSrc).toContain('void detachedClient.logout().catch(() => {})')
  })
})
