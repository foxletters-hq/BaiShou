/** 日记历史快照（本地与云端共用）保留上限可选档位 */
export const DIARY_HISTORY_MAX_SNAPSHOTS_OPTIONS = [3, 5, 10, 20, 30, 50, 100] as const

export type DiaryHistoryMaxSnapshotsOption = (typeof DIARY_HISTORY_MAX_SNAPSHOTS_OPTIONS)[number]

/** 日记历史快照默认保留份数（含当前最新版在内共 5 份，本地与云端共用） */
export const DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS = 5

/** 日记历史快照保留份数允许的最小/最大边界（与白守云服务端 1~100 对齐） */
export const MIN_DIARY_HISTORY_MAX_SNAPSHOTS = 1
export const MAX_DIARY_HISTORY_MAX_SNAPSHOTS = 100

/** 移动端 AsyncStorage / 跨端偏好存储键名 */
export const DIARY_HISTORY_MAX_SNAPSHOTS_STORAGE_KEY = 'baishou.diary.localHistoryMaxSnapshots'

/** 移动端 AsyncStorage 离线修改待推送云端标记键名 */
export const DIARY_HISTORY_MAX_SNAPSHOTS_PENDING_SYNC_KEY =
  'baishou.diary.historyMaxSnapshotsPendingCloudSync'

/**
 * 规范化日记历史快照保留上限（含当前最新版，本地与云端共用）：
 * - 合法整数（number 或纯整数字符串）钳制在 `[1, 100]`；
 * - 非法输入（null/undefined/空串/小数/NaN/对象/布尔值等）回退默认值 `5`。
 */
export function normalizeDiaryHistoryMaxSnapshots(raw: unknown): number {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw)) {
      return DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS
    }
    return Math.min(MAX_DIARY_HISTORY_MAX_SNAPSHOTS, Math.max(MIN_DIARY_HISTORY_MAX_SNAPSHOTS, raw))
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!/^-?\d+$/.test(trimmed)) {
      return DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS
    }
    const parsed = Number.parseInt(trimmed, 10)
    if (!Number.isSafeInteger(parsed)) {
      return DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS
    }
    return Math.min(
      MAX_DIARY_HISTORY_MAX_SNAPSHOTS,
      Math.max(MIN_DIARY_HISTORY_MAX_SNAPSHOTS, parsed)
    )
  }

  return DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS
}

export * from './diary-history-merge.util'
