import * as fs from 'node:fs'
import * as path from 'node:path'
import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'
import { BAISHOU_CLOUD_FALLBACK_PLANS, type IncrementalSyncPlanPreview } from '@baishou/shared'

vi.mock('@baishou/ui', () => ({
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn(), showInfo: vi.fn() }),
  useDialog: () => ({ showConfirm: vi.fn() })
}))
vi.mock('@baishou/store', () => ({
  useSyncStore: vi.fn()
}))

import {
  isPlanSafeForSilentAutoSync,
  isSeamlessAutoSyncAllowedForTarget
} from '../../../hooks/useOrchestratedSync'
import {
  canSurfaceDesktopAutoSyncPrompt,
  clearDesktopAutoSyncPromptSuppression,
  DESKTOP_AUTO_SYNC_PROMPT_COOLDOWN_MS,
  suppressDesktopAutoSyncPrompt
} from '../../../hooks/official-cloud-sync-guard.helper'
import {
  formatCloudBytes,
  formatCloudDeviceIpLabel,
  resolvePlanCardActionKind,
  resolveTierFromPlanId,
  resolveTierHumanCapacityHint
} from './official-cloud-format.util'

function createMockPlanPreview(
  overrides: Partial<IncrementalSyncPlanPreview> = {}
): IncrementalSyncPlanPreview {
  return {
    activeVaultName: 'default',
    registeredVaults: ['default'],
    vaultSummaries: [],
    items: [
      {
        filePath: 'default/生活记录/2.日记/2026/11-11.md',
        action: 'upload',
        vaultScope: 'default',
        sizeBytes: 2048
      }
    ],
    warnings: [],
    changeCount: 1,
    skippedCount: 10,
    totalUploadBytes: 2048,
    totalDownloadBytes: 0,
    boundaryIssues: {
      unknownVaultPaths: [],
      diskVaultsNotInRegistry: [],
      registryVaultsMissingOnDisk: []
    },
    requiresHighDivergenceConfirm: false,
    deletePropagationBlocked: false,
    ...overrides
  }
}

