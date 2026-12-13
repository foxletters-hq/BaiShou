import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { IncrementalSyncPlanPreview } from '../../types/incremental-sync-plan.types'
import { getUserGenderI18nKey } from '../../utils/graph-awaken.util'
import { validateWorkspaceName } from '../../utils/workspace-name.validation'
import {
  categorizeOverwriteConflictPaths,
  categorizePlanOverwriteConflicts,
  collectOverwriteConflictPaths,
  collectPlanOverwriteConflictPaths,
  formatSilentSyncConflictToast,
  formatSyncCompletionDialogContent,
  INTERRUPTED_SYNC_SESSION_WARNING_KEY,
  isAutoLosslessMergeConflictPath,
  isPlanSafeForSilentAutoSync,
  isSeamlessAutoSyncAllowedForTarget,
  resolveSyncPlanPolicyHint,
  SILENT_AUTO_SYNC_MAX_DELETE_ITEMS
} from '../official-cloud-sync-guard.util'

function buildBasePreview(
  overrides: Partial<IncrementalSyncPlanPreview> = {}
): IncrementalSyncPlanPreview {
  return {
    activeVaultName: 'Default',
    registeredVaults: ['Default'],
    vaultSummaries: [],
    items: [
      {
        filePath: 'Default/1.日记/2026-11-15.md',
        action: 'upload',
        vaultScope: 'Default',
        sizeBytes: 128
      },
      {
        filePath: 'Default/1.日记/2026-11-14.md',
        action: 'download',
        vaultScope: 'Default',
        sizeBytes: 256
      }
    ],
    warnings: [],
    changeCount: 2,
    skippedCount: 0,
    totalUploadBytes: 128,
    totalDownloadBytes: 256,
    boundaryIssues: {
      unknownVaultPaths: [],
      diskVaultsNotInRegistry: [],
      registryVaultsMissingOnDisk: []
    },
    requiresHighDivergenceConfirm: false,
    deletePropagationBlocked: false,
    requiresDeletePropagationChoice: false,
    ...overrides
  }
}

