import type { IFileSystem } from '@baishou/core-mobile'
import {
  composeDiaryEditorContent,
  countDiaryNetWords,
  DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS,
  i18n,
  normalizeDiaryHistoryMaxSnapshots,
  normalizeMoodId,
  normalizeWeatherId,
  resolveDiaryTagsFromSources
} from '@baishou/shared'
import {
  buildCurrentSavedStateHistoryItem,
  buildMobileSnapshotPlainHashCandidates,
  buildSavedDiaryFallbackDiskInfo,
  computeSemanticDiarySignature,
  computeSnapshotContentHash,
  normalizeNewlines,
  readCloudRestoreBackupFiles,
  resolveCurrentJournalDiskHashes,
  utf8ByteLength,
  type SavedDiaryFallbackInput
} from './diary-local-history-disk.util'
import {
  CURRENT_SAVED_STATE_SNAPSHOT_ID,
  getSnapshotFilePath,
  getSnapshotVaultDirPath,
  joinDiaryHistoryPosixPath,
  readSnapshotRecords,
  writeSnapshotRecords,
  type MobileDiaryLocalHistoryListItem,
  type MobileDiaryLocalHistoryPreview,
  type MobileLocalDiarySnapshotRecord,
  type MobileLocalSnapshotReason
} from './diary-local-history-storage.util'

export type { SavedDiaryFallbackInput } from './diary-local-history-disk.util'
export {
  CURRENT_SAVED_STATE_SNAPSHOT_ID,
  getSnapshotFilePath,
  getSnapshotVaultDirPath,
  joinDiaryHistoryPosixPath,
  readSnapshotRecords,
  writeSnapshotRecords,
  type MobileDiaryLocalHistoryListItem,
  type MobileDiaryLocalHistoryPreview,
  type MobileLocalDiarySnapshotRecord,
  type MobileLocalSnapshotReason
}
export { getMobileDiarySnapshotPreview } from './diary-local-history-preview.util'
export { cacheMobileCloudSnapshots } from './diary-local-history-cloud-cache.util'

const BURST_COALESCE_WINDOW_MS = 30_000
const BURST_COALESCE_MAX_CHAR_DELTA = 20

function reasonToLabel(reason: MobileLocalSnapshotReason): string {
  if (reason === 'sync-conflict') {
    return i18n.t('diary.history_reason_sync_conflict', '同步冲突覆盖前备份')
  }
  if (reason === 'before-restore') {
    return i18n.t('diary.history_reason_before_restore', '版本恢复前保护备份')
  }
  if (reason === 'before-delete') {
    return i18n.t('diary.history_reason_before_delete', '删除前保护快照')
  }
  if (reason === 'before-edit') {
    return i18n.t('diary.history_reason_before_edit', '打开编辑前快照')
  }
  if (reason === 'cloud-sync') {
    return i18n.t('diary.history_reason_cloud_sync', '云端同步快照')
  }
  return i18n.t('diary.history_reason_save', '保存前快照')
}