describe('Official Cloud Sync Round 4 UX, Visual Iron Law & Seamless Auto-Sync', () => {
  it('purges muddy gray inner blocks (--bg-surface-normal / --bg-code-block) across all official-cloud CSS modules', () => {
    const cssFiles = [
      'OfficialCloudSync.module.css',
      'OfficialCloudLayers.module.css',
      'OfficialCloudLogin.module.css',
      'OfficialCloudModals.module.css',
      'OfficialCloudScopePanel.module.css',
      'OfficialCloudVersionsModal.module.css',
      'OfficialCloudVersionDetail.module.css'
    ]
    for (const file of cssFiles) {
      const css = fs.readFileSync(path.join(__dirname, file), 'utf8')
      expect(css, `${file} must not use muddy --bg-surface-normal`).not.toContain(
        '--bg-surface-normal'
      )
      expect(css, `${file} must not use gray --bg-code-block`).not.toContain('--bg-code-block')
    }

    const loginCss = fs.readFileSync(path.join(__dirname, 'OfficialCloudLogin.module.css'), 'utf8')
    expect(loginCss).toContain('.loginUnifiedCard')
    expect(loginCss).toContain('align-items: start;')
  })

  it('enforces Top -> Middle -> Bottom page hierarchy, DEV-only endpoint, cloud avatar decoupling, and natural E2EE copy', () => {
    const pageSrc = fs.readFileSync(path.join(__dirname, 'OfficialCloudSyncPage.tsx'), 'utf8')
    const headerIdx = pageSrc.indexOf('<OfficialCloudAccountHeader')
    const controlIdx = pageSrc.indexOf('<OfficialCloudSyncControlSection')
    const plansIdx = pageSrc.indexOf('<OfficialCloudPlansSection')
    expect(headerIdx).toBeGreaterThan(0)
    expect(controlIdx).toBeGreaterThan(headerIdx)
    expect(plansIdx).toBeGreaterThan(controlIdx)

    const loginSrc = fs.readFileSync(path.join(__dirname, 'OfficialCloudLoginView.tsx'), 'utf8')
    expect(loginSrc).toContain('import.meta.env.DEV')
    expect(loginSrc).toContain('<Eye')

    const headerSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudAccountHeader.tsx'),
      'utf8'
    )
    expect(headerSrc).not.toContain('account_device_id')
    expect(headerSrc).not.toContain('useUserProfileStore')
    expect(headerSrc).toContain('updateProfile')
    expect(headerSrc).toContain('memberPlaque')

    const keyModalSrc = fs.readFileSync(path.join(__dirname, 'OfficialCloudKeyModal.tsx'), 'utf8')
    expect(keyModalSrc).toContain('showMasterPwd')
    expect(keyModalSrc).toContain('showConfirmPwd')
    expect(keyModalSrc).toContain('<EyeOff')

    const quotaSrc = fs.readFileSync(path.join(__dirname, 'OfficialCloudQuotaCard.tsx'), 'utf8')
    expect(quotaSrc).toContain('historyUsedBytes')
    expect(quotaSrc).toContain('historyQuotaBytes')
    expect(quotaSrc).toContain('历史版本空间')

    for (const plan of BAISHOU_CLOUD_FALLBACK_PLANS) {
      expect(plan.description).not.toContain('独立历史')
      expect(plan.description).not.toContain('历史版本空间')
    }

    const syncFormSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/sync/SyncConfigForm.tsx'),
      'utf8'
    )
    expect(syncFormSrc).not.toContain('compressImagesOnInsert')
  })

  it('resolves plan renewal/upgrade/switch actions, caches checkout QR orders per channel (#26), and wires celebration modal (#21)', () => {
    expect(resolveTierFromPlanId('sakura_monthly')).toBe('sakura')
    expect(resolveTierFromPlanId('breeze_yearly')).toBe('breeze')
    expect(resolvePlanCardActionKind('breeze', null, false)).toBe('subscribe')
    expect(resolvePlanCardActionKind('sakura', 'sakura', true)).toBe('renew')
    expect(resolvePlanCardActionKind('breeze', 'sakura', true)).toBe('upgrade')
    expect(resolvePlanCardActionKind('sakura', 'amber', true)).toBe('switch')

    expect(formatCloudBytes(104_857_600)).toBe('100 MB')
    expect(formatCloudBytes(12.5 * 1024 * 1024)).toBe('12.5 MB')
    expect(formatCloudBytes(2 * 1024 ** 3)).toBe('2 GB')

    const mockPlainT = ((_key: string, fallback: string) => fallback) as unknown as TFunction
    expect(resolveTierHumanCapacityHint('sakura', mockPlainT)).toContain('200 张高清压缩图片')
    expect(resolveTierHumanCapacityHint('breeze', mockPlainT)).toContain('2,000+ 张高清压缩图片')
    expect(resolveTierHumanCapacityHint('amber', mockPlainT)).toContain('6,000+ 张高清压缩图片')
    expect(resolveTierHumanCapacityHint('serene', mockPlainT)).toContain('20,000+ 张高清压缩图片')

    const checkoutSrc = fs.readFileSync(
      path.join(__dirname, 'OfficialCloudCheckoutModal.tsx'),
      'utf8'
    )
    expect(checkoutSrc).toContain('unifiedOrderCacheRef')
    expect(checkoutSrc).toContain('channelPayUrls')
    expect(checkoutSrc).toContain('outTradeNo: currentEntry.outTradeNo')

    const plansSrc = fs.readFileSync(path.join(__dirname, 'OfficialCloudPlansSection.tsx'), 'utf8')
    expect(plansSrc).toContain('<OfficialCloudCelebrationModal')
    expect(plansSrc).toContain('btn_renew_plan')
    expect(plansSrc).toContain('btn_upgrade_plan')
  })

  it('formats loopback vs public device IPs cleanly (#22) and strengthens confirm dialog dividers (#23)', () => {
    const mockT = ((_key: string, fallback: string, opts?: { ip?: string }) =>
      fallback.replace('{{ip}}', opts?.ip ?? '')) as unknown as TFunction

    expect(formatCloudDeviceIpLabel('127.0.0.1', mockT)).toBe('本机联调环境 (127.0.0.1)')
    expect(formatCloudDeviceIpLabel('::1', mockT)).toBe('本机联调环境 (::1)')
    expect(formatCloudDeviceIpLabel('::ffff:127.0.0.1', mockT)).toBe('本机联调环境 (127.0.0.1)')
    expect(formatCloudDeviceIpLabel('203.0.113.42', mockT)).toBe('IP: 203.0.113.42')
    expect(formatCloudDeviceIpLabel('', mockT)).toBeNull()

    const confirmCss = fs.readFileSync(
      path.resolve(
        __dirname,
        '../../../components/IncrementalSyncConfirmDialog/IncrementalSyncConfirmDialog.module.css'
      ),
      'utf8'
    )
    expect(confirmCss).toContain('.filePath + .filePath')
    expect(confirmCss).toContain('border-bottom: 1px solid var(--border-card);')
  })

  it('guards silent Official Cloud auto-sync on first sync / mass-deletes, allows daily conflict auto-sync with cooldown, and renders TitleBar dynamic pill (#24)', () => {
    expect(isSeamlessAutoSyncAllowedForTarget('baishou-cloud')).toBe(true)
    expect(isSeamlessAutoSyncAllowedForTarget('s3')).toBe(false)
    expect(isSeamlessAutoSyncAllowedForTarget('webdav')).toBe(false)
    expect(isSeamlessAutoSyncAllowedForTarget(undefined)).toBe(false)

    expect(isPlanSafeForSilentAutoSync(createMockPlanPreview(), 'baishou-cloud')).toBe(true)
    expect(isPlanSafeForSilentAutoSync(createMockPlanPreview(), 's3')).toBe(false)
    expect(isPlanSafeForSilentAutoSync(createMockPlanPreview(), 'webdav')).toBe(false)
    expect(isPlanSafeForSilentAutoSync(createMockPlanPreview(), undefined)).toBe(false)

    expect(
      isPlanSafeForSilentAutoSync(createMockPlanPreview({ isFirstSync: true }), 'baishou-cloud')
    ).toBe(false)

    // 首次之后的日常同步遇冲突按最新修改自动覆盖并保存本地历史版本，不再中断弹窗
    expect(
      isPlanSafeForSilentAutoSync(
        createMockPlanPreview({
          isFirstSync: false,
          items: [
            {
              filePath: 'default/Journals/2026/11/2026-11-11.md',
              action: 'conflict-resolved',
              vaultScope: 'default',
              sizeBytes: 1024
            }
          ]
        }),
        'baishou-cloud'
      )
    ).toBe(true)

    expect(
      isPlanSafeForSilentAutoSync(
        createMockPlanPreview({
          items: Array.from({ length: 5 }, (_, i) => ({
            filePath: `default/diary-${i}.md`,
            action: 'delete-remote' as const,
            vaultScope: 'default',
            sizeBytes: 512
          }))
        }),
        'baishou-cloud'
      )
    ).toBe(false)

    expect(
      isPlanSafeForSilentAutoSync(
        createMockPlanPreview({ requiresHighDivergenceConfirm: true }),
        'baishou-cloud'
      )
    ).toBe(false)

    const t0 = 1_700_000_000_000
    clearDesktopAutoSyncPromptSuppression()
    expect(canSurfaceDesktopAutoSyncPrompt(t0)).toBe(true)
    suppressDesktopAutoSyncPrompt(DESKTOP_AUTO_SYNC_PROMPT_COOLDOWN_MS, t0)
    expect(canSurfaceDesktopAutoSyncPrompt(t0 + 60_000)).toBe(false)
    expect(canSurfaceDesktopAutoSyncPrompt(t0 + DESKTOP_AUTO_SYNC_PROMPT_COOLDOWN_MS)).toBe(true)
    clearDesktopAutoSyncPromptSuppression()

    const titleBarSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../components/TitleBar/index.tsx'),
      'utf8'
    )
    expect(titleBarSrc).toContain('<OfficialCloudTitleBarPill')
  })
})
