import * as crypto from 'node:crypto'
import { BrowserWindow } from 'electron'
import { parseJournalMarkdown } from '@baishou/core-desktop'
import {
  composeDiaryEditorContent,
  computeDiaryMarkdownHashVariants,
  countDiaryNetWords,
  i18n,
  mergeDiaryHistoryVersions,
  normalizeDiaryPreviewMarkdown,
  normalizeMoodId,
  normalizeWeatherId,
  resolveDiaryTagsFromSources,
  type DiaryHistoryCloudMergeCandidate,
  type DiaryHistoryLocalMergeCandidate,
  type MergedDiaryHistoryTimelineItem
} from '@baishou/shared'
import {
  buildLocalSnapshotPlainHashCandidates,
  computeSemanticDiarySignature,
  computeSnapshotHashFromRawMarkdown,
  normalizeHistoryNewlines
} from '../services/diary-local-history.helper'
import type {
  ActiveLocalJournalDiskSnapshot,
  DiaryLocalHistoryListItem,
  DiaryLocalHistoryPreview
} from '../services/diary-local-history.service'

export const CURRENT_SAVED_LOCAL_SNAPSHOT_ID = 'local:current'

export interface DiaryHistoryDraftInput {
  content?: string
  weather?: string
  mood?: string
  isFavorite?: boolean
}

export interface SavedDiaryLike {
  id?: number
  date?: Date | string
  content?: string | null
  tags?: string[] | string | null
  weather?: string | null
  mood?: string | null
  location?: string | null
  isFavorite?: boolean | null
  mediaPaths?: string[] | null
  createdAt?: Date | string | null
  updatedAt?: Date | string | null
}

interface ResolvedCurrentSavedSnapshot {
  createdAt: string
  timestampMs: number
  sizeBytes: number
  charCount: number
  editorContent: string
  bodyContent: string
  tags: string[]
  weather?: string
  mood?: string
  isFavorite: boolean
  semanticSignature: string
  plainHashes: string[]
  diskPlainHash?: string
}

function parseTimestampMs(raw: Date | string | number | null | undefined): number {
  if (raw instanceof Date) {
    const ms = raw.getTime()
    return Number.isFinite(ms) ? ms : Number.NaN
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.trunc(raw) : Number.NaN
  }
  if (typeof raw === 'string' && raw.trim()) {
    const ms = Date.parse(raw)
    return Number.isFinite(ms) ? ms : Number.NaN
  }
  return Number.NaN
}

export function emitDiaryRestoredSyncEvent(
  sender: Electron.WebContents,
  entry: SavedDiaryLike | null | undefined
): void {
  const win = BrowserWindow.fromWebContents(sender)
  if (!win || !entry?.date) return
  win.webContents.send('diary:sync-event', {
    type: 'saved',
    entry: {
      id: entry.id,
      date: entry.date,
      preview: normalizeDiaryPreviewMarkdown(entry.content?.substring(0, 500) ?? ''),
      tags: resolveDiaryTagsFromSources(entry.tags ?? undefined, entry.content ?? ''),
      weather: entry.weather ?? undefined,
      mood: entry.mood ?? undefined,
      location: entry.location ?? undefined,
      isFavorite: entry.isFavorite ?? false,
      hasMedia: (entry.mediaPaths?.length ?? 0) > 0,
      updatedAt: entry.updatedAt ?? new Date()
    }
  })
}