export async function captureMobileDiarySnapshot(params: {
  fileSystem: IFileSystem
  baseDir: string
  vaultKey: string
  dateStr: string
  content: string
  tags?: string[] | string | null
  weather?: string | null
  mood?: string | null
  isFavorite?: boolean | null
  reason: MobileLocalSnapshotReason
  createdAt?: Date
  maxSnapshots?: number
  journalFilePath?: string | null
}): Promise<MobileLocalDiarySnapshotRecord | null> {
  const dateKey = params.dateStr.split('T')[0]!
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null

  const bodyContent = normalizeNewlines(params.content ?? '')
  const tags = resolveDiaryTagsFromSources(params.tags ?? undefined, bodyContent)
  const editorContent = normalizeNewlines(composeDiaryEditorContent(bodyContent, tags))
  if (!/\S/.test(editorContent)) return null

  const weather = normalizeWeatherId(params.weather || '') || ''
  const mood = normalizeMoodId(params.mood || '') || ''
  const isFavorite = Boolean(params.isFavorite)
  const contentHash = computeSnapshotContentHash({ editorContent, weather, mood, isFavorite })
  const semanticSig = computeSemanticDiarySignature({
    editorContent,
    tags,
    weather,
    mood,
    isFavorite
  })

  const [records, diskSnap] = await Promise.all([
    readSnapshotRecords(params.fileSystem, params.baseDir, params.vaultKey, dateKey),
    resolveCurrentJournalDiskHashes({
      fileSystem: params.fileSystem,
      journalFilePath: params.journalFilePath,
      dateKey
    })
  ])
  const diskMatchesSemantic = Boolean(diskSnap && diskSnap.semanticSignature === semanticSig)
  const diskPlainHashes = diskMatchesSemantic && diskSnap ? diskSnap.plainHashes : []
  const diskPlainHash = diskMatchesSemantic && diskSnap ? diskSnap.diskPlainHash : undefined
  const fileMtimeMs =
    diskMatchesSemantic && diskSnap?.mtimeMs !== null && diskSnap?.mtimeMs !== undefined
      ? diskSnap.mtimeMs
      : undefined
  const plainHashes = buildMobileSnapshotPlainHashCandidates({
    date: dateKey,
    content: bodyContent,
    tags,
    weather,
    mood,
    isFavorite,
    existingPlainHashes: diskPlainHashes
  })

  const latest = records[0]
  const hasNewDiskRevision = Boolean(
    diskPlainHash &&
    latest?.diskPlainHash &&
    diskPlainHash.toLowerCase() !== latest.diskPlainHash.toLowerCase()
  )
  if (latest && latest.contentHash === contentHash && !hasNewDiskRevision) {
    if (diskPlainHashes.length > 0 || (diskPlainHash && !latest.diskPlainHash)) {
      const mergedHashes = buildMobileSnapshotPlainHashCandidates({
        date: dateKey,
        content: bodyContent,
        tags,
        weather,
        mood,
        isFavorite,
        existingPlainHashes: [...(latest.plainHashes ?? []), ...diskPlainHashes]
      })
      const needsUpdate =
        mergedHashes.length > (latest.plainHashes?.length ?? 0) ||
        Boolean(diskPlainHash && !latest.diskPlainHash)
      if (needsUpdate) {
        const updatedLatest: MobileLocalDiarySnapshotRecord = {
          ...latest,
          plainHashes: mergedHashes,
          ...(diskPlainHash && !latest.diskPlainHash ? { diskPlainHash } : {}),
          ...(fileMtimeMs !== undefined && latest.fileMtimeMs === undefined ? { fileMtimeMs } : {}),
          ...(diskMatchesSemantic && diskSnap ? { sizeBytes: diskSnap.sizeBytes } : {})
        }
        await writeSnapshotRecords(params.fileSystem, params.baseDir, params.vaultKey, dateKey, [
          updatedLatest,
          ...records.slice(1)
        ])
        return updatedLatest
      }
    }
    return null
  }

  const now = params.createdAt ?? new Date()
  const charCount = countDiaryNetWords(editorContent)
  const sizeBytes =
    diskMatchesSemantic && diskSnap ? diskSnap.sizeBytes : utf8ByteLength(editorContent)
  const nextRecord: MobileLocalDiarySnapshotRecord = {
    id: `${now.getTime()}-${contentHash.slice(0, 8)}`,
    date: dateKey,
    createdAt: now.toISOString(),
    reason: params.reason,
    content: bodyContent,
    tags,
    ...(weather ? { weather } : {}),
    ...(mood ? { mood } : {}),
    ...(isFavorite ? { isFavorite } : {}),
    sizeBytes,
    charCount,
    contentHash,
    ...(plainHashes.length > 0 ? { plainHashes } : {}),
    ...(diskPlainHash ? { diskPlainHash } : {}),
    ...(fileMtimeMs !== undefined ? { fileMtimeMs } : {})
  }

  const sameMetadataAsLatest =
    latest &&
    (latest.weather ?? '') === weather &&
    (latest.mood ?? '') === mood &&
    Boolean(latest.isFavorite) === isFavorite &&
    (latest.tags ?? []).join('\0') === tags.join('\0')

  let nextRecords: MobileLocalDiarySnapshotRecord[]
  if (
    latest &&
    params.reason === 'save' &&
    latest.reason === 'save' &&
    sameMetadataAsLatest &&
    !hasNewDiskRevision &&
    Math.abs(now.getTime() - Date.parse(latest.createdAt)) < BURST_COALESCE_WINDOW_MS &&
    Math.abs(
      charCount - countDiaryNetWords(composeDiaryEditorContent(latest.content, latest.tags))
    ) < BURST_COALESCE_MAX_CHAR_DELTA
  ) {
    nextRecords = [nextRecord, ...records.slice(1)]
  } else {
    nextRecords = [nextRecord, ...records]
  }

  const maxCount = normalizeDiaryHistoryMaxSnapshots(
    params.maxSnapshots ?? DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS
  )
  await writeSnapshotRecords(
    params.fileSystem,
    params.baseDir,
    params.vaultKey,
    dateKey,
    nextRecords.slice(0, maxCount)
  )
  return nextRecord
}

