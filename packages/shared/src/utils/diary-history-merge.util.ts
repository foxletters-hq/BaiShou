import { sha256HexCrossPlatform } from '../sync/baishou-cloud-aes-gcm.util'
import { isCloudHeadCompositeOrVersionId } from '../sync/baishou-cloud-version-prune.util'
import { md5HexCrossPlatform } from './md5-pure.util'

export { md5HexCrossPlatform }

export type DiaryHistoryTimelineSource = 'local' | 'cloud'

/** 默认本地快照创建时间与云端 `clientMtimeMs` 紧邻归并容差（毫秒） */
export const DEFAULT_DIARY_HISTORY_MERGE_MTIME_TOLERANCE_MS = 5_000

export class DiaryHistoryLatestProtectedError extends Error {
  public readonly code = 'DIARY_HISTORY_LATEST_PROTECTED'

  constructor(message = '当前最新版本不可直接删除') {
    super(message)
    this.name = 'DiaryHistoryLatestProtectedError'
  }
}

export interface DiaryHistoryLocalMergeCandidate {
  /** 本地快照唯一标识（如 `local:...` / `legacy:...` / `backup:...`） */
  id: string
  /** ISO 8601 创建时间 */
  createdAt: string
  /** 字节大小 */
  sizeBytes: number
  /** 非空白字符数 */
  charCount?: number
  /** 简短摘要标签（如保存快照 / 修改前快照） */
  summaryLabel?: string
  /** 快照原因（用于紧邻时间戳并列时优先匹配 `save` 快照） */
  reason?: string
  /** 可用于与云端 `clientContentHash` 精确配对的候选明文哈希列表（32 位 MD5 或 64 位 SHA-256） */
  plainHashes?: readonly string[]
  /** 单一候选明文哈希（自动并入 `plainHashes`） */
  plainHash?: string | null
  /**
   * 已知权威磁盘 `.md` 明文哈希（如当前落盘文件或 `.versions/*.md` 原文件 MD5 / SHA-256）。
   * 当该字段与云端 `plainHash` 同算法长度且不相等时，禁止仅凭时间戳紧邻误合并。
   */
  diskPlainHash?: string | null
  /** 可选毫秒时间戳（未提供时解析 `createdAt`） */
  timestampMs?: number | null
  /** 是否明确对应当前本机已落盘的最新状态（`local:current` 或已校验哈希一致的最新本地保存） */
  isCurrentDisk?: boolean
}

export interface DiaryHistoryCloudMergeCandidate {
  /** 云端快照复合标识（如 `cloud:<encodedRelPath>::<versionId>`） */
  id: string
  /** ISO 8601 时间戳 */
  createdAt: string
  /** 字节大小 */
  sizeBytes: number
  /** 非空白字符数 */
  charCount?: number
  /** 简短摘要标签（如 `r7 · Windows Desktop`） */
  summaryLabel?: string
  /** 云端记录保存的客户端明文哈希（`clientContentHash`，白守云标准为 32 位 MD5，亦兼容 64 位 SHA-256） */
  plainHash?: string | null
  /** 云端记录保存的客户端修改毫秒时间戳（`clientMtimeMs`） */
  clientMtimeMs?: number | null
  /** 是否指向当前云端在线主文件（`head~r...` / `cloud-head:`） */
  isCloudHead?: boolean
  /** 云端版本号（例如 `4` 对应 `r4`），用于同秒内优先排在旧修订（`r3`）之前 */
  revision?: number | null
}

