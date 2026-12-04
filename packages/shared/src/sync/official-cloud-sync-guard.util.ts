import type { IncrementalSyncPlanPreview } from '../types/incremental-sync-plan.types'
import type { S3SyncConfig } from '../types/version-control.types'
import {
  INCREMENTAL_SYNC_BAISHOU_SETTINGS_PREFIX,
  isDefaultAssistantBootstrapRelPath,
  isStructuredJsonMergeSyncPath,
  VAULT_IDENTITY_META_SYNC_FILENAME
} from '../utils/incremental-sync-scan.util'
import { isDiaryHistoryEligiblePath } from './incremental-sync-path-classify.util'
import { canExecuteIncrementalSyncPlan } from './sync-confirm-countdown.util'

export const SILENT_AUTO_SYNC_MAX_DELETE_ITEMS = 5

/**
 * 增量同步断点续传提示的固定 i18n 警告键。
 * 对于官方云（`baishou-cloud`），基于已落盘 manifest/snapshot 的续传本身是幂等安全的自愈流程，
 * 不应阻塞官方云后台无感同步或强制弹出 3 秒确认窗；自建同步（`s3`/`webdav`）仍保留确认弹窗与该提示。
 */
export const INTERRUPTED_SYNC_SESSION_WARNING_KEY = 'data_sync.plan_warning_interrupted_session'

/**
 * 可参与「无感自动同步 / 静默直通」白名单判断的同步目标类型。
 * 宽松接纳任意字符串或空值以便 fail-closed 拦截非法与自建目标。
 */
export type SeamlessAutoSyncTarget = S3SyncConfig['target'] | (string & {}) | null | undefined

/**
 * 权威商业边界白名单：仅官方云同步（`baishou-cloud`）允许启用后台无感自动同步、
 * 实时 SSE 推拉及安全计划静默直通。任何用户自配目标（`s3` / `webdav` 等）一律返回 `false`。
 */
export function isSeamlessAutoSyncAllowedForTarget(
  target: SeamlessAutoSyncTarget
): target is 'baishou-cloud' {
  return target === 'baishou-cloud'
}

const MEMORY_JSONL_RE = /(?:^|\/)Memory\/[^/]+\.jsonl$/i
const NOTEBOOK_STRUCTURE_JSONL_RE =
  /(?:^|\/)Notebooks\/(?:notebooks\.jsonl|[^/]+\/sources\.jsonl)$/i

/**
 * 判断冲突路径是否属于底层已支持「无损结构化/按行自动合并」的文件：
 * - `vault_registry.json` 与 `.baishou/settings/vault_overrides.json`（三向结构化 JSON 合并）
 * - `Memory/*.jsonl` 与 `Notebooks/(notebooks|...\/sources).jsonl`（按行 LWW 合并）
 * 这些文件不会因为冲突发生整文件覆盖，不计入「按最新修改覆盖的冲突文件」提示。
 */
export function isAutoLosslessMergeConflictPath(filePath: string): boolean {
  const norm = filePath.replace(/\\/g, '/').trim()
  if (!norm) return false
  if (isStructuredJsonMergeSyncPath(norm) !== null) return true
  if (norm.endsWith('shards.manifest.json')) return false
  return MEMORY_JSONL_RE.test(norm) || NOTEBOOK_STRUCTURE_JSONL_RE.test(norm)
}

export interface CategorizedOverwriteConflicts {
  /** 全部整文件覆盖冲突路径（不含无损自动合并路径，去重且保序） */
  all: string[]
  /** 可在对应日记「历史版本」中查看与恢复的日记 (.md) 覆盖冲突路径 */
  diaryPaths: string[]
  /** 非日记覆盖冲突路径（如 Graph/*.jsonl、Sessions/*.json、附件等，仅保留底层安全备份副本，不生成日记历史版本） */
  nonDiaryPaths: string[]
}

/** 过滤出实际按最新修改整文件覆盖的冲突路径（去重、保留原顺序） */
export function collectOverwriteConflictPaths(paths: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of paths) {
    const p = raw.replace(/\\/g, '/').trim()
    if (!p || seen.has(p) || isAutoLosslessMergeConflictPath(p)) continue
    seen.add(p)
    out.push(p)
  }
  return out
}

/** 将覆盖型冲突路径精准拆分为「日记 (.md)」与「非日记文件」两类 */
export function categorizeOverwriteConflictPaths(
  paths: readonly string[]
): CategorizedOverwriteConflicts {
  const all = collectOverwriteConflictPaths(paths)
  const diaryPaths: string[] = []
  const nonDiaryPaths: string[] = []
  for (const p of all) {
    if (isDiaryHistoryEligiblePath(p)) {
      diaryPaths.push(p)
    } else {
      nonDiaryPaths.push(p)
    }
  }
  return { all, diaryPaths, nonDiaryPaths }
}

