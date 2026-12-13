import type { MergeDecision } from './three-way-merge'

const SYNC_ATTACHMENT_DIR_RE = /(?:^|\/)(?:attachment|Attachments)\//i
const SYNC_IMAGE_ASSET_EXT_RE = /\.(?:png|jpe?g|gif|webp|bmp|avif|heic|heif|svg|ico)$/i

function normalizeSyncOrderPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\/+/, '')
}

/**
 * 判断同步相对路径是否属于文档/会话引用的图片或附件资源。
 * 这类文件必须在引用它的 Markdown/JSON 文档之前完成上传与下载，
 * 避免对端先收到 `.md` 触发渲染后因附件尚未落盘/上传而命中 404 断图。
 */
export function isIncrementalSyncAssetPath(filePath: string): boolean {
  const normalized = normalizeSyncOrderPath(filePath)
  if (!normalized) return false
  if (SYNC_ATTACHMENT_DIR_RE.test(normalized)) return true
  return SYNC_IMAGE_ASSET_EXT_RE.test(normalized)
}

/**
 * 判断同步决策是否属于需要在文档之前完成的附件传输任务（上传/下载/冲突覆盖）。
 * 删除与跳过决策保留在主阶段执行，避免先删附件再删文档。
 */
export function isIncrementalSyncAssetTransferDecision(decision: MergeDecision): boolean {
  if (
    decision.type !== 'upload' &&
    decision.type !== 'download' &&
    decision.type !== 'conflict-resolved'
  ) {
    return false
  }
  return isIncrementalSyncAssetPath(decision.filePath)
}

/** 同步任务按体积升序（小文件先完成，进度更平滑）；同体积按路径稳定排序 */
export function sortSyncDecisionsBySizeAsc(decisions: readonly MergeDecision[]): MergeDecision[] {
  return [...decisions].sort((a, b) => {
    const sizeA = a.size ?? 0
    const sizeB = b.size ?? 0
    if (sizeA !== sizeB) return sizeA - sizeB
    return a.filePath.localeCompare(b.filePath, 'zh-CN')
  })
}

export interface PartitionedSyncDecisions {
  /** 第一阶段：图片/附件上传与下载（必须先于文档完成提交与落盘） */
  assetDecisions: MergeDecision[]
  /** 第二阶段：日记 .md、会话 .json、删除与跳过等其余决策 */
  primaryDecisions: MergeDecision[]
}

/**
 * 将增量同步决策按依赖阶段拆分：
 * - 第一阶段完成全部附件/图片传输（组内按体积升序）；
 * - 第二阶段再执行日记 `.md`、会话 `.json` 等文档与删除决策（组内按体积升序）。
 */
export function partitionSyncDecisionsByDependencyPhase(
  decisions: readonly MergeDecision[]
): PartitionedSyncDecisions {
  const assetDecisions: MergeDecision[] = []
  const primaryDecisions: MergeDecision[] = []
  for (const decision of decisions) {
    if (isIncrementalSyncAssetTransferDecision(decision)) {
      assetDecisions.push(decision)
    } else {
      primaryDecisions.push(decision)
    }
  }
  return {
    assetDecisions: sortSyncDecisionsBySizeAsc(assetDecisions),
    primaryDecisions: sortSyncDecisionsBySizeAsc(primaryDecisions)
  }
}
