import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: {
    hairlineWidth: 0.5,
    create: <T extends Record<string, unknown>>(styles: T) => styles
  }
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => {}),
    removeItem: vi.fn(async () => {})
  }
}))

vi.mock('@baishou/ui/native', () => ({
  launchAvatarImageLibraryAsync: vi.fn(),
  requestAvatarLibraryPermission: vi.fn()
}))

vi.mock('../../../cache/mobile-cache-coordinator', () => ({
  emitSyncMutation: vi.fn()
}))

import type { IFileSystem } from '@baishou/core-mobile'
import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  type VaultDiaryHistoryEntry,
  type VaultDiaryHistoryGroup
} from '@baishou/shared'
import { friendlyMobileSyncError } from '../../../utils/friendly-sync-error'
import { previewMobileHistoryVersionItem } from '../../DiaryScreen/diary-history-timeline.util'
import { resolveMobileMemberBannerDesc } from '../official-cloud-mobile.utils'
import { officialCloudAccountCardStyles } from '../official-cloud-account-card.styles'
import { officialCloudPlansStyles } from '../official-cloud-plans.styles'
import {
  buildDownloadQuotaHelpBreakdown,
  resolveCyclePriceUnitLabel
} from '../official-cloud-quota-help.util'
import { officialCloudVersionsStyles } from '../official-cloud-versions.styles'
import {
  paginateVaultHistoryGroups,
  resolveMobileVersionDetailFooterState,
  resolveMobileVersionDetailStateBadge,
  resolveMobileVersionsBodySections
} from '../official-cloud-versions-view.util'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')
const readScreenFile = (name: string) => readFileSync(join(screenDir, name), 'utf8')

function createMemoryFs() {
  const files = new Map<string, string>()
  const dirs = new Set<string>(['/sandbox'])
  const fsImpl: IFileSystem = {
    async exists(p: string) {
      return files.has(p) || dirs.has(p)
    },
    async mkdir(p: string) {
      dirs.add(p)
    },
    async readFile(p: string) {
      const v = files.get(p)
      if (v === undefined) throw new Error(`ENOENT: ${p}`)
      return v
    },
    async writeFile(p: string, data: string) {
      files.set(p, data)
    },
    async readdir(dir: string) {
      const prefix = `${dir.replace(/\/+$/, '')}/`
      const out: string[] = []
      for (const k of files.keys()) {
        if (k.startsWith(prefix)) {
          const rest = k.slice(prefix.length)
          if (!rest.includes('/')) out.push(rest)
        }
      }
      return out
    },
    async unlink(p: string) {
      files.delete(p)
    }
  } as unknown as IFileSystem
  return { fsImpl, files }
}

const mockT = ((_key: string, fallback?: string, opts?: Record<string, unknown>) => {
  const base = fallback ?? _key
  if (!opts) return base
  return base.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(opts[k] ?? ''))
}) as never

const mockColors = {
  bgApp: 'rgb(250, 250, 250)',
  bgSurface: 'rgb(255, 255, 255)',
  borderMuted: 'rgba(15, 23, 42, 0.12)',
  primary: 'rgb(91, 168, 245)',
  primaryLight: 'rgba(91, 168, 245, 0.12)',
  error: 'rgb(220, 38, 38)',
  errorContainer: 'rgba(220, 38, 38, 0.12)',
  onErrorContainer: 'rgb(185, 28, 28)',
  textPrimary: 'rgb(24, 24, 27)',
  textSecondary: 'rgb(113, 113, 122)'
} as never

function makeHistoryEntry(overrides: Partial<VaultDiaryHistoryEntry>): VaultDiaryHistoryEntry {
  return {
    id: 'Personal::2026-04-21',
    vaultName: 'Personal',
    vaultDirName: 'Personal',
    vaultKey: 'vault-demo',
    relPath: 'Personal/Journals/2026/04/2026-04-21.md',
    dateKey: '2026-04-21',
    displayName: '2026-04-21',
    isDeleted: false,
    hasCloud: true,
    hasLocal: false,
    lastModified: '2026-04-21T10:00:00.000Z',
    ...overrides
  }
}