/** 提取计划预览中属于整文件覆盖冲突的条目路径 */
export function collectPlanOverwriteConflictPaths(preview: IncrementalSyncPlanPreview): string[] {
  const conflictPaths = preview.items
    .filter((item) => item.action === 'conflict-resolved')
    .map((item) => item.filePath)
  return collectOverwriteConflictPaths(conflictPaths)
}

/** 提取计划预览中的覆盖冲突并区分为日记 (.md) 与非日记文件 */
export function categorizePlanOverwriteConflicts(
  preview: IncrementalSyncPlanPreview
): CategorizedOverwriteConflicts {
  const conflictPaths = preview.items
    .filter((item) => item.action === 'conflict-resolved')
    .map((item) => item.filePath)
  return categorizeOverwriteConflictPaths(conflictPaths)
}

/**
 * 判断冲突路径是否属于全新空目录/新切换兄弟目录初始化时自动生成的受保护系统引导文件：
 * - `vault_registry.json`
 * - `<Vault>/.baishou/vault.json`
 * - `<Vault>/Assistants/latte.json`（内置默认伙伴引导文件）
 * - `.baishou/settings/*.json`（不含临时文件或子目录）
 */
function isFirstSyncSystemBootstrapPath(filePath: string): boolean {
  const norm = filePath.replace(/\\/g, '/').replace(/^\/+/, '').trim()
  if (!norm) return false
  if (norm === 'vault_registry.json') return true
  if (isDefaultAssistantBootstrapRelPath(norm)) return true
  const segments = norm.split('/')
  if (
    segments.length === 3 &&
    segments[0]!.length > 0 &&
    segments[1] === '.baishou' &&
    segments[2] === VAULT_IDENTITY_META_SYNC_FILENAME
  ) {
    return true
  }
  if (
    norm.startsWith(INCREMENTAL_SYNC_BAISHOU_SETTINGS_PREFIX) &&
    norm.endsWith('.json') &&
    !norm.endsWith('.tmp')
  ) {
    const subPath = norm.slice(INCREMENTAL_SYNC_BAISHOU_SETTINGS_PREFIX.length)
    return subPath.length > '.json'.length && !subPath.includes('/')
  }
  return false
}

/**
 * 判断首次同步计划是否严格满足「纯云端拉取初始化」条件：
 * - 无任何 warnings（含中断续传警告）、无重命名迁移项、且计划非空；
 * - 全部条目均为 `download`，或受保护系统引导路径（`vault_registry.json` / `<Vault>/.baishou/vault.json` /
 *   `.baishou/settings/*.json`）的 `conflict-resolved` 且 `direction === 'download'`；
 * - 只要存在任意 `upload`、`delete-local`、`delete-remote`、非系统引导路径冲突或非 `download` 方向冲突，
 *   一律返回 `false`，保持首次同步确认弹窗保护。
 */
function isFirstSyncPurePullInitPlan(preview: IncrementalSyncPlanPreview): boolean {
  if ((preview.warnings ?? []).length > 0) return false
  if ((preview.renamedFileCount ?? 0) > 0) return false
  if (preview.items.length === 0) return false
  for (const item of preview.items) {
    if (item.action === 'download') continue
    if (
      item.action === 'conflict-resolved' &&
      item.direction === 'download' &&
      isFirstSyncSystemBootstrapPath(item.filePath)
    ) {
      continue
    }
    return false
  }
  return true
}

/**
 * 判断增量同步计划是否满足官方云无感直通条件（手动与后台自动同步共用）：
 * - 同步目标必须通过权威白名单 `isSeamlessAutoSyncAllowedForTarget(target)`（仅 `baishou-cloud`）
 * - 计划本身允许执行
 * - 无需删除传播决策、未被大规模删除阻断、无需高差异二次确认、无边界异常
 * - 首次同步（`isFirstSync === true`）：仅当严格满足「纯云端拉取初始化」（无任何上传、删除、警告、
 *   重命名或非受保护系统引导路径冲突）时允许静默直通；只要涉及本地上传、删除、警告或任意用户文件冲突，
 *   必须先弹出首次确认弹窗并告知冲突与历史版本保护
 * - 非首次同步：无除 `plan_warning_interrupted_session` 以外的风险警告，且累计本地/远端删除文件数严格小于阈值（5 个）；
 *   日常同步遇到冲突项或上次半途中断续传时自动直通自愈，不再反复弹窗打断
 */
