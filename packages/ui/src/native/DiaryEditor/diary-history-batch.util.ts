import {
  isDeletableHistoryVersionItem,
  isProtectedHistoryVersionItem,
  type DiaryHistoryVersionItem
} from './diary-history.types'

export function filterDeletableHistoryVersionItems(
  versions: readonly DiaryHistoryVersionItem[]
): DiaryHistoryVersionItem[] {
  return versions.filter((item, index) => isDeletableHistoryVersionItem(item, index))
}

export function collectSelectableBatchIds(
  versions: readonly DiaryHistoryVersionItem[]
): Set<string> {
  return new Set(filterDeletableHistoryVersionItems(versions).map((item) => item.id))
}

export function toggleBatchSelectionId(
  current: ReadonlySet<string>,
  item: DiaryHistoryVersionItem,
  index: number
): Set<string> {
  const next = new Set(current)
  if (isProtectedHistoryVersionItem(item, index)) {
    next.delete(item.id)
    return next
  }
  if (next.has(item.id)) {
    next.delete(item.id)
  } else {
    next.add(item.id)
  }
  return next
}

export function pruneStaleBatchSelectionIds(
  current: ReadonlySet<string>,
  versions: readonly DiaryHistoryVersionItem[]
): Set<string> {
  const allowed = collectSelectableBatchIds(versions)
  const next = new Set<string>()
  for (const id of current) {
    if (allowed.has(id)) next.add(id)
  }
  return next
}

export function resolveSelectedBatchVersions(
  versions: readonly DiaryHistoryVersionItem[],
  selectedIds: ReadonlySet<string>
): DiaryHistoryVersionItem[] {
  return versions.filter(
    (item, index) => selectedIds.has(item.id) && isDeletableHistoryVersionItem(item, index)
  )
}

export async function executeBatchDeleteVersions(params: {
  versions: readonly DiaryHistoryVersionItem[]
  date: Date
  onDeleteVersions?: (versions: DiaryHistoryVersionItem[], date: Date) => Promise<void>
  onDeleteVersion?: (version: DiaryHistoryVersionItem, date: Date) => Promise<void>
}): Promise<DiaryHistoryVersionItem[]> {
  const deletableTargets = params.versions.filter((item) => !isProtectedHistoryVersionItem(item))
  if (deletableTargets.length === 0) return []
  if (params.onDeleteVersions) {
    await params.onDeleteVersions(deletableTargets, params.date)
    return deletableTargets
  }
  if (params.onDeleteVersion) {
    for (const version of deletableTargets) {
      await params.onDeleteVersion(version, params.date)
    }
    return deletableTargets
  }
  return []
}