export function resolveCurrentSavedDiarySnapshot(
  dateKey: string,
  savedDiary: SavedDiaryLike | null | undefined,
  activeDiskJournal: ActiveLocalJournalDiskSnapshot | null | undefined
): ResolvedCurrentSavedSnapshot | null {
  let bodyContent = ''
  let tags: string[] = []
  let editorContent = ''
  let weather = ''
  let mood = ''
  let isFavorite = false
  let fromSavedDiary = false

  if (savedDiary && typeof savedDiary.content === 'string') {
    const rawBody = normalizeHistoryNewlines(savedDiary.content)
    const rawTags = resolveDiaryTagsFromSources(savedDiary.tags ?? undefined, rawBody)
    const rawEditor = normalizeHistoryNewlines(composeDiaryEditorContent(rawBody, rawTags))
    if (/\S/.test(rawEditor)) {
      bodyContent = rawBody
      tags = rawTags
      editorContent = rawEditor
      weather = normalizeWeatherId(savedDiary.weather || '') || ''
      mood = normalizeMoodId(savedDiary.mood || '') || ''
      isFavorite = Boolean(savedDiary.isFavorite)
      fromSavedDiary = true
    }
  }

  if (!fromSavedDiary && activeDiskJournal?.rawMarkdown) {
    const parsed = parseJournalMarkdown(activeDiskJournal.rawMarkdown, dateKey)
    const rawBody = normalizeHistoryNewlines(
      parsed ? parsed.content : activeDiskJournal.rawMarkdown
    )
    const rawTags = parsed ? parsed.tags : []
    const rawEditor = normalizeHistoryNewlines(composeDiaryEditorContent(rawBody, rawTags))
    if (/\S/.test(rawEditor)) {
      bodyContent = rawBody
      tags = rawTags
      editorContent = rawEditor
      weather = normalizeWeatherId(parsed?.weather || '') || ''
      mood = normalizeMoodId(parsed?.mood || '') || ''
      isFavorite = Boolean(parsed?.isFavorite)
    }
  }

  if (!editorContent || !/\S/.test(editorContent)) return null

  const semanticSignature = computeSemanticDiarySignature({
    editorContent,
    tags,
    weather,
    mood,
    isFavorite
  })

  const diskSemanticSig = activeDiskJournal?.rawMarkdown
    ? computeSnapshotHashFromRawMarkdown(activeDiskJournal.rawMarkdown, dateKey)
    : null
  const diskMatchesCurrent = Boolean(
    activeDiskJournal?.rawMarkdown && (!fromSavedDiary || diskSemanticSig === semanticSignature)
  )
  const diskHashes =
    diskMatchesCurrent && activeDiskJournal?.rawMarkdown
      ? computeDiaryMarkdownHashVariants(activeDiskJournal.rawMarkdown)
      : []
  const diskPlainHash =
    diskMatchesCurrent && activeDiskJournal?.rawMarkdown
      ? crypto.createHash('md5').update(activeDiskJournal.rawMarkdown, 'utf8').digest('hex')
      : undefined

  const plainHashes = buildLocalSnapshotPlainHashCandidates({
    date: dateKey,
    content: bodyContent,
    tags,
    weather: weather || undefined,
    mood: mood || undefined,
    isFavorite,
    plainHashes: diskHashes
  })

  const updatedMs = parseTimestampMs(savedDiary?.updatedAt)
  const diskMs = parseTimestampMs(activeDiskJournal?.mtimeMs)
  const createdMs = parseTimestampMs(savedDiary?.createdAt)
  const baseTsMs = Number.isFinite(updatedMs)
    ? updatedMs
    : Number.isFinite(diskMs)
      ? diskMs
      : Number.isFinite(createdMs)
        ? createdMs
        : Date.now()

  return {
    createdAt: new Date(baseTsMs).toISOString(),
    timestampMs: baseTsMs,
    sizeBytes:
      diskMatchesCurrent && activeDiskJournal?.rawMarkdown
        ? Buffer.byteLength(activeDiskJournal.rawMarkdown, 'utf8')
        : Buffer.byteLength(editorContent, 'utf8'),
    charCount: countDiaryNetWords(editorContent),
    editorContent,
    bodyContent,
    tags,
    weather: weather || undefined,
    mood: mood || undefined,
    isFavorite,
    semanticSignature,
    plainHashes,
    diskPlainHash
  }
}

export function buildCurrentSavedPreview(
  dateKey: string,
  versionId: string,
  savedDiary: SavedDiaryLike | null | undefined,
  activeDiskJournal: ActiveLocalJournalDiskSnapshot | null | undefined
): DiaryLocalHistoryPreview | null {
  const snap = resolveCurrentSavedDiarySnapshot(dateKey, savedDiary, activeDiskJournal)
  if (!snap) return null
  return {
    id: versionId || CURRENT_SAVED_LOCAL_SNAPSHOT_ID,
    source: 'local',
    createdAt: snap.createdAt,
    editorContent: snap.editorContent,
    bodyContent: snap.bodyContent,
    tags: snap.tags,
    charCount: snap.charCount,
    weather: snap.weather,
    mood: snap.mood,
    isFavorite: snap.isFavorite
  }
}