export function isPlanSafeForSilentAutoSync(
  preview: IncrementalSyncPlanPreview,
  target: SeamlessAutoSyncTarget
): boolean {
  if (!isSeamlessAutoSyncAllowedForTarget(target)) return false
  if (!canExecuteIncrementalSyncPlan(preview)) return false
  if (preview.requiresDeletePropagationChoice || preview.deletePropagationBlocked) return false
  if (preview.requiresHighDivergenceConfirm) return false
  if (
    (preview.boundaryIssues?.unknownVaultPaths?.length ?? 0) > 0 ||
    (preview.boundaryIssues?.diskVaultsNotInRegistry?.length ?? 0) > 0 ||
    (preview.boundaryIssues?.registryVaultsMissingOnDisk?.length ?? 0) > 0
  ) {
    return false
  }
  if (preview.isFirstSync) {
    return isFirstSyncPurePullInitPlan(preview)
  }
  if (
    (preview.warnings ?? []).some(
      (warningKey) => warningKey !== INTERRUPTED_SYNC_SESSION_WARNING_KEY
    )
  ) {
    return false
  }
  let deleteCount = 0
  for (const item of preview.items) {
    if (item.action === 'delete-local' || item.action === 'delete-remote') {
      deleteCount += 1
      if (deleteCount >= SILENT_AUTO_SYNC_MAX_DELETE_ITEMS) return false
    }
  }
  return true
}

export type SyncSummaryTranslateFn = (key: string, options?: Record<string, unknown>) => string

/**
 * 生成同步确认弹窗顶部的策略说明提示文案（桌面与移动端共用）：
 * 仅在确实包含日记 (.md) 覆盖冲突时承诺可在对应日记「历史版本」中恢复；
 * 若仅为图谱/会话等非日记文件冲突，给出准确不误导的说明。
 */
export function resolveSyncPlanPolicyHint(
  preview: IncrementalSyncPlanPreview,
  t: SyncSummaryTranslateFn
): string | null {
  const { all, diaryPaths, nonDiaryPaths } = categorizePlanOverwriteConflicts(preview)
  const hasDiary = diaryPaths.length > 0
  const hasNonDiary = nonDiaryPaths.length > 0

  if (preview.isFirstSync && all.length > 0) {
    if (hasDiary && !hasNonDiary) {
      return t('data_sync.plan_first_sync_conflict_hint', {
        count: all.length,
        defaultValue:
          '首次云同步确认：以下冲突文件将按照最新修改时间覆盖，覆盖前会自动保留本地历史版本（可在对应日记的「历史版本」中恢复）。确认完成后，后续改动将为你自动无感同步。'
      })
    }
    if (hasDiary && hasNonDiary) {
      return t('data_sync.plan_first_sync_conflict_mixed_hint', {
        count: all.length,
        defaultValue:
          '首次云同步确认：以下冲突文件将按照最新修改时间覆盖；其中日记文件会自动保留本地历史版本（可在对应日记的「历史版本」中恢复），非日记文件会自动留存本地安全备份副本。确认完成后，后续改动将为你自动无感同步。'
      })
    }
    return t('data_sync.plan_first_sync_conflict_non_diary_hint', {
      count: all.length,
      defaultValue:
        '首次云同步确认：以下非日记冲突文件（如图谱或配置数据）将按照最新修改时间同步为最新状态，覆盖前会在本地自动留存安全备份副本。确认完成后，后续改动将为你自动无感同步。'
    })
  }

  if (preview.isFirstSync) {
    return t('data_sync.plan_first_sync_auto_hint', {
      defaultValue:
        '首次云同步确认：确认后将完成初始化双向同步，之后你的变更将自动无感同步，无需每次手动确认。'
    })
  }

  if (all.length > 0) {
    if (hasDiary && !hasNonDiary) {
      return t('data_sync.plan_conflict_backup_hint', {
        count: all.length,
        defaultValue:
          '冲突文件将按照最新修改时间覆盖，覆盖前会自动保留本地历史版本，可随时在对应日记的「历史版本」中恢复。'
      })
    }
    if (hasDiary && hasNonDiary) {
      return t('data_sync.plan_conflict_mixed_backup_hint', {
        count: all.length,
        defaultValue:
          '冲突文件将按照最新修改时间覆盖；其中日记文件会自动保留本地历史版本（可在对应日记的「历史版本」中恢复），非日记文件会在本地留存安全备份副本。'
      })
    }
    return t('data_sync.plan_conflict_non_diary_hint', {
      count: all.length,
      defaultValue:
        '冲突的图谱或系统数据文件将按照最新修改时间更新（非日记派生数据不生成日记「历史版本」，覆盖前会在本地留存安全备份副本）。'
    })
  }

  return null
}