export interface MergedDiaryHistoryTimelineItem {
  /**
   * 统一主键：存在本地来源时优先取 `localVersionId`（确保预览/恢复 0ms 读本地），
   * 仅云端来源时取 `cloudVersionId`。
   */
  id: string
  /** 主来源（兼容单字段消费方：含本地时为 `'local'`，仅云端时为 `'cloud'`） */
  source: DiaryHistoryTimelineSource
  /** 归并来源集合：`['local']` | `['cloud']` | `['local', 'cloud']` */
  sources: DiaryHistoryTimelineSource[]
  /** 本地快照 ID（当 `sources` 含 `'local'` 时存在） */
  localVersionId?: string
  /** 云端快照复合 ID（当 `sources` 含 `'cloud'` 时存在） */
  cloudVersionId?: string
  /** 排序与展示时间（ISO 8601） */
  createdAt: string
  /** 字节大小 */
  sizeBytes: number
  /** 非空白正文字数 */
  charCount?: number
  /** 合并后的摘要标签 */
  summaryLabel?: string
  /** 是否为按时间倒序排列后的第一条（当前最新版本，受保护禁止直接删除） */
  isLatest: boolean
  /** 是否包含当前云端在线主文件（受保护禁止删除） */
  isCloudHead?: boolean
  /** 是否明确对应当前本机已落盘的最新状态 */
  isCurrentDisk?: boolean
}

export interface MergeDiaryHistoryVersionsOptions {
  /** `clientMtimeMs` 与本地快照时间紧邻匹配的最大容差（默认 `5000` ms，传 `0` 仅按哈希匹配） */
  mtimeToleranceMs?: number
}

function normalizeHexHash(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim().toLowerCase()
  return trimmed.length > 0 ? trimmed : null
}

function collectCandidateHashes(local: DiaryHistoryLocalMergeCandidate): Set<string> {
  const set = new Set<string>()
  const single = normalizeHexHash(local.plainHash)
  if (single) set.add(single)
  const disk = normalizeHexHash(local.diskPlainHash)
  if (disk) set.add(disk)
  if (local.plainHashes) {
    for (const h of local.plainHashes) {
      const norm = normalizeHexHash(h)
      if (norm) set.add(norm)
    }
  }
  return set
}

function resolveTimestampMs(iso: string, explicitMs?: number | null): number {
  if (typeof explicitMs === 'number' && Number.isFinite(explicitMs)) {
    return Math.trunc(explicitMs)
  }
  const parsed = Date.parse(iso)
  return Number.isFinite(parsed) ? parsed : 0
}

function mergeSummaryLabels(localLabel?: string, cloudLabel?: string): string | undefined {
  const l = (localLabel ?? '').trim()
  const c = (cloudLabel ?? '').trim()
  if (l && c) return l === c ? l : `${l} · ${c}`
  return l || c || undefined
}

function resolveCloudRevision(item: DiaryHistoryCloudMergeCandidate): number | null {
  if (typeof item.revision === 'number' && Number.isFinite(item.revision) && item.revision >= 0) {
    return Math.trunc(item.revision)
  }
  const headMatch = item.id.match(/(?:^|::)head~r(\d+)(?:~|$)/i)
  if (headMatch) {
    return Number.parseInt(headMatch[1]!, 10)
  }
  if (item.summaryLabel) {
    const labelMatch = item.summaryLabel.match(/(?:^|·\s*)r(\d+)(?:\s*·|\s|$)/i)
    if (labelMatch) {
      return Number.parseInt(labelMatch[1]!, 10)
    }
  }
  return null
}

function hasDiskPlainHashConflict(diskHash: string | null, cloudPlainHash: string | null): boolean {
  return Boolean(
    diskHash &&
    cloudPlainHash &&
    diskHash.length === cloudPlainHash.length &&
    diskHash !== cloudPlainHash
  )
}

/**
 * 计算一段日记 Markdown 文本在跨平台换行（LF / CRLF）与末尾换行规范化下的明文 **32 位 MD5** 与 **64 位 SHA-256** 候选集，
 * 同时兼容增量同步上传使用的 `clientContentHash`（32 位明文 MD5）与 SHA-256 指纹比对。
 */
export function computeDiaryMarkdownHashVariants(markdown: string): string[] {
  const encoder = new TextEncoder()
  const lf = markdown.replace(/\r\n/g, '\n')
  const crlf = lf.replace(/\n/g, '\r\n')
  const trimmedLf = lf.replace(/\n+$/, '')
  const trimmedCrlf = trimmedLf.replace(/\n/g, '\r\n')
  const variants = [
    markdown,
    lf,
    crlf,
    trimmedLf,
    `${trimmedLf}\n`,
    trimmedCrlf,
    `${trimmedCrlf}\r\n`
  ]
  const hashes = new Set<string>()
  for (const text of variants) {
    const bytes = encoder.encode(text)
    hashes.add(md5HexCrossPlatform(bytes).toLowerCase())
    hashes.add(sha256HexCrossPlatform(bytes).toLowerCase())
  }
  return Array.from(hashes)
}

