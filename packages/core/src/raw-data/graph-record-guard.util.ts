import type { GraphCollection } from './raw-data-source.types'

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

/**
 * 校验单条 JSONL 记录是否符合指定图谱集合（nodes / edges / extract-state）的最小结构契约。
 * - 若 `deletedAt != null`，保留墓碑记录走既有软删与折叠逻辑；
 * - 若 `deletedAt == null`：
 *   - `edges` 必须具备非空字符串 `fromId` 与 `toId`；
 *   - `nodes` 必须具备非空字符串 `name`，且不含边或提取游标专属顶层字段；
 *   - `extract-state` 必须具备非空字符串 `filePath`。
 */
export function isValidGraphCollectionRecord(
  record: unknown,
  collection: GraphCollection
): boolean {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return false
  }
  const row = record as Record<string, unknown>
  if (!isNonEmptyString(row.id)) {
    return false
  }
  if (row.deletedAt != null) {
    return true
  }
  if (collection === 'edges') {
    return isNonEmptyString(row.fromId) && isNonEmptyString(row.toId)
  }
  if (collection === 'nodes') {
    return (
      isNonEmptyString(row.name) &&
      row.fromId === undefined &&
      row.toId === undefined &&
      row.filePath === undefined
    )
  }
  if (collection === 'extract-state') {
    return isNonEmptyString(row.filePath)
  }
  return false
}

/** 过滤记录数组中的异构串门脏行，仅保留符合指定图谱集合结构的记录。 */
export function filterGraphCollectionRecords<T>(
  records: readonly T[],
  collection: GraphCollection
): T[] {
  return records.filter((record) => isValidGraphCollectionRecord(record, collection))
}

/**
 * 净化 JSONL 文本中的异构脏行，仅保留符合指定图谱集合契约的记录行。
 */
export function sanitizeGraphCollectionJsonlText(
  jsonlText: string,
  collection: GraphCollection
): { text: string; droppedCount: number } {
  if (!jsonlText.trim()) {
    return { text: '', droppedCount: 0 }
  }
  const keptLines: string[] = []
  let droppedCount = 0
  for (const rawLine of jsonlText.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (isValidGraphCollectionRecord(parsed, collection)) {
        keptLines.push(trimmed)
      } else {
        droppedCount += 1
      }
    } catch {
      droppedCount += 1
    }
  }
  return {
    text: keptLines.length === 0 ? '' : `${keptLines.join('\n')}\n`,
    droppedCount
  }
}