export interface SyncCompletionDialogInput {
  isFirstSync: boolean
  isOfficialCloud: boolean
  uploaded: number
  downloaded: number
  deletedLocal: number
  deletedRemote: number
  conflictedPaths: readonly string[]
  t: SyncSummaryTranslateFn
}

export interface SyncCompletionDialogContent {
  title: string
  message: string
  overwrittenConflicts: string[]
}

function formatConflictSampleList(paths: readonly string[], maxSamples = 3): string {
  const names = paths.slice(0, maxSamples).map((p) => {
    const norm = p.replace(/\\/g, '/')
    const idx = norm.lastIndexOf('/')
    return idx >= 0 ? norm.slice(idx + 1) : norm
  })
  return names.join('、')
}

/**
 * 构造首次同步或确认弹窗执行后的「同步完成」结果说明弹窗文案（桌面/移动共用）。
 */
export function formatSyncCompletionDialogContent(
  input: SyncCompletionDialogInput
): SyncCompletionDialogContent {
  const {
    isFirstSync,
    isOfficialCloud,
    uploaded,
    downloaded,
    deletedLocal,
    deletedRemote,
    conflictedPaths,
    t
  } = input
  const categorized = categorizeOverwriteConflictPaths(conflictedPaths)
  const overwrittenConflicts = categorized.all
  const deleted = Math.max(0, deletedLocal) + Math.max(0, deletedRemote)

  const title = isFirstSync
    ? t('data_sync.sync_complete_first_title', { defaultValue: '首次同步完成' })
    : t('data_sync.sync_complete_title', { defaultValue: '同步完成' })

  const statParts: string[] = []
  if (uploaded > 0) {
    statParts.push(
      t('data_sync.plan_stat_upload', {
        count: uploaded,
        defaultValue: `上传 ${uploaded}`
      })
    )
  }
  if (downloaded > 0) {
    statParts.push(
      t('data_sync.plan_stat_download', {
        count: downloaded,
        defaultValue: `下载 ${downloaded}`
      })
    )
  }
  if (deleted > 0) {
    statParts.push(
      t('data_sync.sync_complete_stat_deleted', {
        count: deleted,
        defaultValue: `删除 ${deleted}`
      })
    )
  }

  const lines: string[] = []
  if (statParts.length > 0) {
    lines.push(
      t('data_sync.sync_complete_summary_with_stats', {
        stats: statParts.join(' · '),
        defaultValue: `本次同步已完成（${statParts.join(' · ')}）。`
      })
    )
  } else {
    lines.push(
      t('data_sync.sync_complete_summary_plain', {
        defaultValue: '本次同步已完成，本地与云端数据已保持一致。'
      })
    )
  }

  if (overwrittenConflicts.length > 0) {
    const samples = formatConflictSampleList(overwrittenConflicts, 3)
    const hasDiary = categorized.diaryPaths.length > 0
    const hasNonDiary = categorized.nonDiaryPaths.length > 0
    const hasMore = overwrittenConflicts.length > 3
    let conflictLine: string
    if (hasDiary && !hasNonDiary) {
      conflictLine = hasMore
        ? t('data_sync.sync_complete_conflicts_with_more', {
            count: overwrittenConflicts.length,
            files: samples,
            defaultValue: `其中 ${overwrittenConflicts.length} 个冲突文件（${samples} 等）已按照最新修改时间覆盖，同时已为你保留本地历史版本，可随时在对应日记的「历史版本」中查看与恢复。`
          })
        : t('data_sync.sync_complete_conflicts_detail', {
            count: overwrittenConflicts.length,
            files: samples,
            defaultValue: `其中 ${overwrittenConflicts.length} 个冲突文件（${samples}）已按照最新修改时间覆盖，同时已为你保留本地历史版本，可随时在对应日记的「历史版本」中查看与恢复。`
          })
    } else if (hasDiary && hasNonDiary) {
      conflictLine = hasMore
        ? t('data_sync.sync_complete_conflicts_mixed_with_more', {
            count: overwrittenConflicts.length,
            files: samples,
            defaultValue: `其中 ${overwrittenConflicts.length} 个冲突文件（${samples} 等）已按照最新修改时间覆盖；涉及的日记已保留本地历史版本（可在对应日记的「历史版本」中查看与恢复），其余非日记文件已留存本地备份副本。`
          })
        : t('data_sync.sync_complete_conflicts_mixed_detail', {
            count: overwrittenConflicts.length,
            files: samples,
            defaultValue: `其中 ${overwrittenConflicts.length} 个冲突文件（${samples}）已按照最新修改时间覆盖；涉及的日记已保留本地历史版本（可在对应日记的「历史版本」中查看与恢复），其余非日记文件已留存本地备份副本。`
          })
    } else {
      conflictLine = hasMore
        ? t('data_sync.sync_complete_conflicts_non_diary_with_more', {
            count: overwrittenConflicts.length,
            files: samples,
            defaultValue: `其中 ${overwrittenConflicts.length} 个非日记冲突文件（${samples} 等）已按照最新修改时间更新，并在本地留存安全备份副本。`
          })
        : t('data_sync.sync_complete_conflicts_non_diary_detail', {
            count: overwrittenConflicts.length,
            files: samples,
            defaultValue: `其中 ${overwrittenConflicts.length} 个非日记冲突文件（${samples}）已按照最新修改时间更新，并在本地留存安全备份副本。`
          })
    }
    lines.push(conflictLine)
  }

  if (isFirstSync && isOfficialCloud) {
    lines.push(
      t('data_sync.sync_complete_auto_sync_enabled_hint', {
        defaultValue:
          '之后的改动将为你自动无感同步；如遇日记冲突也会按最新修改自动覆盖并保留本地历史版本。'
      })
    )
  }

  return {
    title,
    message: lines.join('\n\n'),
    overwrittenConflicts
  }
}