/**
 * 判断某条历史版本是否受保护不可直接删除：
 * - 时间线最新一条（`isLatest === true`）禁止删除；
 * - 云端当前在线主文件（`isCloudHead === true` 或复合 ID 命中 `head~r...` / `cloud-head:`）禁止删除。
 */
export function isDiaryHistoryVersionProtected(
  item:
    | {
        id?: string | null
        localVersionId?: string | null
        cloudVersionId?: string | null
        isLatest?: boolean | null
        isCloudHead?: boolean | null
        isProtectedHead?: boolean | null
      }
    | null
    | undefined
): boolean {
  if (!item) return false
  if (item.isLatest || item.isCloudHead || item.isProtectedHead) return true
  if (item.id === 'local:current' || item.localVersionId === 'local:current') return true
  if (item.cloudVersionId && isCloudHeadCompositeOrVersionId(item.cloudVersionId)) return true
  if (item.id && isCloudHeadCompositeOrVersionId(item.id)) return true
  return false
}

/** 判断某条历史版本是否允许展示并执行删除操作 */
export function isDiaryHistoryVersionDeletable(
  item: Parameters<typeof isDiaryHistoryVersionProtected>[0]
): boolean {
  if (!item) return false
  return !isDiaryHistoryVersionProtected(item)
}

/**
 * 将本机历史快照与白守云历史版本归并为统一倒序时间线：
 * 1. 第一轮优先按明文 SHA-256（`plainHash` / `plainHashes` / `diskPlainHash`）一对一精确配对（若同哈希多条则取时间最近者）；
 * 2. 第二轮对仍未配对且携带 `clientMtimeMs` 的云端版本，在无权威哈希冲突的前提下按 `<= mtimeToleranceMs`（默认 5s）紧邻时间戳一对一配对；
 * 3. 配对成功的条目合并为 `sources: ['local', 'cloud']`，`id` 优先取 `localVersionId` 以保证预览/恢复 0ms 走本地；
 * 4. 最终按时间倒序排序（同毫秒下 `isCloudHead` 置顶），并将首条标记为 `isLatest: true`。
 */
