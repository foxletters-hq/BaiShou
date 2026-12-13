import { isIncrementalSyncAssetPath, isSeamlessAutoSyncAllowedForTarget } from '@baishou/shared'

const SYNC_ATTACHMENT_PATH_RE = /(?:^|\/)(?:attachment|Attachments)\//i
const SYNC_DIARY_ATTACHMENT_YM_RE = /(?:^|\/)(\d{4})\/(\d{2})\/attachment\//i
const SYNC_JOURNAL_DIR_RE = /^(?:([^/]+)\/)?(?:Journals|Diary)\/(.+)$/i
const JOURNAL_DATE_MD_RE = /(?:^|\/)(\d{4}-\d{2}-\d{2})\.md$/i

/**
 * 从增量同步路径清单中提取当前活跃工作区变更的日记日期，供 post-sync 定点调用 `syncJournalsBatch(dates, true)`。
 * 若命中非标准命名（无法映射为 `YYYY-MM-DD.md`）的日记 Markdown，则返回 `needsFullJournalScan: true` 回退全量扫描。
 */
export function extractChangedJournalDatesForActiveVault(
  paths: readonly string[],
  activeVaultName: string | null | undefined
): { dates: string[]; needsFullJournalScan: boolean } {
  const activeScope = activeVaultName?.trim() || null
  const dates = new Set<string>()
  let needsFullJournalScan = false

  for (const raw of paths) {
    const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!normalized || SYNC_ATTACHMENT_PATH_RE.test(normalized)) continue
    const match = SYNC_JOURNAL_DIR_RE.exec(normalized)
    if (!match) continue

    const pathVault = match[1]?.trim() || null
    const subPath = match[2] || ''
    if (activeScope && pathVault && pathVault !== activeScope) {
      continue
    }
    if (!/\.md$/i.test(subPath)) continue

    const dateMatch = JOURNAL_DATE_MD_RE.exec(subPath)
    if (dateMatch?.[1]) {
      dates.add(dateMatch[1])
    } else {
      needsFullJournalScan = true
    }
  }

  return { dates: Array.from(dates).sort(), needsFullJournalScan }
}

/** 收集本次增量同步落盘/删除的附件变动，用于触发渲染层图片原地重试刷新 */
export function collectChangedSyncAttachmentInfo(paths: readonly string[]): {
  hasAttachmentChanges: boolean
  yearMonths: string[]
} {
  let hasAttachmentChanges = false
  let hasNonYearMonthAttachment = false
  const yearMonths = new Set<string>()

  for (const raw of paths) {
    const normalized = raw.replace(/\\/g, '/')
    if (!SYNC_ATTACHMENT_PATH_RE.test(normalized)) continue
    hasAttachmentChanges = true
    const ymMatch = SYNC_DIARY_ATTACHMENT_YM_RE.exec(normalized)
    if (ymMatch) {
      yearMonths.add(`${ymMatch[1]}-${ymMatch[2]}`)
    } else {
      hasNonYearMonthAttachment = true
    }
  }

  return {
    hasAttachmentChanges,
    yearMonths: hasNonYearMonthAttachment ? [] : Array.from(yearMonths)
  }
}

/** 记忆或人生图文件有下载/删本地时，必须灌派生索引（与日记层索引独立） */
export function incrementalSyncShouldHydrateDerivedIndex(cls: {
  memory: boolean
  graph: boolean
}): boolean {
  return Boolean(cls.memory || cls.graph)
}

export function incrementalSyncNeedsBootstrap(result: {
  downloaded: string[]
  deletedLocal: string[]
  uploaded?: string[]
  deletedRemote?: string[]
  conflicted?: string[]
}): boolean {
  // 仅下载/删本地才需要灌索引；纯 upload 不碰本地索引树
  return result.downloaded.length > 0 || result.deletedLocal.length > 0
}

/**
 * 官方云同步完成后检查远端游标是否已领先本机同步后的游标：
 * 1. 先查内存 SSE / head 预检观测到的最新 `headRevision`（0 额外 RTT）；
 * 2. 若本轮仅拉下了 Phase 1 附件（不含日记 `.md`）或 SSE 未处于 `connected`，
 *    额外执行一次 10ms `GET /v1/sync/head` 兜底确认。
 */
export async function resolveDesktopPendingRemoteHeadAfterSync(params: {
  target: string | undefined
  downloaded: readonly string[]
  localHeadAfterSync: number | null
  getObservedPendingHead: (localHead: number | null) => number | null
  getRealtimeStatus: () => string
  checkRemoteHead: () => Promise<{ headRevision: number; hasRemoteChanges: boolean }>
}): Promise<number | null> {
  if (!isSeamlessAutoSyncAllowedForTarget(params.target)) return null
  const observedPending = params.getObservedPendingHead(params.localHeadAfterSync)
  if (observedPending !== null) return observedPending
  if (params.downloaded.length === 0) return null
  const downloadedOnlyPhase1Assets = params.downloaded.every((filePath) =>
    isIncrementalSyncAssetPath(filePath)
  )
  const realtimeNotConnected = params.getRealtimeStatus() !== 'connected'
  if (!downloadedOnlyPhase1Assets && !realtimeNotConnected) return null
  try {
    const remoteCheck = await params.checkRemoteHead()
    if (remoteCheck.hasRemoteChanges) return remoteCheck.headRevision
  } catch {
    // 远端尾检失败不影响已完成同步的返回
  }
  return null
}
