import { isCloudHeadCompositeOrVersionId, isDiaryHistoryVersionProtected } from '@baishou/shared'

export type DiaryHistorySource = 'local' | 'cloud'

export interface DiaryHistoryVersionItem {
  /** 快照唯一标识（归并条目优先使用本机快照 ID） */
  id: string
  /** 主快照来源：本地保存快照 / 云端加密快照 */
  source: DiaryHistorySource
  /** 归并后的全部快照来源（同时存在于本机与云端时为 `['local', 'cloud']`） */
  sources?: DiaryHistorySource[]
  /** 关联的本机历史快照 ID */
  localVersionId?: string
  /** 关联的白守云历史快照复合 ID */
  cloudVersionId?: string
  /** 快照创建时间（ISO 8601 字符串） */
  createdAt: string
  /** 原始文件或快照字节大小 */
  sizeBytes: number
  /** 非空白正文字数（云端加密快照未解密前可为空，预览后补齐） */
  charCount?: number
  /** 简短补充标签（如保存原因、版本号等） */
  summaryLabel?: string
  /** 是否为时间线第一条（当前最新版，严禁直接删除） */
  isLatest?: boolean
  /** 是否指向当前云端在线主文件（受保护，禁止作为历史快照删除） */
  isCloudHead?: boolean
  /** 兼容字段：是否指向当前云端在线主文件 */
  isProtectedHead?: boolean
}

export function resolveHistoryVersionSources(
  item: DiaryHistoryVersionItem | null | undefined
): DiaryHistorySource[] {
  if (!item) return []
  const out: DiaryHistorySource[] = []
  const raw = item.sources && item.sources.length > 0 ? item.sources : [item.source]
  for (const s of raw) {
    if ((s === 'local' || s === 'cloud') && !out.includes(s)) {
      out.push(s)
    }
  }
  if (item.localVersionId && !out.includes('local')) out.unshift('local')
  if (item.cloudVersionId && !out.includes('cloud')) out.push('cloud')
  return out
}

export function hasLocalHistorySource(item: DiaryHistoryVersionItem | null | undefined): boolean {
  if (!item) return false
  return Boolean(item.localVersionId) || resolveHistoryVersionSources(item).includes('local')
}

export function isProtectedCloudHeadVersionItem(
  item: DiaryHistoryVersionItem | null | undefined
): boolean {
  if (!item) return false
  if (item.isCloudHead || item.isProtectedHead) return true
  if (item.cloudVersionId && isCloudHeadCompositeOrVersionId(item.cloudVersionId)) return true
  return isCloudHeadCompositeOrVersionId(item.id)
}

export function isProtectedHistoryVersionItem(
  item: DiaryHistoryVersionItem | null | undefined,
  index?: number
): boolean {
  if (!item) return true
  if (index === 0 || item.isLatest) return true
  return isDiaryHistoryVersionProtected(item) || isProtectedCloudHeadVersionItem(item)
}

export function isDeletableHistoryVersionItem(
  item: DiaryHistoryVersionItem | null | undefined,
  index?: number
): boolean {
  return !isProtectedHistoryVersionItem(item, index)
}

export function pickAdjacentVersionIdAfterRemoval(
  remainingItems: readonly DiaryHistoryVersionItem[],
  removedIndex: number
): string | null {
  if (remainingItems.length === 0) return null
  const safeIndex =
    removedIndex < 0
      ? 0
      : removedIndex >= remainingItems.length
        ? remainingItems.length - 1
        : removedIndex
  return remainingItems[safeIndex]?.id ?? remainingItems[0]?.id ?? null
}

export interface DiaryHistoryRetentionUpdateResult {
  maxSnapshots?: number
  cloudSyncStatus?: 'synced' | 'skipped' | 'pending'
}

export interface DiaryHistoryPreviewResult {
  id: string
  source: DiaryHistorySource
  createdAt: string
  /** 可直接填入编辑器的完整文本（含首行 #标签 与正文） */
  editorContent: string
  /** 非空白字符数 */
  charCount: number
  weather?: string
  mood?: string
  isFavorite?: boolean
}