/**
 * 构造日常无感自动同步发生真实覆盖冲突时的轻量非打断提示（Toast）。
 * 若无覆盖型冲突（或仅为注册表/JSONL 无损自动合并），返回 `null`。
 */
export function formatSilentSyncConflictToast(params: {
  conflictedPaths: readonly string[]
  t: SyncSummaryTranslateFn
}): { message: string; overwrittenConflicts: string[] } | null {
  const categorized = categorizeOverwriteConflictPaths(params.conflictedPaths)
  const overwrittenConflicts = categorized.all
  if (overwrittenConflicts.length === 0) return null
  const samples = formatConflictSampleList(overwrittenConflicts, 2)
  const hasDiary = categorized.diaryPaths.length > 0
  const hasNonDiary = categorized.nonDiaryPaths.length > 0
  const hasMore = overwrittenConflicts.length > 2

  let message: string
  if (hasDiary && !hasNonDiary) {
    message = hasMore
      ? params.t('data_sync.auto_sync_conflict_toast_more', {
          count: overwrittenConflicts.length,
          files: samples,
          defaultValue: `已自动同步：${overwrittenConflicts.length} 个冲突文件（${samples} 等）已按最新修改覆盖，已保留本地历史版本`
        })
      : params.t('data_sync.auto_sync_conflict_toast', {
          count: overwrittenConflicts.length,
          files: samples,
          defaultValue: `已自动同步：${overwrittenConflicts.length} 个冲突文件（${samples}）已按最新修改覆盖，已保留本地历史版本`
        })
  } else if (hasDiary && hasNonDiary) {
    message = hasMore
      ? params.t('data_sync.auto_sync_conflict_mixed_toast_more', {
          count: overwrittenConflicts.length,
          files: samples,
          defaultValue: `已自动同步：${overwrittenConflicts.length} 个冲突文件（${samples} 等）已按最新修改覆盖，涉及的日记已保留本地历史版本`
        })
      : params.t('data_sync.auto_sync_conflict_mixed_toast', {
          count: overwrittenConflicts.length,
          files: samples,
          defaultValue: `已自动同步：${overwrittenConflicts.length} 个冲突文件（${samples}）已按最新修改覆盖，涉及的日记已保留本地历史版本`
        })
  } else {
    message = hasMore
      ? params.t('data_sync.auto_sync_conflict_non_diary_toast_more', {
          count: overwrittenConflicts.length,
          files: samples,
          defaultValue: `已自动同步：${overwrittenConflicts.length} 个非日记冲突文件（${samples} 等）已按最新修改时间更新`
        })
      : params.t('data_sync.auto_sync_conflict_non_diary_toast', {
          count: overwrittenConflicts.length,
          files: samples,
          defaultValue: `已自动同步：${overwrittenConflicts.length} 个非日记冲突文件（${samples}）已按最新修改时间更新`
        })
  }

  return { message, overwrittenConflicts }
}
