import { parseJournalMarkdown, type IFileSystem } from '@baishou/core-mobile'
import {
  composeDiaryEditorContent,
  computeDiaryMarkdownHashVariants,
  countDiaryNetWords,
  DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS,
  md5HexCrossPlatform,
  normalizeDiaryHistoryMaxSnapshots,
  normalizeMoodId,
  normalizeWeatherId
} from '@baishou/shared'
import {
  computeSnapshotContentHash,
  normalizeNewlines,
  utf8ByteLength
} from './diary-local-history-disk.util'
import { readSnapshotRecords, writeSnapshotRecords } from './diary-local-history-storage.util'

/**
 * 将从白守云拉取/解密到的历史快照回填缓存进移动端本机历史存储（受 `maxSnapshots` 限制）。
 */
export async function cacheMobileCloudSnapshots(params: {
  fileSystem: IFileSystem
  baseDir: string
  vaultKey: string
  dateStr: string
  maxSnapshots?: number
  items: ReadonlyArray<{
    rawMarkdown: string
    createdAt: string
    clientMtimeMs?: number | null
    cloudPlainHash?: string | null
  }>
}): Promise<number> {
  const dateKey = params.dateStr.split('T')[0]!
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || params.items.length === 0) return 0

  const maxCount = normalizeDiaryHistoryMaxSnapshots(
    params.maxSnapshots ?? DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS
  )
  const records = await readSnapshotRecords(
    params.fileSystem,
    params.baseDir,
    params.vaultKey,
    dateKey
  )
  const nextRecords = [...records]
  let changedCount = 0

  for (const item of params.items) {
    const rawMarkdown = item.rawMarkdown
    if (!rawMarkdown || !/\S/.test(rawMarkdown)) continue

    const parsed = parseJournalMarkdown(rawMarkdown, dateKey)
    const bodyContent = normalizeNewlines(parsed ? parsed.content : rawMarkdown)
    const tags = parsed ? parsed.tags : []
    const editorContent = normalizeNewlines(composeDiaryEditorContent(bodyContent, tags))
    if (!/\S/.test(editorContent)) continue

    const weather = normalizeWeatherId(parsed?.weather || '') || ''
    const mood = normalizeMoodId(parsed?.mood || '') || ''
    const isFavorite = Boolean(parsed?.isFavorite)
    const charCount = countDiaryNetWords(editorContent)
    const sizeBytes = utf8ByteLength(rawMarkdown)
    const contentHash = computeSnapshotContentHash({ editorContent, weather, mood, isFavorite })
    const diskPlainHash = md5HexCrossPlatform(new TextEncoder().encode(rawMarkdown)).toLowerCase()
    const plainHashSet = new Set<string>(computeDiaryMarkdownHashVariants(rawMarkdown))
    const normalizedCloudHash = item.cloudPlainHash?.trim().toLowerCase()
    if (normalizedCloudHash) plainHashSet.add(normalizedCloudHash)
    const plainHashes = Array.from(plainHashSet)

    const mtimeMs =
      typeof item.clientMtimeMs === 'number' && Number.isFinite(item.clientMtimeMs)
        ? Math.trunc(item.clientMtimeMs)
        : undefined
    const parsedCreated = Date.parse(item.createdAt)
    const tsMs = mtimeMs ?? (Number.isFinite(parsedCreated) ? parsedCreated : Date.now())
    const isoCreated = new Date(tsMs).toISOString()

    const exactDiskIdx = nextRecords.findIndex(
      (r) =>
        (r.diskPlainHash && r.diskPlainHash.toLowerCase() === diskPlainHash) ||
        (normalizedCloudHash &&
          r.diskPlainHash &&
          r.diskPlainHash.toLowerCase() === normalizedCloudHash)
    )
    if (exactDiskIdx >= 0) {
      const existing = nextRecords[exactDiskIdx]!
      const existingSet = new Set((existing.plainHashes ?? []).map((h) => h.toLowerCase()))
      const needsHashUpdate = plainHashes.some((h) => !existingSet.has(h.toLowerCase()))
      const needsSizeUpdate = existing.sizeBytes !== sizeBytes
      const needsMtimeUpdate = mtimeMs !== undefined && existing.fileMtimeMs === undefined
      if (needsHashUpdate || needsSizeUpdate || needsMtimeUpdate) {
        nextRecords[exactDiskIdx] = {
          ...existing,
          plainHashes: Array.from(new Set([...(existing.plainHashes ?? []), ...plainHashes])),
          sizeBytes,
          ...(mtimeMs !== undefined && existing.fileMtimeMs === undefined
            ? { fileMtimeMs: mtimeMs }
            : {})
        }
        changedCount += 1
      }
      continue
    }

    const legacyMatchIdx = nextRecords.findIndex((r) => {
      if (r.diskPlainHash) return false
      if (r.contentHash !== contentHash) return false
      const existingTs = r.fileMtimeMs ?? Date.parse(r.createdAt)
      return Number.isFinite(existingTs) && Math.abs(existingTs - tsMs) <= 5_000
    })
    if (legacyMatchIdx >= 0) {
      const existing = nextRecords[legacyMatchIdx]!
      nextRecords[legacyMatchIdx] = {
        ...existing,
        diskPlainHash,
        plainHashes: Array.from(new Set([...(existing.plainHashes ?? []), ...plainHashes])),
        sizeBytes,
        ...(mtimeMs !== undefined && existing.fileMtimeMs === undefined
          ? { fileMtimeMs: mtimeMs }
          : {})
      }
      changedCount += 1
      continue
    }

    nextRecords.push({
      id: `${tsMs}-${diskPlainHash.slice(0, 8)}`,
      date: dateKey,
      createdAt: isoCreated,
      reason: 'cloud-sync',
      content: bodyContent,
      tags,
      ...(weather ? { weather } : {}),
      ...(mood ? { mood } : {}),
      ...(isFavorite ? { isFavorite } : {}),
      sizeBytes,
      charCount,
      contentHash,
      plainHashes,
      diskPlainHash,
      ...(mtimeMs !== undefined ? { fileMtimeMs: mtimeMs } : {})
    })
    changedCount += 1
  }

  if (changedCount === 0) return 0

  nextRecords.sort((a, b) => {
    const aTs = a.fileMtimeMs ?? Date.parse(a.createdAt)
    const bTs = b.fileMtimeMs ?? Date.parse(b.createdAt)
    return (Number.isFinite(bTs) ? bTs : 0) - (Number.isFinite(aTs) ? aTs : 0)
  })

  await writeSnapshotRecords(
    params.fileSystem,
    params.baseDir,
    params.vaultKey,
    dateKey,
    nextRecords.slice(0, maxCount)
  )
  return changedCount
}