export function mergeDiaryHistoryVersions(
  localItems: readonly DiaryHistoryLocalMergeCandidate[],
  cloudItems: readonly DiaryHistoryCloudMergeCandidate[],
  options?: MergeDiaryHistoryVersionsOptions
): MergedDiaryHistoryTimelineItem[] {
  const toleranceMs = Math.max(
    0,
    options?.mtimeToleranceMs ?? DEFAULT_DIARY_HISTORY_MERGE_MTIME_TOLERANCE_MS
  )

  const localMeta = localItems.map((item, index) => ({
    item,
    index,
    ts: resolveTimestampMs(item.createdAt, item.timestampMs),
    hashes: collectCandidateHashes(item),
    diskHash: normalizeHexHash(item.diskPlainHash),
    isCurrentDisk: Boolean(item.isCurrentDisk),
    isBeforeEdit: item.reason === 'before-edit'
  }))

  const hasCurrentDiskLocal = localMeta.some((l) => l.isCurrentDisk)

  const cloudMeta = cloudItems.map((item, index) => ({
    item,
    index,
    ts: resolveTimestampMs(item.createdAt, item.clientMtimeMs),
    clientMtimeMs:
      typeof item.clientMtimeMs === 'number' && Number.isFinite(item.clientMtimeMs)
        ? Math.trunc(item.clientMtimeMs)
        : null,
    plainHash: normalizeHexHash(item.plainHash),
    isCloudHead: Boolean(item.isCloudHead) || isCloudHeadCompositeOrVersionId(item.id),
    revision: resolveCloudRevision(item)
  }))

  const matchedLocalToCloud = new Map<number, number>()
  const matchedCloudIndices = new Set<number>()

  // Pass 1: 明文 MD5 / SHA-256 一对一精确配对（禁止与权威 diskPlainHash 冲突者误配，优先磁盘直配与当前主状态）
  const hashCandidatePairs: Array<{
    lIdx: number
    cIdx: number
    deltaMs: number
    diskExact: number
    headAlignment: number
    beforeEditPenalty: number
  }> = []
  for (const l of localMeta) {
    if (l.hashes.size === 0) continue
    for (const c of cloudMeta) {
      if (!c.plainHash) continue
      if (hasDiskPlainHashConflict(l.diskHash, c.plainHash)) continue
      if (l.hashes.has(c.plainHash)) {
        const diskExact = l.diskHash && l.diskHash === c.plainHash ? 0 : 1
        const headAlignment =
          l.isCurrentDisk && c.isCloudHead
            ? 0
            : hasCurrentDiskLocal && c.isCloudHead && !l.isCurrentDisk
              ? 2
              : 1
        hashCandidatePairs.push({
          lIdx: l.index,
          cIdx: c.index,
          deltaMs: Math.abs(l.ts - c.ts),
          diskExact,
          headAlignment,
          beforeEditPenalty: l.isBeforeEdit && !l.isCurrentDisk ? 1 : 0
        })
      }
    }
  }
  hashCandidatePairs.sort((a, b) => {
    if (a.diskExact !== b.diskExact) return a.diskExact - b.diskExact
    if (a.headAlignment !== b.headAlignment) return a.headAlignment - b.headAlignment
    if (a.beforeEditPenalty !== b.beforeEditPenalty) {
      return a.beforeEditPenalty - b.beforeEditPenalty
    }
    return a.deltaMs - b.deltaMs
  })
  for (const pair of hashCandidatePairs) {
    if (matchedLocalToCloud.has(pair.lIdx) || matchedCloudIndices.has(pair.cIdx)) continue
    matchedLocalToCloud.set(pair.lIdx, pair.cIdx)
    matchedCloudIndices.add(pair.cIdx)
  }

  // Pass 2: clientMtimeMs 紧邻时间戳配对（仅限无权威磁盘哈希冲突，且禁止非当前状态的 before-edit 抢并云端最新版）
  if (toleranceMs > 0) {
    const timeCandidatePairs: Array<{
      lIdx: number
      cIdx: number
      deltaMs: number
      headAlignment: number
      isSaveReason: number
    }> = []
    for (const l of localMeta) {
      if (matchedLocalToCloud.has(l.index)) continue
      for (const c of cloudMeta) {
        if (matchedCloudIndices.has(c.index)) continue
        if (c.clientMtimeMs === null) continue
        if (hasDiskPlainHashConflict(l.diskHash, c.plainHash)) {
          continue
        }
        if (
          l.isBeforeEdit &&
          !l.isCurrentDisk &&
          c.isCloudHead &&
          (hasCurrentDiskLocal || c.plainHash !== null)
        ) {
          continue
        }
        const deltaMs = Math.abs(l.ts - c.clientMtimeMs)
        if (deltaMs <= toleranceMs) {
          const headAlignment =
            l.isCurrentDisk && c.isCloudHead
              ? 0
              : hasCurrentDiskLocal && c.isCloudHead && !l.isCurrentDisk
                ? 2
                : 1
          timeCandidatePairs.push({
            lIdx: l.index,
            cIdx: c.index,
            deltaMs,
            headAlignment,
            isSaveReason: l.item.reason === 'save' ? 0 : 1
          })
        }
      }
    }
    timeCandidatePairs.sort((a, b) => {
      if (a.headAlignment !== b.headAlignment) return a.headAlignment - b.headAlignment
      if (a.deltaMs !== b.deltaMs) return a.deltaMs - b.deltaMs
      return a.isSaveReason - b.isSaveReason
    })
    for (const pair of timeCandidatePairs) {
      if (matchedLocalToCloud.has(pair.lIdx) || matchedCloudIndices.has(pair.cIdx)) continue
      matchedLocalToCloud.set(pair.lIdx, pair.cIdx)
      matchedCloudIndices.add(pair.cIdx)
    }
  }

  const combined: Array<{
    sortTs: number
    isCurrentDisk: boolean
    isBeforeEdit: boolean
    revision: number | null
    item: MergedDiaryHistoryTimelineItem
  }> = []

  for (const l of localMeta) {
    const cIdx = matchedLocalToCloud.get(l.index)
    if (cIdx !== undefined) {
      const c = cloudMeta[cIdx]!
      const summaryLabel = mergeSummaryLabels(l.item.summaryLabel, c.item.summaryLabel)
      const isCloudHead = c.isCloudHead
      const sortTs = Math.max(l.ts, c.ts)
      const createdAt = l.ts >= c.ts ? l.item.createdAt : c.item.createdAt
      combined.push({
        sortTs,
        isCurrentDisk: l.isCurrentDisk,
        isBeforeEdit: l.isBeforeEdit && !l.isCurrentDisk,
        revision: c.revision,
        item: {
          id: l.item.id,
          source: 'local',
          sources: ['local', 'cloud'],
          localVersionId: l.item.id,
          cloudVersionId: c.item.id,
          createdAt,
          sizeBytes: l.item.sizeBytes > 0 ? l.item.sizeBytes : c.item.sizeBytes,
          ...(l.item.charCount !== undefined
            ? { charCount: l.item.charCount }
            : c.item.charCount !== undefined
              ? { charCount: c.item.charCount }
              : {}),
          ...(summaryLabel ? { summaryLabel } : {}),
          isLatest: false,
          ...(isCloudHead ? { isCloudHead: true } : {}),
          ...(l.isCurrentDisk ? { isCurrentDisk: true } : {})
        }
      })
    } else {
      combined.push({
        sortTs: l.ts,
        isCurrentDisk: l.isCurrentDisk,
        isBeforeEdit: l.isBeforeEdit && !l.isCurrentDisk,
        revision: null,
        item: {
          id: l.item.id,
          source: 'local',
          sources: ['local'],
          localVersionId: l.item.id,
          createdAt: l.item.createdAt,
          sizeBytes: l.item.sizeBytes,
          ...(l.item.charCount !== undefined ? { charCount: l.item.charCount } : {}),
          ...(l.item.summaryLabel ? { summaryLabel: l.item.summaryLabel } : {}),
          isLatest: false,
          ...(l.isCurrentDisk ? { isCurrentDisk: true } : {})
        }
      })
    }
  }

  for (const c of cloudMeta) {
    if (matchedCloudIndices.has(c.index)) continue
    combined.push({
      sortTs: c.ts,
      isCurrentDisk: false,
      isBeforeEdit: false,
      revision: c.revision,
      item: {
        id: c.item.id,
        source: 'cloud',
        sources: ['cloud'],
        cloudVersionId: c.item.id,
        createdAt: c.item.createdAt,
        sizeBytes: c.item.sizeBytes,
        ...(c.item.charCount !== undefined ? { charCount: c.item.charCount } : {}),
        ...(c.item.summaryLabel ? { summaryLabel: c.item.summaryLabel } : {}),
        isLatest: false,
        ...(c.isCloudHead ? { isCloudHead: true } : {})
      }
    })
  }

  combined.sort((a, b) => {
    const aCurrent = a.isCurrentDisk ? 1 : 0
    const bCurrent = b.isCurrentDisk ? 1 : 0
    if (bCurrent !== aCurrent) return bCurrent - aCurrent

    const aSecond = Math.floor(a.sortTs / 1000)
    const bSecond = Math.floor(b.sortTs / 1000)
    if (bSecond !== aSecond) return bSecond - aSecond

    const aHead = a.item.isCloudHead ? 1 : 0
    const bHead = b.item.isCloudHead ? 1 : 0
    if (bHead !== aHead) return bHead - aHead

    const aRev = a.revision ?? -1
    const bRev = b.revision ?? -1
    if (bRev !== aRev) return bRev - aRev

    const aBefore = a.isBeforeEdit ? 1 : 0
    const bBefore = b.isBeforeEdit ? 1 : 0
    if (aBefore !== bBefore) return aBefore - bBefore

    if (b.sortTs !== a.sortTs) return b.sortTs - a.sortTs
    return b.item.sources.length - a.item.sources.length
  })

  return combined.map((entry, idx) => ({
    ...entry.item,
    isLatest: idx === 0
  }))
}