export interface DiaryHistoryDiffLine {
  type: 'same' | 'add' | 'remove'
  text: string
}

export interface HistoryTimestampLabels {
  today?: string
  yesterday?: string
}

function normalizeNewlines(text: string): string {
  return text.indexOf('\r') === -1 ? text : text.replace(/\r\n/g, '\n')
}

/**
 * 计算当前编辑器内容到目标历史版本的行级差异：
 * - `remove` 表示当前编辑器中有、但目标历史版本中没有的行
 * - `add` 表示恢复该历史版本后将带回的行
 */
export function computeDiaryLineDiff(
  currentText: string,
  targetVersionText: string
): DiaryHistoryDiffLine[] {
  const curLines = normalizeNewlines(currentText).split('\n')
  const targetLines = normalizeNewlines(targetVersionText).split('\n')

  let prefixLen = 0
  const minLen = Math.min(curLines.length, targetLines.length)
  while (prefixLen < minLen && curLines[prefixLen] === targetLines[prefixLen]) {
    prefixLen += 1
  }

  let curEnd = curLines.length - 1
  let targetEnd = targetLines.length - 1
  while (
    curEnd >= prefixLen &&
    targetEnd >= prefixLen &&
    curLines[curEnd] === targetLines[targetEnd]
  ) {
    curEnd -= 1
    targetEnd -= 1
  }

  const result: DiaryHistoryDiffLine[] = []
  for (let i = 0; i < prefixLen; i += 1) {
    result.push({ type: 'same', text: curLines[i] ?? '' })
  }

  const midCur = curLines.slice(prefixLen, curEnd + 1)
  const midTarget = targetLines.slice(prefixLen, targetEnd + 1)
  const m = midCur.length
  const n = midTarget.length

  if (m === 0 && n === 0) {
    for (let i = curEnd + 1; i < curLines.length; i += 1) {
      result.push({ type: 'same', text: curLines[i] ?? '' })
    }
    return result
  }

  // 控制矩阵规模，超大段变更退化为整块替换以保证毫秒级响应
  if (m * n > 160_000) {
    for (const line of midCur) result.push({ type: 'remove', text: line })
    for (const line of midTarget) result.push({ type: 'add', text: line })
  } else {
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1))
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midCur[i] === midTarget[j]) {
          dp[i]![j] = (dp[i + 1]![j + 1] ?? 0) + 1
        } else {
          const down = dp[i + 1]![j] ?? 0
          const right = dp[i]![j + 1] ?? 0
          dp[i]![j] = down >= right ? down : right
        }
      }
    }

    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (midCur[i] === midTarget[j]) {
        result.push({ type: 'same', text: midCur[i] ?? '' })
        i += 1
        j += 1
      } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
        result.push({ type: 'remove', text: midCur[i] ?? '' })
        i += 1
      } else {
        result.push({ type: 'add', text: midTarget[j] ?? '' })
        j += 1
      }
    }
    while (i < m) {
      result.push({ type: 'remove', text: midCur[i] ?? '' })
      i += 1
    }
    while (j < n) {
      result.push({ type: 'add', text: midTarget[j] ?? '' })
      j += 1
    }
  }

  for (let i = curEnd + 1; i < curLines.length; i += 1) {
    result.push({ type: 'same', text: curLines[i] ?? '' })
  }

  return result
}

export function formatHistoryByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function formatHistoryTimestamp(
  isoString: string,
  labels?: HistoryTimestampLabels,
  now: Date = new Date()
): string {
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return isoString

  const pad = (n: number) => String(n).padStart(2, '0')
  const hhmmss = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`

  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (isSameDay && labels?.today) {
    return `${labels.today} ${hhmmss}`
  }

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  if (isYesterday && labels?.yesterday) {
    return `${labels.yesterday} ${hhmmss}`
  }

  if (date.getFullYear() === now.getFullYear()) {
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${hhmmss}`
  }

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${hhmmss}`
}