export async function listMobileDiarySnapshots(params: {
  fileSystem: IFileSystem
  baseDir: string
  vaultKey: string
  dateStr: string
  syncRoot?: string | null
  journalFilePath?: string | null
  savedDiary?: SavedDiaryFallbackInput | null
  maxSnapshots?: number
}): Promise<MobileDiaryLocalHistoryListItem[]> {
  const dateKey = params.dateStr.split('T')[0]!
  const [records, rawDiskInfo] = await Promise.all([
    readSnapshotRecords(params.fileSystem, params.baseDir, params.vaultKey, dateKey),
    resolveCurrentJournalDiskHashes({
      fileSystem: params.fileSystem,
      journalFilePath: params.journalFilePath,
      dateKey
    })
  ])
  const diskInfo = rawDiskInfo ?? buildSavedDiaryFallbackDiskInfo(params.savedDiary, dateKey)
  const seenHashes = new Set<string>()
  const seenSemanticSigs = new Set<string>()
  const items: MobileDiaryLocalHistoryListItem[] = []
  let hasCurrentDiskMatch = false

  const normalizedActiveDiskHash = diskInfo?.diskPlainHash?.trim().toLowerCase() ?? null
  const preparedRecords = records.map((r) => {
    const recordEditorContent = composeDiaryEditorContent(r.content, r.tags)
    const recordSemanticSig = computeSemanticDiarySignature({
      editorContent: recordEditorContent,
      tags: r.tags,
      weather: normalizeWeatherId(r.weather || '') || '',
      mood: normalizeMoodId(r.mood || '') || '',
      isFavorite: Boolean(r.isFavorite)
    })
    const ownPlainHashes = buildMobileSnapshotPlainHashCandidates({
      date: r.date || dateKey,
      content: r.content,
      tags: r.tags,
      weather: r.weather,
      mood: r.mood,
      isFavorite: r.isFavorite,
      existingPlainHashes: r.plainHashes
    })
    const normalizedRecordDiskHash = r.diskPlainHash?.trim().toLowerCase() ?? null
    const hasDiskConflict = Boolean(
      normalizedRecordDiskHash &&
      normalizedActiveDiskHash &&
      normalizedRecordDiskHash !== normalizedActiveDiskHash
    )
    const exactDiskMatch = Boolean(
      normalizedActiveDiskHash &&
      (normalizedRecordDiskHash === normalizedActiveDiskHash ||
        (r.reason === 'before-edit' &&
          !normalizedRecordDiskHash &&
          ownPlainHashes.includes(normalizedActiveDiskHash)))
    )
    const semanticMatch = Boolean(
      diskInfo &&
      !hasDiskConflict &&
      r.reason !== 'before-edit' &&
      (r.contentHash === diskInfo.contentHash || recordSemanticSig === diskInfo.semanticSignature)
    )
    return {
      r,
      recordEditorContent,
      recordSemanticSig,
      ownPlainHashes,
      exactDiskMatch,
      semanticMatch
    }
  })

  let currentWinnerIdx = preparedRecords.findIndex(
    (entry) => entry.exactDiskMatch && entry.r.reason !== 'before-edit'
  )
  if (currentWinnerIdx < 0) {
    currentWinnerIdx = preparedRecords.findIndex((entry) => entry.exactDiskMatch)
  }
  if (currentWinnerIdx < 0) {
    currentWinnerIdx = preparedRecords.findIndex((entry) => entry.semanticMatch)
  }

  for (let idx = 0; idx < preparedRecords.length; idx += 1) {
    const { r, recordEditorContent, recordSemanticSig, ownPlainHashes } = preparedRecords[idx]!
    seenHashes.add(r.contentHash)
    seenSemanticSigs.add(recordSemanticSig)
    const matchesDisk = Boolean(diskInfo && idx === currentWinnerIdx)
    if (matchesDisk) hasCurrentDiskMatch = true
    const recordPlainHashes =
      matchesDisk && diskInfo
        ? buildMobileSnapshotPlainHashCandidates({
            date: r.date || dateKey,
            content: r.content,
            tags: r.tags,
            weather: r.weather,
            mood: r.mood,
            isFavorite: r.isFavorite,
            existingPlainHashes: [...ownPlainHashes, ...diskInfo.plainHashes]
          })
        : ownPlainHashes
    const diskPlainHash =
      r.diskPlainHash ?? (matchesDisk && diskInfo ? diskInfo.diskPlainHash : undefined)
    const parsedCreated = Date.parse(r.createdAt)
    const timestampMs =
      r.fileMtimeMs ??
      (matchesDisk && diskInfo?.mtimeMs !== null && diskInfo?.mtimeMs !== undefined
        ? diskInfo.mtimeMs
        : Number.isFinite(parsedCreated)
          ? parsedCreated
          : undefined)
    const sizeBytes =
      matchesDisk && diskInfo ? Math.max(r.sizeBytes, diskInfo.sizeBytes) : r.sizeBytes
    items.push({
      id: `local:${r.id}`,
      source: 'local',
      createdAt: r.createdAt,
      sizeBytes,
      charCount: countDiaryNetWords(recordEditorContent),
      summaryLabel: reasonToLabel(r.reason),
      contentHash: r.contentHash,
      reason: r.reason,
      plainHashes: recordPlainHashes,
      ...(diskPlainHash ? { diskPlainHash } : {}),
      ...(timestampMs !== undefined ? { timestampMs } : {}),
      ...(matchesDisk ? { isCurrentDisk: true } : {})
    })
  }

  const backups = await readCloudRestoreBackupFiles({
    fileSystem: params.fileSystem,
    syncRoot: params.syncRoot ?? null,
    dateKey
  })
  for (const bak of backups) {
    if (seenHashes.has(bak.contentHash) || seenSemanticSigs.has(bak.semanticSignature)) continue
    const matchesBakDisk = Boolean(
      diskInfo &&
      (bak.contentHash === diskInfo.contentHash ||
        bak.semanticSignature === diskInfo.semanticSignature)
    )
    if (matchesBakDisk) continue
    seenHashes.add(bak.contentHash)
    seenSemanticSigs.add(bak.semanticSignature)
    items.push({
      id: bak.id,
      source: 'local',
      createdAt: bak.createdAt,
      sizeBytes: bak.sizeBytes,
      charCount: bak.charCount,
      summaryLabel: bak.summaryLabel,
      contentHash: bak.contentHash,
      plainHashes: bak.plainHashes,
      diskPlainHash: bak.diskPlainHash
    })
  }

  if (diskInfo && !hasCurrentDiskMatch) {
    items.push(
      buildCurrentSavedStateHistoryItem({
        id: CURRENT_SAVED_STATE_SNAPSHOT_ID,
        diskInfo,
        existingItems: items
      })
    )
  }

  items.sort((a, b) => {
    if (Boolean(a.isCurrentDisk) !== Boolean(b.isCurrentDisk)) {
      return a.isCurrentDisk ? -1 : 1
    }
    return Date.parse(b.createdAt) - Date.parse(a.createdAt)
  })
  if (typeof params.maxSnapshots === 'number' && Number.isInteger(params.maxSnapshots)) {
    const cap = normalizeDiaryHistoryMaxSnapshots(params.maxSnapshots)
    return items.slice(0, cap)
  }
  return items
}
