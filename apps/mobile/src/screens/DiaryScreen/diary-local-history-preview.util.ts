import { parseJournalMarkdown, type IFileSystem } from '@baishou/core-mobile'
import { composeDiaryEditorContent, countDiaryNetWords } from '@baishou/shared'
import {
  buildCurrentSavedStatePreview,
  buildSavedDiaryFallbackDiskInfo,
  parseTimestampFromBackupFileName,
  resolveCurrentJournalDiskHashes,
  type SavedDiaryFallbackInput
} from './diary-local-history-disk.util'
import {
  CURRENT_SAVED_STATE_SNAPSHOT_ID,
  joinDiaryHistoryPosixPath,
  readSnapshotRecords,
  type MobileDiaryLocalHistoryPreview
} from './diary-local-history-storage.util'

export async function getMobileDiarySnapshotPreview(params: {
  fileSystem: IFileSystem
  baseDir: string
  vaultKey: string
  dateStr: string
  id: string
  syncRoot?: string | null
  journalFilePath?: string | null
  savedDiary?: SavedDiaryFallbackInput | null
}): Promise<MobileDiaryLocalHistoryPreview | null> {
  const dateKey = params.dateStr.split('T')[0]!

  if (params.id === CURRENT_SAVED_STATE_SNAPSHOT_ID) {
    const rawDiskInfo = await resolveCurrentJournalDiskHashes({
      fileSystem: params.fileSystem,
      journalFilePath: params.journalFilePath,
      dateKey
    })
    const diskInfo = rawDiskInfo ?? buildSavedDiaryFallbackDiskInfo(params.savedDiary, dateKey)
    return diskInfo
      ? buildCurrentSavedStatePreview({ id: CURRENT_SAVED_STATE_SNAPSHOT_ID, diskInfo })
      : null
  }

  if (params.id.startsWith('local:')) {
    const targetId = params.id.slice('local:'.length)
    const records = await readSnapshotRecords(
      params.fileSystem,
      params.baseDir,
      params.vaultKey,
      dateKey
    )
    const found = records.find((r) => r.id === targetId)
    if (!found) return null
    const editorContent = composeDiaryEditorContent(found.content, found.tags)
    return {
      id: params.id,
      source: 'local',
      createdAt: found.createdAt,
      editorContent,
      bodyContent: found.content,
      tags: found.tags,
      charCount: countDiaryNetWords(editorContent),
      weather: found.weather,
      mood: found.mood,
      isFavorite: found.isFavorite
    }
  }

  if (params.id.startsWith('backup:') && params.syncRoot) {
    const fileName = decodeURIComponent(params.id.slice('backup:'.length))
    if (fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) return null
    const filePath = joinDiaryHistoryPosixPath(
      params.syncRoot,
      '.baishou',
      'cloud-restore-backups',
      fileName
    )
    try {
      const raw = await params.fileSystem.readFile(filePath)
      const parsed = parseJournalMarkdown(raw, dateKey)
      const bodyContent = parsed ? parsed.content : raw
      const tags = parsed ? parsed.tags : []
      const editorContent = composeDiaryEditorContent(bodyContent, tags)
      return {
        id: params.id,
        source: 'local',
        createdAt: parseTimestampFromBackupFileName(fileName),
        editorContent,
        bodyContent,
        tags,
        charCount: countDiaryNetWords(editorContent),
        weather: parsed?.weather,
        mood: parsed?.mood,
        isFavorite: parsed?.isFavorite
      }
    } catch {
      return null
    }
  }

  return null
}
