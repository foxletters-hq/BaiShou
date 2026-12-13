import type {
  IncrementalSyncPlanItem,
  IncrementalSyncPlanPreview
} from '../types/incremental-sync-plan.types'

function planItemKey(item: { action: string; filePath: string }): string {
  return `${item.action}:${item.filePath}`
}

function isBackgroundDerivedSyncItem(item: { action: string; filePath: string }): boolean {
  if (!/^(?:[^/]+\/)?(?:Graph|Memory)\//i.test(item.filePath)) return false
  if (item.action === 'upload') return true
  return item.action === 'conflict-resolved' && /\.jsonl$/i.test(item.filePath)
}

function isRegistryMetaPath(filePath: string): boolean {
  return filePath === 'vault_registry.json' || /(?:^|\/)\.baishou\/vault\.json$/i.test(filePath)
}

function planItemFingerprint(preview: IncrementalSyncPlanPreview): string {
  return preview.items
    .map((item) => planItemKey(item))
    .sort()
    .join('|')
}

export interface IncrementalSyncPlanReconfirmDiff {
  changedItems: IncrementalSyncPlanItem[]
  changedKeys: string[]
  deleteBlockedEscalated: boolean
  highDivergenceEscalated: boolean
}

/** 收集重规划后相对上次预览中值得提示或触发二次确认的实质差异 */
export function collectIncrementalSyncPlanReconfirmDiff(
  before: IncrementalSyncPlanPreview,
  after: IncrementalSyncPlanPreview,
  options?: { ignoreHighDivergenceCleared?: boolean }
): IncrementalSyncPlanReconfirmDiff {
  const deleteBlockedEscalated =
    (after.deletePropagationBlocked && !before.deletePropagationBlocked) ||
    (Boolean(after.requiresDeletePropagationChoice) &&
      !before.requiresDeletePropagationChoice &&
      !before.deletePropagationBlocked)

  const highDivergenceEscalated =
    (after.requiresHighDivergenceConfirm && !before.requiresHighDivergenceConfirm) ||
    (!options?.ignoreHighDivergenceCleared &&
      before.requiresHighDivergenceConfirm &&
      !after.requiresHighDivergenceConfirm)

  const beforeKeys = new Set(before.items.map(planItemKey))
  const beforePaths = new Set(before.items.map((item) => item.filePath))
  const changedItems: IncrementalSyncPlanItem[] = []
  const changedKeys: string[] = []

  for (const item of after.items) {
    const key = planItemKey(item)
    if (beforeKeys.has(key)) continue
    // 后台图谱/记忆整理在确认弹窗期间新产生的派生文件上传，以及 JSONL 按行无损合并的 conflict-resolved，不打断用户确认
    if (isBackgroundDerivedSyncItem(item)) continue
    // 注册表或空间身份元数据此前已在确认列表内、仅因补注册导致合并方向微调时，不触发二次确认
    if (isRegistryMetaPath(item.filePath) && beforePaths.has(item.filePath)) continue
    changedItems.push(item)
    changedKeys.push(key)
  }

  return {
    changedItems,
    changedKeys,
    deleteBlockedEscalated,
    highDivergenceEscalated
  }
}

/** 确认后重新规划的结果是否与用户已阅读的预览存在实质差异（用于诊断/展示） */
export function hasIncrementalSyncPlanMaterialChange(
  before: IncrementalSyncPlanPreview,
  after: IncrementalSyncPlanPreview,
  options?: { ignoreHighDivergenceCleared?: boolean }
): boolean {
  if (before.changeCount !== after.changeCount) return true
  if (before.deletePropagationBlocked !== after.deletePropagationBlocked) return true
  if (before.requiresHighDivergenceConfirm !== after.requiresHighDivergenceConfirm) {
    const clearedOnly =
      options?.ignoreHighDivergenceCleared &&
      before.requiresHighDivergenceConfirm &&
      !after.requiresHighDivergenceConfirm
    if (!clearedOnly) return true
  }
  return planItemFingerprint(before) !== planItemFingerprint(after)
}

/**
 * 用户已点「确认同步」后，重规划是否仍需二次确认。
 * 仅在出现「升级风险」或未确认过的新增/变更项时打断；
 * 上传/下载条目减少、后台 JSONL 合并或仅本地 mtime 漂移导致同集合规划刷新 → 直接用新规划执行。
 */
export function hasIncrementalSyncPlanReconfirmWorthyChange(
  before: IncrementalSyncPlanPreview,
  after: IncrementalSyncPlanPreview,
  options?: { ignoreHighDivergenceCleared?: boolean }
): boolean {
  const diff = collectIncrementalSyncPlanReconfirmDiff(before, after, options)
  return diff.deleteBlockedEscalated || diff.highDivergenceEscalated || diff.changedItems.length > 0
}

function resolvePlanChangeSourceKey(params: {
  localTreeDrifted?: boolean
  remoteManifestDrifted?: boolean
  vaultRegistryChanged?: boolean
}): { key: string; fallback: string } {
  const localChanged = Boolean(params.localTreeDrifted || params.vaultRegistryChanged)
  const remoteChanged = Boolean(params.remoteManifestDrifted)
  if (remoteChanged && localChanged) {
    return { key: 'data_sync.plan_changed_source_both', fallback: '确认期间云端与本机均有新变动' }
  }
  if (remoteChanged) {
    return { key: 'data_sync.plan_changed_source_remote', fallback: '确认期间云端有新变更' }
  }
  if (localChanged) {
    return { key: 'data_sync.plan_changed_source_local', fallback: '确认期间本机文件有新变动' }
  }
  return { key: 'data_sync.plan_changed_source_generic', fallback: '同步计划已更新' }
}

/** 生成带变动来源与示例文件路径的二次确认提示，帮助用户理解为何需再次确认 */
export function formatIncrementalSyncPlanReconfirmNotice(params: {
  before: IncrementalSyncPlanPreview
  after: IncrementalSyncPlanPreview
  localTreeDrifted?: boolean
  remoteManifestDrifted?: boolean
  vaultRegistryChanged?: boolean
  t: (key: string, options?: Record<string, unknown>) => string
}): { notice: string; changedKeys: string[] } {
  const diff = collectIncrementalSyncPlanReconfirmDiff(params.before, params.after, {
    ignoreHighDivergenceCleared: true
  })
  const sourceSpec = resolvePlanChangeSourceKey(params)
  const source = params.t(sourceSpec.key, { defaultValue: sourceSpec.fallback })

  if (diff.changedItems.length === 0) {
    return {
      notice: params.t('data_sync.plan_changed_reconfirm', {
        defaultValue: '同步计划已更新，请重新阅读变更列表后再确认'
      }),
      changedKeys: diff.changedKeys
    }
  }

  const samplePaths: string[] = []
  for (const item of diff.changedItems) {
    if (!samplePaths.includes(item.filePath)) {
      samplePaths.push(item.filePath)
      if (samplePaths.length >= 2) break
    }
  }

  return {
    notice: params.t('data_sync.plan_changed_reconfirm_detail', {
      source,
      paths: samplePaths.join('、'),
      count: diff.changedItems.length,
      defaultValue: `${source}（新增或变更 ${samplePaths.join('、')} 等 ${diff.changedItems.length} 项），请重新核对列表后再点一次确认`
    }),
    changedKeys: diff.changedKeys
  }
}