export function buildMergedTimelineWithCurrentSavedSnapshot(params: {
  dateKey: string
  localItems: readonly DiaryLocalHistoryListItem[]
  cloudCandidates: readonly DiaryHistoryCloudMergeCandidate[]
  savedDiary: SavedDiaryLike | null | undefined
  activeDiskJournal: ActiveLocalJournalDiskSnapshot | null | undefined
  maxSnapshots?: number
}): MergedDiaryHistoryTimelineItem[] {
  const { dateKey, localItems, cloudCandidates, savedDiary, activeDiskJournal, maxSnapshots } =
    params

  const currentSnap = resolveCurrentSavedDiarySnapshot(dateKey, savedDiary, activeDiskJournal)
  const effectiveLocalItems = currentSnap
    ? localItems.filter(
        (item) =>
          !(
            item.reason === 'legacy' &&
            item.semanticSignature &&
            item.semanticSignature === currentSnap.semanticSignature
          )
      )
    : localItems

  const localCandidates: DiaryHistoryLocalMergeCandidate[] = effectiveLocalItems.map((item) => ({
    id: item.id,
    createdAt: item.createdAt,
    sizeBytes: item.sizeBytes,
    charCount: item.charCount,
    summaryLabel: item.summaryLabel,
    reason: item.reason,
    plainHashes: item.plainHashes,
    diskPlainHash: item.diskPlainHash,
    timestampMs: item.timestampMs
  }))

  let currentDiskCandidateIdx = -1

  if (currentSnap) {
    const normCurrentDiskHash = currentSnap.diskPlainHash?.trim().toLowerCase() ?? null
    const matchesNoConflict = (item: DiaryLocalHistoryListItem): boolean => {
      const itemDiskHash = item.diskPlainHash?.trim().toLowerCase() ?? null
      if (itemDiskHash && normCurrentDiskHash && itemDiskHash !== normCurrentDiskHash) {
        return false
      }
      return true
    }

    if (normCurrentDiskHash) {
      currentDiskCandidateIdx = effectiveLocalItems.findIndex(
        (item) =>
          item.reason !== 'before-edit' &&
          item.diskPlainHash?.trim().toLowerCase() === normCurrentDiskHash
      )
      if (currentDiskCandidateIdx < 0) {
        currentDiskCandidateIdx = effectiveLocalItems.findIndex(
          (item) => item.diskPlainHash?.trim().toLowerCase() === normCurrentDiskHash
        )
      }
    }

    if (currentDiskCandidateIdx < 0) {
      currentDiskCandidateIdx = effectiveLocalItems.findIndex(
        (item) =>
          item.reason !== 'before-edit' &&
          item.semanticSignature === currentSnap.semanticSignature &&
          matchesNoConflict(item)
      )
    }

    if (currentDiskCandidateIdx < 0 && !normCurrentDiskHash) {
      currentDiskCandidateIdx = effectiveLocalItems.findIndex(
        (item) =>
          item.semanticSignature === currentSnap.semanticSignature && matchesNoConflict(item)
      )
    }

    if (currentDiskCandidateIdx >= 0) {
      const target = localCandidates[currentDiskCandidateIdx]!
      target.isCurrentDisk = true
      target.plainHashes = Array.from(
        new Set([...(target.plainHashes ?? []), ...currentSnap.plainHashes])
      )
      if (currentSnap.diskPlainHash && !target.diskPlainHash) {
        target.diskPlainHash = currentSnap.diskPlainHash
      }
      if (currentSnap.sizeBytes > target.sizeBytes) {
        target.sizeBytes = currentSnap.sizeBytes
      }
    } else {
      let maxExistingTs = 0
      for (const l of localCandidates) {
        const ts = parseTimestampMs(l.timestampMs ?? l.createdAt)
        if (Number.isFinite(ts) && ts > maxExistingTs) maxExistingTs = ts
      }
      for (const c of cloudCandidates) {
        const ts = parseTimestampMs(c.clientMtimeMs ?? c.createdAt)
        if (Number.isFinite(ts) && ts > maxExistingTs) maxExistingTs = ts
      }
      const syntheticTsMs = Math.max(
        currentSnap.timestampMs,
        maxExistingTs > 0 ? maxExistingTs + 1 : currentSnap.timestampMs
      )
      localCandidates.unshift({
        id: CURRENT_SAVED_LOCAL_SNAPSHOT_ID,
        createdAt: currentSnap.createdAt,
        sizeBytes: currentSnap.sizeBytes,
        charCount: currentSnap.charCount,
        summaryLabel: i18n.t('diary.history_reason_current', '当前已保存状态'),
        reason: 'save',
        plainHashes: currentSnap.plainHashes,
        ...(currentSnap.diskPlainHash ? { diskPlainHash: currentSnap.diskPlainHash } : {}),
        timestampMs: syntheticTsMs,
        isCurrentDisk: true
      })
      if (
        typeof maxSnapshots === 'number' &&
        Number.isInteger(maxSnapshots) &&
        maxSnapshots >= 1 &&
        localCandidates.length > maxSnapshots
      ) {
        localCandidates.length = maxSnapshots
      }
    }
  }

  return mergeDiaryHistoryVersions(localCandidates, cloudCandidates)
}