describe('Official Cloud mobile Time Machine polish & AccountCard quota layout', () => {
  it('never writes 1970-01-01.json local cache when previewing undated cloud diary entries', async () => {
    const { fsImpl, files } = createMemoryFs()
    const baseDir = '/sandbox/.baishou_global'
    const syncRoot = '/sandbox/BaiShou_Root'
    const undatedRelPath = 'Personal/Journals/special-note.md'

    const undatedPreviewSpy = vi.fn(async () => ({
      editorContent: '这是一篇无标准日期命名的特殊日记内容',
      charCount: 18,
      rawMarkdown: '---\ntitle: note\n---\n\n这是一篇无标准日期命名的特殊日记内容',
      createdAt: '2026-04-20T08:00:00.000Z'
    }))

    const undatedResult = await previewMobileHistoryVersionItem({
      version: {
        id: `cloud:${encodeURIComponent(undatedRelPath)}::ver_undated_1`,
        source: 'cloud',
        sources: ['cloud'],
        cloudVersionId: `cloud:${encodeURIComponent(undatedRelPath)}::ver_undated_1`,
        createdAt: '2026-04-20T08:00:00.000Z',
        sizeBytes: 96
      },
      dateKey: '',
      fileSystem: fsImpl,
      baseDir,
      vaultKey: 'vault-demo',
      syncRoot,
      previewCloudFn: undatedPreviewSpy
    })

    expect(undatedResult?.editorContent).toBe('这是一篇无标准日期命名的特殊日记内容')
    // Parser fallback receives '1970-01-01' solely in-memory, never persisted to disk
    expect(undatedPreviewSpy).toHaveBeenCalledWith({
      relPath: undatedRelPath,
      versionId: 'ver_undated_1',
      dateKey: '1970-01-01'
    })
    expect(Array.from(files.keys())).toEqual([])
    expect(Array.from(files.keys()).some((k) => k.includes('1970-01-01'))).toBe(false)

    // Standard YYYY-MM-DD entry still caches normally into its date file
    const datedRelPath = 'Personal/Journals/2026/04/2026-04-21.md'
    const datedPreviewSpy = vi.fn(async () => ({
      editorContent: '标准日期日记正文',
      charCount: 8,
      rawMarkdown: '---\ndate: 2026-04-21\n---\n\n标准日期日记正文',
      createdAt: '2026-04-21T09:00:00.000Z'
    }))
    await previewMobileHistoryVersionItem({
      version: {
        id: `cloud:${encodeURIComponent(datedRelPath)}::ver_dated_1`,
        source: 'cloud',
        sources: ['cloud'],
        cloudVersionId: `cloud:${encodeURIComponent(datedRelPath)}::ver_dated_1`,
        createdAt: '2026-04-21T09:00:00.000Z',
        sizeBytes: 88
      },
      dateKey: '2026-04-21',
      fileSystem: fsImpl,
      baseDir,
      vaultKey: 'vault-demo',
      syncRoot,
      previewCloudFn: datedPreviewSpy
    })
    expect(datedPreviewSpy).toHaveBeenCalledWith({
      relPath: datedRelPath,
      versionId: 'ver_dated_1',
      dateKey: '2026-04-21'
    })
    expect(Array.from(files.keys())).toEqual([
      '/sandbox/.baishou_global/diary_history/vault-demo/2026-04-21.json'
    ])

    const hookSrc = readScreenFile('useOfficialCloudVersionDetail.ts')
    expect(hookSrc).not.toContain('1970-01-01')
  })

  it('shows neutral "已删除 · 无留存快照" badge when a deleted entry finishes loading with 0 versions', () => {
    const activeBadge = resolveMobileVersionDetailStateBadge({
      isDeletedEntry: false,
      loading: false,
      versionCount: 0,
      colors: mockColors,
      t: mockT
    })
    expect(activeBadge.label).toBe('正常存在')
    expect(activeBadge.backgroundColor).toBe('rgba(91, 168, 245, 0.12)')

    const loadingDeletedBadge = resolveMobileVersionDetailStateBadge({
      isDeletedEntry: true,
      loading: true,
      versionCount: 0,
      colors: mockColors,
      t: mockT
    })
    expect(loadingDeletedBadge.label).toBe('已删除 · 可找回')
    expect(loadingDeletedBadge.backgroundColor).toBe('rgba(220, 38, 38, 0.12)')

    const recoverableDeletedBadge = resolveMobileVersionDetailStateBadge({
      isDeletedEntry: true,
      loading: false,
      versionCount: 2,
      colors: mockColors,
      t: mockT
    })
    expect(recoverableDeletedBadge.label).toBe('已删除 · 可找回')
    expect(recoverableDeletedBadge.backgroundColor).toBe('rgba(220, 38, 38, 0.12)')

    const emptyDeletedBadge = resolveMobileVersionDetailStateBadge({
      isDeletedEntry: true,
      loading: false,
      versionCount: 0,
      colors: mockColors,
      t: mockT
    })
    expect(emptyDeletedBadge.label).toBe('已删除 · 无留存快照')
    expect(emptyDeletedBadge.backgroundColor).toBe('rgb(250, 250, 250)')
    expect(emptyDeletedBadge.textColor).toBe('rgb(113, 113, 122)')
    expect(emptyDeletedBadge.borderColor).toBe('rgba(15, 23, 42, 0.12)')
  })

  it('renders calendar-only "all" view, cross-month "deleted" list, searchable paginated vault picker, and persistent detail footer controls', () => {
    const activeApril = makeHistoryEntry({ id: 'e1', dateKey: '2026-04-21', isDeleted: false })
    const deletedMarch = makeHistoryEntry({
      id: 'e2',
      dateKey: '2026-03-10',
      relPath: 'Personal/Journals/2026/03/2026-03-10.md',
      isDeleted: true
    })
    const deletedJan = makeHistoryEntry({
      id: 'e3',
      dateKey: '2026-01-05',
      relPath: 'Personal/Journals/2026/01/2026-01-05.md',
      isDeleted: true
    })

    // 1. "all" mode ALWAYS shows calendar ONLY (no undated fallback list)
    expect(
      resolveMobileVersionsBodySections({
        filterMode: 'all',
        entries: [activeApril, deletedMarch, deletedJan]
      })
    ).toEqual({
      showCalendar: true,
      showEntryList: false,
      listedEntries: []
    })

    // 2. "deleted" mode hides calendar and shows cross-month deleted list directly
    expect(
      resolveMobileVersionsBodySections({
        filterMode: 'deleted',
        entries: [activeApril, deletedMarch, deletedJan]
      })
    ).toEqual({
      showCalendar: false,
      showEntryList: true,
      listedEntries: [deletedMarch, deletedJan]
    })

    // 3. Vault picker search & pagination slicing (PAGE_SIZE = 6)
    const mockGroups: VaultDiaryHistoryGroup[] = Array.from({ length: 8 }, (_, idx) => ({
      vaultName: idx === 7 ? 'TravelNotes' : `Vault-${idx + 1}`,
      vaultDirName: `Vault-${idx + 1}`,
      vaultKey: `vk-${idx + 1}`,
      totalCount: idx + 2,
      deletedCount: idx % 2,
      entries: []
    }))
    const page1 = paginateVaultHistoryGroups({ groups: mockGroups, query: '', page: 1 })
    expect(page1.total).toBe(8)
    expect(page1.totalPages).toBe(2)
    expect(page1.currentPage).toBe(1)
    expect(page1.pageItems).toHaveLength(6)

    const page2Clamped = paginateVaultHistoryGroups({ groups: mockGroups, query: '', page: 99 })
    expect(page2Clamped.currentPage).toBe(2)
    expect(page2Clamped.pageItems.map((g) => g.vaultName)).toEqual(['Vault-7', 'TravelNotes'])

    const searched = paginateVaultHistoryGroups({ groups: mockGroups, query: 'travel', page: 2 })
    expect(searched.total).toBe(1)
    expect(searched.totalPages).toBe(1)
    expect(searched.currentPage).toBe(1)
    expect(searched.pageItems[0]?.vaultName).toBe('TravelNotes')

    const emptySearch = paginateVaultHistoryGroups({
      groups: mockGroups,
      query: 'no-match',
      page: 1
    })
    expect(emptySearch.total).toBe(0)
    expect(emptySearch.totalPages).toBe(1)
    expect(emptySearch.pageItems).toEqual([])

    // 4. Persistent detail footer buttons (disabled states + protected hints)
    const latestOnlyProtected = resolveMobileVersionDetailFooterState({
      isDeletedEntry: false,
      isSelectedProtected: true,
      hasPurgeableHistory: false,
      hasSelectedVersion: true,
      canRestoreSelected: false,
      busyAction: null,
      loadingPreview: false,
      t: mockT
    })
    expect(latestOnlyProtected.protectedHint).toContain('当前仅存正在使用的最新日记正文')
    expect(latestOnlyProtected.isPurgeDisabled).toBe(true)
    expect(latestOnlyProtected.isDeleteDisabled).toBe(true)
    expect(latestOnlyProtected.isRestoreDisabled).toBe(true)

    const latestSelectedWithHistory = resolveMobileVersionDetailFooterState({
      isDeletedEntry: false,
      isSelectedProtected: true,
      hasPurgeableHistory: true,
      hasSelectedVersion: true,
      canRestoreSelected: false,
      busyAction: null,
      loadingPreview: false,
      t: mockT
    })
    expect(latestSelectedWithHistory.protectedHint).toContain(
      '点选上方旧时间点快照可单独删除或恢复'
    )
    expect(latestSelectedWithHistory.isPurgeDisabled).toBe(false)
    expect(latestSelectedWithHistory.isDeleteDisabled).toBe(true)
    expect(latestSelectedWithHistory.isRestoreDisabled).toBe(true)

    const olderArchiveSelected = resolveMobileVersionDetailFooterState({
      isDeletedEntry: false,
      isSelectedProtected: false,
      hasPurgeableHistory: true,
      hasSelectedVersion: true,
      canRestoreSelected: true,
      busyAction: null,
      loadingPreview: false,
      t: mockT
    })
    expect(olderArchiveSelected).toEqual({
      protectedHint: null,
      isPurgeDisabled: false,
      isDeleteDisabled: false,
      isRestoreDisabled: false
    })

    const versionsSrc = readScreenFile('OfficialCloudVersionsScreen.tsx')
    const pickerModalSrc = readScreenFile('OfficialCloudVaultPickerModal.tsx')
    const detailScreenSrc = readScreenFile('OfficialCloudVersionDetailScreen.tsx')
    expect(versionsSrc).toContain('<HelpTooltip')
    expect(versionsSrc).toContain('<OfficialCloudVaultPickerModal')
    expect(versionsSrc).not.toContain('versions_undated_list_title')
    expect(pickerModalSrc).toContain('<Modal')
    expect(pickerModalSrc).toContain('<Input')
    expect(pickerModalSrc).toContain('<Pagination')
    expect(detailScreenSrc).toContain('isDisabled={footerState.isPurgeDisabled}')
    expect(detailScreenSrc).toContain('isDisabled={footerState.isDeleteDisabled}')
    expect(detailScreenSrc).toContain('isDisabled={footerState.isRestoreDisabled}')
    expect(officialCloudVersionsStyles.vaultPickerTrigger).toMatchObject({
      minHeight: 40,
      borderRadius: 10
    })
  })

  it('replaces inline addon suffix with "?" HelpTooltip breakdown, centers member "管理方案" button vertically, and upgrades plans to full-screen single-layer cards', () => {
    expect(officialCloudAccountCardStyles.memberBadgeCard).toMatchObject({
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between'
    })
    expect(officialCloudAccountCardStyles.memberActionCol).toMatchObject({
      flexShrink: 0,
      justifyContent: 'center',
      alignItems: 'center'
    })
    expect(officialCloudAccountCardStyles.quotaHeaderRow).toMatchObject({
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8
    })
    expect(officialCloudAccountCardStyles.quotaLabelWrap).toMatchObject({
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center'
    })
    expect(officialCloudAccountCardStyles.quotaVal).toMatchObject({
      flexShrink: 0,
      textAlign: 'right'
    })

    const baseSub = {
      planId: 'amber_monthly',
      status: 'active' as const,
      storageQuotaBytes: 6 * 1024 * 1024 * 1024,
      storageUsedBytes: 512 * 1024 * 1024,
      historyQuotaBytes: 6 * 1024 * 1024 * 1024,
      historyUsedBytes: 64 * 1024 * 1024,
      historyRetentionDays: 30,
      monthlyDownloadQuotaBytes: 15 * 1024 * 1024 * 1024,
      monthlyDownloadUsedBytes: 1024 * 1024 * 1024,
      downloadQuotaResetAt: '2026-12-01T00:00:00.000Z',
      maxDevices: 6,
      maxSingleFileSizeBytes: 200 * 1024 * 1024,
      headRevision: 12,
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      readonlyPeriodEnd: null,
      frozenPeriodEnd: null
    }

    // Case 1: No addon
    const noAddon = buildDownloadQuotaHelpBreakdown({
      sub: baseSub,
      plans: BAISHOU_CLOUD_FALLBACK_PLANS,
      activeTier: 'amber',
      t: mockT
    })
    expect(noAddon.title).toBe('下载流量构成说明')
    expect(noAddon.baseLine).toContain('当月套餐流量：已用 1 GB / 15 GB')
    expect(noAddon.resetLine).toMatch(/^月度重置时间：\d{4}-\d{2}-\d{2}$/)
    expect(noAddon.hasActiveAddon).toBe(false)
    expect(noAddon.addonLine).toContain('当前未叠加加油包')
    expect(noAddon.ruleHint).toContain('优先扣减当月套餐流量')

    // Case 2: Independent 10GB addon
    const withIndependent = buildDownloadQuotaHelpBreakdown({
      sub: {
        ...baseSub,
        addonDownloadQuotaBytes: 10 * 1024 * 1024 * 1024,
        addonDownloadUsedBytes: 2 * 1024 * 1024 * 1024,
        addonDownloadRemainingBytes: 8 * 1024 * 1024 * 1024,
        addonDownloadExpiresAt: '2026-12-20T00:00:00.000Z'
      },
      plans: BAISHOU_CLOUD_FALLBACK_PLANS,
      activeTier: 'amber',
      t: mockT
    })
    expect(withIndependent.hasActiveAddon).toBe(true)
    expect(withIndependent.addonLine).toContain('独立流量加油包：已用 2 GB / 10 GB（剩余 8 GB')

    // Case 3: Legacy merged addon bytes (15 GB base + 10 GB legacy = 25 GB)
    const withLegacy = buildDownloadQuotaHelpBreakdown({
      sub: {
        ...baseSub,
        downloadQuotaResetAt: null,
        monthlyDownloadQuotaBytes: 25 * 1024 * 1024 * 1024,
        monthlyDownloadUsedBytes: 18 * 1024 * 1024 * 1024
      },
      plans: BAISHOU_CLOUD_FALLBACK_PLANS,
      activeTier: 'amber',
      t: mockT
    })
    expect(withLegacy.resetLine).toBeNull()
    expect(withLegacy.baseLine).toContain('当月套餐流量：已用 15 GB / 15 GB')
    expect(withLegacy.hasActiveAddon).toBe(true)
    expect(withLegacy.addonLine).toBe('叠加流量加油包：含额外 10 GB 加油包额度')

    expect(resolveCyclePriceUnitLabel('monthly', mockT)).toBe('/月')
    expect(resolveCyclePriceUnitLabel('quarterly', mockT)).toBe('/季')
    expect(resolveCyclePriceUnitLabel('yearly', mockT)).toBe('/年')

    const accountSrc = readScreenFile('OfficialCloudMobileAccountCard.tsx')
    expect(accountSrc).toContain('styles.memberMainCol')
    expect(accountSrc).toContain('styles.memberActionCol')
    expect(accountSrc).toContain('<HelpTooltip')
    expect(accountSrc).not.toContain('quota_addon_suffix')

    const syncScreenSrc = readScreenFile('OfficialCloudSyncScreen.tsx')
    expect(syncScreenSrc).toContain('useFocusEffect')
    expect(syncScreenSrc).toContain("router.push('/settings/official-cloud-plans')")

    const plansScreenSrc = readScreenFile('OfficialCloudPlansScreen.tsx')
    const plansCardSrc = readScreenFile('OfficialCloudMobilePlansCard.tsx')
    const plansFaqSrc = readScreenFile('OfficialCloudMobilePlansFaqModal.tsx')
    const legacyGraceBugPhrase = ['7 天内', '进入自动清理队列'].join('')
    expect(plansScreenSrc).toContain("'official_cloud.plans_page_title'")
    expect(plansScreenSrc).toContain("'official_cloud.plans_faq_trigger'")
    expect(plansScreenSrc).toContain("'official_cloud.redeem_card_title'")
    expect(plansScreenSrc).toContain('size="md"')
    expect(plansScreenSrc).not.toContain(legacyGraceBugPhrase)
    expect(plansFaqSrc).toContain('最晚于 7 天内清理完毕')
    expect(plansFaqSrc).not.toContain(legacyGraceBugPhrase)
    expect(plansCardSrc).toContain("'official_cloud.plan_metric_storage_label'")
    expect(plansCardSrc).toContain("'official_cloud.plan_metric_download_label'")
    expect(plansCardSrc).toContain("'official_cloud.plan_metric_devices_label'")
    expect(officialCloudPlansStyles.metricsStrip).not.toHaveProperty('backgroundColor')
    expect(officialCloudPlansStyles.metricCol).not.toHaveProperty('borderWidth')
    expect(officialCloudPlansStyles.metricCol).not.toHaveProperty('backgroundColor')

    const graceBannerText = resolveMobileMemberBannerDesc({
      sub: {
        ...baseSub,
        status: 'expired_readonly',
        readonlyPeriodEnd: '2026-12-31T00:00:00.000Z'
      },
      subStatus: 'expired_readonly',
      refreshing: false,
      overviewError: null,
      formatShortDate: () => '2026-12-31',
      t: mockT
    })
    expect(graceBannerText).toContain(
      '逾期后将停止云端访问并进入自动清理队列，最晚于 7 天内清理完毕。'
    )
    expect(graceBannerText).not.toContain(legacyGraceBugPhrase)

    const readonlySyncErr = friendlyMobileSyncError('SUBSCRIPTION_EXPIRED_READONLY', mockT)
    expect(readonlySyncErr).toContain(
      '逾期后将停止云端访问并进入自动清理队列，最晚于 7 天内清理完毕'
    )
    expect(readonlySyncErr).not.toContain(legacyGraceBugPhrase)

    const settingsLayoutSrc = readFileSync(
      join(screenDir, '../../../app/settings/_layout.tsx'),
      'utf8'
    )
    expect(settingsLayoutSrc).toContain('<Stack.Screen name="official-cloud-plans" />')
  })
})