describe('official-cloud-sync-guard & shared parity utilities', () => {
  it('strictly restricts seamless auto-sync allowlist to baishou-cloud and rejects self-hosted/unknown targets', () => {
    const safePreview = buildBasePreview()
    expect(isSeamlessAutoSyncAllowedForTarget('baishou-cloud')).toBe(true)
    expect(isPlanSafeForSilentAutoSync(safePreview, 'baishou-cloud')).toBe(true)

    const disallowedTargets = [
      's3',
      'webdav',
      '',
      'BAISHOU-CLOUD',
      ' baishou-cloud ',
      'official-cloud',
      null,
      undefined
    ] as const
    for (const target of disallowedTargets) {
      expect(isSeamlessAutoSyncAllowedForTarget(target)).toBe(false)
      expect(isPlanSafeForSilentAutoSync(safePreview, target)).toBe(false)
    }

    fc.assert(
      fc.property(
        fc.string().filter((candidate) => candidate !== 'baishou-cloud'),
        (arbitraryTarget) => {
          expect(isSeamlessAutoSyncAllowedForTarget(arbitraryTarget)).toBe(false)
          expect(isPlanSafeForSilentAutoSync(safePreview, arbitraryTarget)).toBe(false)
        }
      ),
      { numRuns: 100 }
    )
  })

  it('accepts safe non-first-sync plans including daily conflicts when deletes < 5', () => {
    const safeWithFourDeletes = buildBasePreview({
      items: Array.from({ length: SILENT_AUTO_SYNC_MAX_DELETE_ITEMS - 1 }, (_, i) => ({
        filePath: `Default/Journals/2026/11/2026-11-0${i + 1}.md`,
        action: i % 2 === 0 ? 'delete-local' : 'delete-remote',
        vaultScope: 'Default',
        sizeBytes: 64
      }))
    })
    expect(isPlanSafeForSilentAutoSync(safeWithFourDeletes, 'baishou-cloud')).toBe(true)

    const dailyConflictPlan = buildBasePreview({
      isFirstSync: false,
      items: [
        {
          filePath: 'Default/Journals/2026/11/2026-11-15.md',
          action: 'conflict-resolved',
          vaultScope: 'Default',
          sizeBytes: 100,
          direction: 'download'
        }
      ]
    })
    expect(isPlanSafeForSilentAutoSync(dailyConflictPlan, 'baishou-cloud')).toBe(true)
  })

  it('requires confirm dialog on first sync and on high-risk plans (delete block, divergence, boundary issues, warnings, or >= 5 deletes)', () => {
    expect(
      isPlanSafeForSilentAutoSync(buildBasePreview({ isFirstSync: true }), 'baishou-cloud')
    ).toBe(false)
    expect(
      isPlanSafeForSilentAutoSync(
        buildBasePreview({ requiresDeletePropagationChoice: true }),
        'baishou-cloud'
      )
    ).toBe(false)
    expect(
      isPlanSafeForSilentAutoSync(
        buildBasePreview({ deletePropagationBlocked: true }),
        'baishou-cloud'
      )
    ).toBe(false)
    expect(
      isPlanSafeForSilentAutoSync(
        buildBasePreview({ requiresHighDivergenceConfirm: true }),
        'baishou-cloud'
      )
    ).toBe(false)
    expect(
      isPlanSafeForSilentAutoSync(
        buildBasePreview({
          boundaryIssues: {
            unknownVaultPaths: ['GhostVault/file.md'],
            diskVaultsNotInRegistry: [],
            registryVaultsMissingOnDisk: []
          }
        }),
        'baishou-cloud'
      )
    ).toBe(false)
    expect(
      isPlanSafeForSilentAutoSync(
        buildBasePreview({ warnings: ['resume warning'] }),
        'baishou-cloud'
      )
    ).toBe(false)

    const fiveDeletes = buildBasePreview({
      items: Array.from({ length: SILENT_AUTO_SYNC_MAX_DELETE_ITEMS }, (_, i) => ({
        filePath: `Default/Journals/2026/11/del-${i}.md`,
        action: 'delete-remote',
        vaultScope: 'Default',
        sizeBytes: 32
      }))
    })
    expect(isPlanSafeForSilentAutoSync(fiveDeletes, 'baishou-cloud')).toBe(false)
  })

  it('allows silent pure-pull initialization on first sync for Official Cloud while keeping fail-closed guard on uploads, deletes, warnings, and non-bootstrap conflicts', () => {
    const mk = (
      filePath: string,
      action: IncrementalSyncPlanPreview['items'][number]['action'],
      direction?: 'upload' | 'download',
      vaultScope = 'Default'
    ) => ({ filePath, action, vaultScope, sizeBytes: 128, ...(direction ? { direction } : {}) })

    const pureDownloadFirstSync = buildBasePreview({
      isFirstSync: true,
      items: [
        mk('vault_registry.json', 'conflict-resolved', 'download', '__root__'),
        mk('Default/.baishou/vault.json', 'conflict-resolved', 'download'),
        mk('Default/Assistants/latte.json', 'conflict-resolved', 'download'),
        mk('.baishou/settings/ai_providers.json', 'conflict-resolved', 'download', 'global'),
        mk('.baishou/settings/app_preferences.json', 'conflict-resolved', 'download', 'global'),
        mk('Default/Journals/2026/11/2026-11-15.md', 'download')
      ],
      changeCount: 6,
      totalUploadBytes: 0,
      totalDownloadBytes: 768
    })

    expect(isPlanSafeForSilentAutoSync(pureDownloadFirstSync, 'baishou-cloud')).toBe(true)
    for (const nonOfficial of ['s3', 'webdav', '', null, undefined] as const) {
      expect(isPlanSafeForSilentAutoSync(pureDownloadFirstSync, nonOfficial)).toBe(false)
    }

    const blockedItems = [
      mk('.baishou/settings/app_preferences.json', 'upload', undefined, 'global'),
      mk('Default/Assistants/latte.json', 'conflict-resolved', 'upload'),
      mk('Default/Assistants/custom-bot.json', 'conflict-resolved', 'download'),
      mk('Default/Journals/2026/11/old.md', 'delete-local'),
      mk('Default/Journals/2026/11/old.md', 'delete-remote'),
      mk('vault_registry.json', 'conflict-resolved', 'upload', '__root__'),
      mk('.baishou/settings/ai_providers.json', 'conflict-resolved', undefined, 'global'),
      mk('Default/Journals/2026/11/2026-11-15.md', 'conflict-resolved', 'download'),
      mk('Default/Graph/nodes/2026-11.jsonl', 'conflict-resolved', 'download'),
      mk('Default/Memory/2026-11.jsonl', 'conflict-resolved', 'download'),
      mk('.agents/skills/my-skill/SKILL.md', 'conflict-resolved', 'download', '__root__'),
      mk('.baishou/settings/sub/nested.json', 'conflict-resolved', 'download', 'global'),
      mk('.baishou/settings/ai_providers.json.tmp', 'conflict-resolved', 'download', 'global'),
      mk('Default/.baishou/settings/legacy.json', 'conflict-resolved', 'download')
    ]
    for (const item of blockedItems) {
      expect(
        isPlanSafeForSilentAutoSync(
          { ...pureDownloadFirstSync, items: [...pureDownloadFirstSync.items, item] },
          'baishou-cloud'
        ),
        `first sync must block ${item.action}:${item.direction ?? 'none'}:${item.filePath}`
      ).toBe(false)
    }

    const blockedOverrides: Array<Partial<IncrementalSyncPlanPreview>> = [
      { warnings: [INTERRUPTED_SYNC_SESSION_WARNING_KEY] },
      { requiresHighDivergenceConfirm: true },
      { deletePropagationBlocked: true },
      { requiresDeletePropagationChoice: true },
      { renamedFileCount: 1 },
      { items: [] },
      {
        boundaryIssues: {
          unknownVaultPaths: ['RemoteVault'],
          diskVaultsNotInRegistry: [],
          registryVaultsMissingOnDisk: []
        }
      }
    ]
    for (const ov of blockedOverrides) {
      expect(
        isPlanSafeForSilentAutoSync({ ...pureDownloadFirstSync, ...ov }, 'baishou-cloud')
      ).toBe(false)
    }
  })

  it('allows seamless resume on Official Cloud when plan_warning_interrupted_session is the ONLY warning, while blocking s3/webdav and dangerous warnings', () => {
    const resumeOnlyPlan = buildBasePreview({
      isFirstSync: false,
      warnings: [INTERRUPTED_SYNC_SESSION_WARNING_KEY],
      interruptedSyncResume: { completed: 358, total: 364 }
    })

    // 官方云白名单允许静默自愈续传与手动免弹窗直通
    expect(isPlanSafeForSilentAutoSync(resumeOnlyPlan, 'baishou-cloud')).toBe(true)

    // 自建同步（s3 / webdav / 空目标 / 非法目标）严格拦截，100% 保留确认弹窗与中断提示
    for (const selfHosted of ['s3', 'webdav', '', null, undefined] as const) {
      expect(isPlanSafeForSilentAutoSync(resumeOnlyPlan, selfHosted)).toBe(false)
    }

    // 首次同步即便有中断标记，仍须弹首次确认窗
    expect(
      isPlanSafeForSilentAutoSync(
        buildBasePreview({
          isFirstSync: true,
          warnings: [INTERRUPTED_SYNC_SESSION_WARNING_KEY]
        }),
        'baishou-cloud'
      )
    ).toBe(false)

    // 若同时存在旧端写入或未知风险警告、或注册表/磁盘边界异常，一律 fail-closed 拦截
    expect(
      isPlanSafeForSilentAutoSync(
        buildBasePreview({
          warnings: [
            INTERRUPTED_SYNC_SESSION_WARNING_KEY,
            'data_sync.plan_warning_legacy_remote_writer'
          ]
        }),
        'baishou-cloud'
      )
    ).toBe(false)

    expect(
      isPlanSafeForSilentAutoSync(
        buildBasePreview({
          warnings: [INTERRUPTED_SYNC_SESSION_WARNING_KEY],
          boundaryIssues: {
            unknownVaultPaths: [],
            diskVaultsNotInRegistry: ['UnregisteredVault'],
            registryVaultsMissingOnDisk: []
          }
        }),
        'baishou-cloud'
      )
    ).toBe(false)

    expect(
      isPlanSafeForSilentAutoSync(
        buildBasePreview({
          warnings: [INTERRUPTED_SYNC_SESSION_WARNING_KEY],
          boundaryIssues: {
            unknownVaultPaths: [],
            diskVaultsNotInRegistry: [],
            registryVaultsMissingOnDisk: ['MissingVault']
          }
        }),
        'baishou-cloud'
      )
    ).toBe(false)
  })

  it('distinguishes diary (.md) vs non-diary (Graph/*.jsonl) overwrite conflicts without misleading Diary Version History copy', () => {
    const graphConflictPaths = [
      'vault_registry.json',
      'DemoVault/Graph/nodes/2025-02.jsonl',
      'DemoVault/Graph/nodes/2025-08.jsonl',
      'DemoVault/Graph/extract-state/2026-11.jsonl'
    ]
    const graphOnlyCat = categorizeOverwriteConflictPaths(graphConflictPaths)
    expect(graphOnlyCat).toEqual({
      all: [
        'DemoVault/Graph/nodes/2025-02.jsonl',
        'DemoVault/Graph/nodes/2025-08.jsonl',
        'DemoVault/Graph/extract-state/2026-11.jsonl'
      ],
      diaryPaths: [],
      nonDiaryPaths: [
        'DemoVault/Graph/nodes/2025-02.jsonl',
        'DemoVault/Graph/nodes/2025-08.jsonl',
        'DemoVault/Graph/extract-state/2026-11.jsonl'
      ]
    })

    const mockT = (_key: string, opts?: Record<string, unknown>) =>
      typeof opts?.defaultValue === 'string' ? opts.defaultValue : _key

    // 1. 仅含 Graph/*.jsonl 非日记冲突时：确认弹窗、完成弹窗与静默 Toast 均不得误导“可在对应日记的「历史版本」中恢复”
    const graphOnlyPlan = buildBasePreview({
      isFirstSync: false,
      items: [
        {
          filePath: 'vault_registry.json',
          action: 'download',
          vaultScope: '__root__',
          sizeBytes: 120
        },
        {
          filePath: 'DemoVault/Graph/nodes/2025-02.jsonl',
          action: 'conflict-resolved',
          vaultScope: 'DemoVault',
          sizeBytes: 2048,
          direction: 'download'
        },
        {
          filePath: 'DemoVault/Graph/nodes/2025-08.jsonl',
          action: 'conflict-resolved',
          vaultScope: 'DemoVault',
          sizeBytes: 1024,
          direction: 'download'
        }
      ]
    })
    expect(categorizePlanOverwriteConflicts(graphOnlyPlan)).toEqual({
      all: ['DemoVault/Graph/nodes/2025-02.jsonl', 'DemoVault/Graph/nodes/2025-08.jsonl'],
      diaryPaths: [],
      nonDiaryPaths: ['DemoVault/Graph/nodes/2025-02.jsonl', 'DemoVault/Graph/nodes/2025-08.jsonl']
    })

    const graphPolicyHint = resolveSyncPlanPolicyHint(graphOnlyPlan, mockT)
    expect(graphPolicyHint).toContain('非日记派生数据不生成日记「历史版本」')
    expect(graphPolicyHint).not.toContain('在对应日记的「历史版本」中恢复')

    const graphFirstSyncHint = resolveSyncPlanPolicyHint(
      { ...graphOnlyPlan, isFirstSync: true },
      mockT
    )
    expect(graphFirstSyncHint).toContain('非日记冲突文件')
    expect(graphFirstSyncHint).not.toContain('在对应日记的「历史版本」中恢复')

    const graphCompletion = formatSyncCompletionDialogContent({
      isFirstSync: false,
      isOfficialCloud: true,
      uploaded: 0,
      downloaded: 3,
      deletedLocal: 0,
      deletedRemote: 0,
      conflictedPaths: graphConflictPaths,
      t: mockT
    })
    expect(graphCompletion.message).toContain('非日记冲突文件')
    expect(graphCompletion.message).not.toContain('对应日记的「历史版本」')

    const graphSilentToast = formatSilentSyncConflictToast({
      conflictedPaths: graphConflictPaths,
      t: mockT
    })
    expect(graphSilentToast?.message).toContain('非日记冲突文件')
    expect(graphSilentToast?.message).not.toContain('本地历史版本')

    // 2. 包含真实日记 (.md) 冲突时：保留日记「历史版本」恢复提示
    const diaryPlan = buildBasePreview({
      isFirstSync: false,
      items: [
        {
          filePath: 'DemoVault/Journals/2026/11/2026-11-13.md',
          action: 'conflict-resolved',
          vaultScope: 'DemoVault',
          sizeBytes: 512,
          direction: 'download'
        }
      ]
    })
    expect(resolveSyncPlanPolicyHint(diaryPlan, mockT)).toContain('在对应日记的「历史版本」中恢复')

    // 3. 日记 + 图谱混合冲突时：明确区分日记进历史版本、非日记留本地备份
    const mixedPlan = buildBasePreview({
      isFirstSync: false,
      items: [
        ...diaryPlan.items,
        {
          filePath: 'DemoVault/Graph/nodes/2026-11.jsonl',
          action: 'conflict-resolved',
          vaultScope: 'DemoVault',
          sizeBytes: 1024,
          direction: 'download'
        }
      ]
    })
    const mixedHint = resolveSyncPlanPolicyHint(mixedPlan, mockT)
    expect(mixedHint).toContain('其中日记文件会自动保留本地历史版本')
    expect(mixedHint).toContain('非日记文件会在本地留存安全备份副本')
  })

  it('distinguishes lossless auto-merged files from real overwrite conflicts and builds completion/toast messages', () => {
    expect(isAutoLosslessMergeConflictPath('vault_registry.json')).toBe(true)
    expect(isAutoLosslessMergeConflictPath('.baishou/settings/vault_overrides.json')).toBe(true)
    expect(isAutoLosslessMergeConflictPath('DemoVault/Memory/2026-11.jsonl')).toBe(true)
    expect(isAutoLosslessMergeConflictPath('DemoVault/Notebooks/notebooks.jsonl')).toBe(true)
    expect(isAutoLosslessMergeConflictPath('DemoVault/Notebooks/nb-1/sources.jsonl')).toBe(true)
    expect(isAutoLosslessMergeConflictPath('DemoVault/Journals/2026/11/2026-11-13.md')).toBe(false)

    expect(
      collectOverwriteConflictPaths([
        'vault_registry.json',
        'DemoVault/Journals/2026/11/2026-11-13.md',
        'DemoVault/Memory/2026-11.jsonl',
        'DemoVault/Journals/2026/11/2026-11-13.md'
      ])
    ).toEqual(['DemoVault/Journals/2026/11/2026-11-13.md'])

    const planWithMixedConflicts = buildBasePreview({
      items: [
        {
          filePath: 'vault_registry.json',
          action: 'conflict-resolved',
          vaultScope: '__root__',
          sizeBytes: 120,
          direction: 'upload'
        },
        {
          filePath: 'DemoVault/Journals/2026/11/2026-11-13.md',
          action: 'conflict-resolved',
          vaultScope: 'DemoVault',
          sizeBytes: 512,
          direction: 'download'
        }
      ]
    })
    expect(collectPlanOverwriteConflictPaths(planWithMixedConflicts)).toEqual([
      'DemoVault/Journals/2026/11/2026-11-13.md'
    ])

    const mockT = (_key: string, opts?: Record<string, unknown>) =>
      typeof opts?.defaultValue === 'string' ? opts.defaultValue : _key

    const firstDialog = formatSyncCompletionDialogContent({
      isFirstSync: true,
      isOfficialCloud: true,
      uploaded: 2,
      downloaded: 1,
      deletedLocal: 0,
      deletedRemote: 0,
      conflictedPaths: ['vault_registry.json', 'DemoVault/Journals/2026/11/2026-11-13.md'],
      t: mockT
    })
    expect(firstDialog.title).toBe('首次同步完成')
    expect(firstDialog.overwrittenConflicts).toEqual(['DemoVault/Journals/2026/11/2026-11-13.md'])
    expect(firstDialog.message).toContain('2026-11-13.md')
    expect(firstDialog.message).toContain('保留本地历史版本')
    expect(firstDialog.message).toContain('自动无感同步')

    expect(
      formatSilentSyncConflictToast({
        conflictedPaths: ['vault_registry.json', 'DemoVault/Memory/2026-11.jsonl'],
        t: mockT
      })
    ).toBeNull()

    const silentToast = formatSilentSyncConflictToast({
      conflictedPaths: ['vault_registry.json', 'DemoVault/Journals/2026/11/2026-11-13.md'],
      t: mockT
    })
    expect(silentToast?.overwrittenConflicts).toEqual(['DemoVault/Journals/2026/11/2026-11-13.md'])
    expect(silentToast?.message).toContain('2026-11-13.md')
    expect(silentToast?.message).toContain('保留本地历史版本')
  })

  it('validates workspace names identically across desktop and mobile', () => {
    expect(validateWorkspaceName('  春日小窝  ', ['默认小窝'])).toEqual({
      ok: true,
      name: '春日小窝'
    })
    expect(validateWorkspaceName('   ')).toEqual({ ok: false, name: '', reason: 'empty' })
    expect(validateWorkspaceName('default', ['Default'])).toEqual({
      ok: false,
      name: 'default',
      reason: 'duplicate'
    })
    expect(validateWorkspaceName('a/b')).toEqual({
      ok: false,
      name: 'a/b',
      reason: 'invalidCharacters'
    })
    expect(validateWorkspaceName('CON')).toEqual({
      ok: false,
      name: 'CON',
      reason: 'reservedName'
    })
    expect(validateWorkspaceName('bad.')).toEqual({
      ok: false,
      name: 'bad.',
      reason: 'invalidEnding'
    })
  })

  it('maps user gender values to static i18n keys', () => {
    expect(getUserGenderI18nKey('male')).toBe('graph.awaken_gender_male')
    expect(getUserGenderI18nKey('female')).toBe('graph.awaken_gender_female')
    expect(getUserGenderI18nKey('other')).toBe('graph.awaken_gender_other')
    expect(getUserGenderI18nKey('unspecified')).toBe('graph.awaken_gender_unspecified')
  })
})
