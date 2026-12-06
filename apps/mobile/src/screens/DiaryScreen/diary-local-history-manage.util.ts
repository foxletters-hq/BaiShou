import {
  resolveJournalFilePath,
  sanitizeVaultDirectoryName,
  type IFileSystem,
  type IStoragePathService
} from '@baishou/core-mobile'
import {
  composeDiaryEditorContent,
  DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS,
  DIARY_HISTORY_MAX_SNAPSHOTS_PENDING_SYNC_KEY,
  DIARY_HISTORY_MAX_SNAPSHOTS_STORAGE_KEY,
  formatLocalDate,
  normalizeDiaryHistoryMaxSnapshots,
  normalizeMoodId,
  normalizeWeatherId,
  persistDiaryTagsInBody,
  type LocalDiaryHistoryScanItem
} from '@baishou/shared'
import {
  computeSemanticDiarySignature,
  parseTimestampFromBackupFileName,
  readCloudRestoreBackupFiles
} from './diary-local-history-disk.util'
import {
  captureMobileDiarySnapshot,
  CURRENT_SAVED_STATE_SNAPSHOT_ID,
  getSnapshotFilePath,
  getSnapshotVaultDirPath,
  joinDiaryHistoryPosixPath,
  readSnapshotRecords,
  writeSnapshotRecords
} from './diary-local-history.util'

export interface DiaryHistoryPreferenceStorage {
  getItem: (key: string) => Promise<string | null>
  setItem: (key: string, value: string) => Promise<void>
  removeItem?: (key: string) => Promise<void>
}

export async function readDiaryHistoryMaxSnapshotsPreference(
  storage: DiaryHistoryPreferenceStorage
): Promise<number> {
  try {
    const raw = await storage.getItem(DIARY_HISTORY_MAX_SNAPSHOTS_STORAGE_KEY)
    if (raw === null || raw === undefined || raw.trim() === '') {
      return DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS
    }
    return normalizeDiaryHistoryMaxSnapshots(raw)
  } catch {
    return DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS
  }
}

export async function writeDiaryHistoryMaxSnapshotsPreference(
  storage: DiaryHistoryPreferenceStorage,
  nextMax: unknown
): Promise<number> {
  const normalized = normalizeDiaryHistoryMaxSnapshots(nextMax)
  await storage.setItem(DIARY_HISTORY_MAX_SNAPSHOTS_STORAGE_KEY, String(normalized))
  return normalized
}

export async function readDiaryHistoryPendingCloudSync(
  storage: DiaryHistoryPreferenceStorage
): Promise<boolean> {
  try {
    return (await storage.getItem(DIARY_HISTORY_MAX_SNAPSHOTS_PENDING_SYNC_KEY)) === '1'
  } catch {
    return false
  }
}

export async function writeDiaryHistoryPendingCloudSync(
  storage: DiaryHistoryPreferenceStorage,
  pending: boolean
): Promise<void> {
  try {
    if (pending) {
      await storage.setItem(DIARY_HISTORY_MAX_SNAPSHOTS_PENDING_SYNC_KEY, '1')
    } else if (typeof storage.removeItem === 'function') {
      await storage.removeItem(DIARY_HISTORY_MAX_SNAPSHOTS_PENDING_SYNC_KEY)
    } else {
      await storage.setItem(DIARY_HISTORY_MAX_SNAPSHOTS_PENDING_SYNC_KEY, '0')
    }
  } catch {
    // ignore preference persistence failure
  }
}

async function pruneSingleMobileVaultSnapshots(params: {
  fileSystem: IFileSystem
  baseDir: string
  vaultKey: string
  limit: number
}): Promise<number> {
  const vaultDir = getSnapshotVaultDirPath(params.baseDir, params.vaultKey)
  if (!(await params.fileSystem.exists(vaultDir))) return 0
  let entries: string[]
  try {
    entries = await params.fileSystem.readdir(vaultDir)
  } catch {
    return 0
  }
  let prunedCount = 0
  for (const name of entries) {
    if (!name.endsWith('.json')) continue
    const dateKey = name.slice(0, -'.json'.length)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue
    const records = await readSnapshotRecords(
      params.fileSystem,
      params.baseDir,
      params.vaultKey,
      dateKey
    )
    if (records.length > params.limit) {
      const trimmed = records.slice(0, params.limit)
      prunedCount += records.length - trimmed.length
      await writeSnapshotRecords(
        params.fileSystem,
        params.baseDir,
        params.vaultKey,
        dateKey,
        trimmed
      )
    }
  }
  return prunedCount
}

async function pruneMobileRestoreBackupsToLimit(params: {
  fileSystem: IFileSystem
  syncRoot: string
  limit: number
}): Promise<number> {
  const bakDir = joinDiaryHistoryPosixPath(params.syncRoot, '.baishou', 'cloud-restore-backups')
  try {
    if (!(await params.fileSystem.exists(bakDir))) return 0
    const names = await params.fileSystem.readdir(bakDir)
    const keepLegacy = Math.max(0, params.limit - 1)
    const groupedByDate = new Map<string, Array<{ name: string; tsMs: number }>>()
    for (const name of names) {
      const match = /(\d{4}-\d{2}-\d{2})\.md$/i.exec(name)
      if (!match?.[1]) continue
      const tsMs = Date.parse(parseTimestampFromBackupFileName(name))
      const list = groupedByDate.get(match[1]) ?? []
      list.push({ name, tsMs: Number.isFinite(tsMs) ? tsMs : 0 })
      groupedByDate.set(match[1], list)
    }
    let prunedCount = 0
    for (const [, list] of groupedByDate) {
      if (list.length <= keepLegacy) continue
      list.sort((a, b) => b.tsMs - a.tsMs)
      for (const excess of list.slice(keepLegacy)) {
        const filePath = joinDiaryHistoryPosixPath(bakDir, excess.name)
        const removed = await params.fileSystem
          .unlink(filePath)
          .then(() => true)
          .catch(() => false)
        if (removed) prunedCount += 1
      }
    }
    return prunedCount
  } catch {
    return 0
  }
}

/**
 * 当用户调低历史快照保留上限时，立即裁剪本机 `diary_history`（支持全小窝）及 `.baishou/cloud-restore-backups` 中超出上限的最旧快照。
 */
export async function pruneMobileVaultSnapshotsToLimit(params: {
  fileSystem: IFileSystem
  baseDir: string
  vaultKey: string
  maxSnapshots: number
  pruneAllVaults?: boolean
  syncRoot?: string | null
}): Promise<{ prunedCount: number }> {
  const limit = normalizeDiaryHistoryMaxSnapshots(params.maxSnapshots)
  let prunedCount = 0
  try {
    if (params.pruneAllVaults) {
      const rootDir = joinDiaryHistoryPosixPath(params.baseDir, 'diary_history')
      const uniqueVaultKeys = new Set<string>()
      if (params.vaultKey) uniqueVaultKeys.add(params.vaultKey)
      if (await params.fileSystem.exists(rootDir)) {
        const vaultDirs = await params.fileSystem.readdir(rootDir).catch(() => [] as string[])
        for (const name of vaultDirs) {
          if (name && !name.startsWith('.')) uniqueVaultKeys.add(name)
        }
      }
      for (const key of uniqueVaultKeys) {
        prunedCount += await pruneSingleMobileVaultSnapshots({
          fileSystem: params.fileSystem,
          baseDir: params.baseDir,
          vaultKey: key,
          limit
        })
      }
    } else {
      prunedCount += await pruneSingleMobileVaultSnapshots({
        fileSystem: params.fileSystem,
        baseDir: params.baseDir,
        vaultKey: params.vaultKey,
        limit
      })
    }

    if (params.syncRoot) {
      prunedCount += await pruneMobileRestoreBackupsToLimit({
        fileSystem: params.fileSystem,
        syncRoot: params.syncRoot,
        limit
      })
    }

    return { prunedCount }
  } catch {
    return { prunedCount }
  }
}

/**
 * 删除单条本机历史快照（支持 `local:<id>` 与恢复前保护备份 `backup:<encodedFileName>`）。
 */
export async function deleteMobileDiaryLocalSnapshot(params: {
  fileSystem: IFileSystem
  baseDir: string
  vaultKey: string
  dateStr: string
  id: string
  syncRoot?: string | null
}): Promise<boolean> {
  if (params.id === CURRENT_SAVED_STATE_SNAPSHOT_ID) return false
  const dateKey = params.dateStr.split('T')[0]!
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return false

  if (params.id.startsWith('local:')) {
    const targetId = params.id.slice('local:'.length)
    if (!targetId) return false
    const records = await readSnapshotRecords(
      params.fileSystem,
      params.baseDir,
      params.vaultKey,
      dateKey
    )
    const removedRecords = records.filter((item) => item.id === targetId)
    const remaining = records.filter((item) => item.id !== targetId)
    if (remaining.length === records.length) return false
    await writeSnapshotRecords(
      params.fileSystem,
      params.baseDir,
      params.vaultKey,
      dateKey,
      remaining
    )
    if (params.syncRoot && removedRecords.length > 0) {
      const removedContentHashes = new Set(removedRecords.map((r) => r.contentHash))
      const removedSemanticSigs = new Set(
        removedRecords.map((r) =>
          computeSemanticDiarySignature({
            editorContent: composeDiaryEditorContent(r.content, r.tags),
            tags: r.tags,
            weather: normalizeWeatherId(r.weather || '') || '',
            mood: normalizeMoodId(r.mood || '') || '',
            isFavorite: Boolean(r.isFavorite)
          })
        )
      )
      const backups = await readCloudRestoreBackupFiles({
        fileSystem: params.fileSystem,
        syncRoot: params.syncRoot,
        dateKey
      })
      for (const bak of backups) {
        if (
          removedContentHashes.has(bak.contentHash) ||
          removedSemanticSigs.has(bak.semanticSignature)
        ) {
          await params.fileSystem.unlink(bak.filePath).catch(() => undefined)
        }
      }
    }
    return true
  }

  if (params.id.startsWith('backup:') && params.syncRoot) {
    const fileName = decodeURIComponent(params.id.slice('backup:'.length))
    if (
      !fileName ||
      fileName.includes('/') ||
      fileName.includes('\\') ||
      fileName.includes('..') ||
      !fileName.endsWith(`${dateKey}.md`)
    ) {
      return false
    }
    const filePath = joinDiaryHistoryPosixPath(
      params.syncRoot,
      '.baishou',
      'cloud-restore-backups',
      fileName
    )
    try {
      if (!(await params.fileSystem.exists(filePath))) return false
      await params.fileSystem.unlink(filePath)
      return true
    } catch {
      return false
    }
  }

  return false
}

/**
 * 一键清空指定日期日记的全部本机历史快照（含该日期对应的 `.baishou/cloud-restore-backups` 本地备份）。
 */
export async function clearMobileDiaryLocalSnapshots(params: {
  fileSystem: IFileSystem
  baseDir: string
  vaultKey: string
  dateStr: string
  syncRoot?: string | null
}): Promise<{ clearedCount: number }> {
  const dateKey = params.dateStr.split('T')[0]!
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return { clearedCount: 0 }

  let clearedCount = 0
  const records = await readSnapshotRecords(
    params.fileSystem,
    params.baseDir,
    params.vaultKey,
    dateKey
  )
  const snapshotFile = getSnapshotFilePath(params.baseDir, params.vaultKey, dateKey)
  if (await params.fileSystem.exists(snapshotFile)) {
    await params.fileSystem.unlink(snapshotFile)
    clearedCount += records.length
  }

  if (params.syncRoot) {
    const bakDir = joinDiaryHistoryPosixPath(params.syncRoot, '.baishou', 'cloud-restore-backups')
    try {
      if (await params.fileSystem.exists(bakDir)) {
        const files = await params.fileSystem.readdir(bakDir)
        const suffix = `${dateKey}.md`
        for (const name of files) {
          if (!name.endsWith(suffix)) continue
          const filePath = joinDiaryHistoryPosixPath(bakDir, name)
          try {
            await params.fileSystem.unlink(filePath)
            clearedCount += 1
          } catch {
            // ignore unlink failure on individual backup file
          }
        }
      }
    } catch {
      // ignore unreadable backup directory
    }
  }

  return { clearedCount }
}

/**
 * 删除日记前在本机 `diary_history` 自动补拍一份 `before-delete` 保护快照（失败静默跳过，绝不阻断删除流程）。
 */
export async function captureMobileDiaryBeforeDeleteSnapshot(params: {
  fileSystem: IFileSystem
  pathService: IStoragePathService
  diary: {
    date?: Date | string | null
    content?: string | null
    tags?: string[] | string | null
    weather?: string | null
    mood?: string | null
    isFavorite?: boolean | null
  } | null
  vaultKeyOverride?: string | null
  maxSnapshots?: number
}): Promise<void> {
  const { diary, fileSystem, pathService } = params
  if (!diary?.date || !diary.content || !/\S/.test(diary.content)) return
  try {
    const dateKey =
      diary.date instanceof Date ? formatLocalDate(diary.date) : String(diary.date).split('T')[0]!
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return

    const [baseDir, localId, vaultName, journalsBase] = await Promise.all([
      pathService.getGlobalRegistryDirectory(),
      pathService.getLocalActiveVaultId?.().catch(() => null) ?? Promise.resolve(null),
      pathService.getActiveVaultNameForContext?.().catch(() => 'Personal') ??
        Promise.resolve('Personal'),
      pathService.getJournalsBaseDirectory().catch(() => '')
    ])
    const vaultKey =
      params.vaultKeyOverride?.trim() ||
      localId ||
      sanitizeVaultDirectoryName(vaultName || 'Personal') ||
      'Personal'
    const journalFilePath = journalsBase
      ? await resolveJournalFilePath(fileSystem, journalsBase, dateKey).catch(() => null)
      : null

    await captureMobileDiarySnapshot({
      fileSystem,
      baseDir,
      vaultKey,
      dateStr: dateKey,
      content: diary.content,
      tags: diary.tags,
      weather: diary.weather,
      mood: diary.mood,
      isFavorite: diary.isFavorite,
      reason: 'before-delete',
      ...(params.maxSnapshots !== undefined ? { maxSnapshots: params.maxSnapshots } : {}),
      journalFilePath
    })
  } catch {
    // 保护快照失败绝不阻断删除流程
  }
}

/**
 * 扫描本机 `diary_history` 目录下的全部小窝与日期快照索引，供历史版本时光机合并展示已删日记。
 */
export async function scanMobileLocalDiaryHistoryEntries(params: {
  fileSystem: IFileSystem
  baseDir: string
}): Promise<LocalDiaryHistoryScanItem[]> {
  const rootDir = joinDiaryHistoryPosixPath(params.baseDir, 'diary_history')
  const items: LocalDiaryHistoryScanItem[] = []
  try {
    if (!(await params.fileSystem.exists(rootDir))) return []
    const vaultDirs = await params.fileSystem.readdir(rootDir)
    for (const vaultKey of vaultDirs) {
      if (!vaultKey || vaultKey.startsWith('.')) continue
      const vaultDir = joinDiaryHistoryPosixPath(rootDir, vaultKey)
      let fileNames: string[] = []
      try {
        fileNames = await params.fileSystem.readdir(vaultDir)
      } catch {
        continue
      }
      for (const name of fileNames) {
        if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(name)) continue
        const dateKey = name.slice(0, -5)
        const records = await readSnapshotRecords(
          params.fileSystem,
          params.baseDir,
          vaultKey,
          dateKey
        )
        if (records.length === 0) continue
        const latest = records[0]!
        items.push({
          vaultKey,
          dateKey,
          lastModified: latest.createdAt || new Date(0).toISOString(),
          snapshotCount: records.length
        })
      }
    }
  } catch {
    return items
  }
  return items
}

/**
 * 将单条本机历史快照渲染为标准日记 Markdown 并写回指定小窝路径（用于恢复仅存在于本机的已删/历史日记）。
 */
export async function restoreMobileLocalDiarySnapshotToDisk(params: {
  fileSystem: IFileSystem
  syncRoot: string
  relPath: string
  dateKey: string
  bodyContent: string
  tags: readonly string[]
  weather?: string
  mood?: string
  isFavorite?: boolean
}): Promise<{ restoredRelPath: string }> {
  const safeRelPath = params.relPath.trim().replace(/\\/g, '/').replace(/^\/+/, '')
  const destPath = joinDiaryHistoryPosixPath(params.syncRoot, safeRelPath)

  if (await params.fileSystem.exists(destPath)) {
    try {
      const currentRaw = await params.fileSystem.readFile(destPath)
      const bakDir = joinDiaryHistoryPosixPath(params.syncRoot, '.baishou', 'cloud-restore-backups')
      if (!(await params.fileSystem.exists(bakDir))) {
        await params.fileSystem.mkdir(bakDir, { recursive: true })
      }
      const safeName = safeRelPath.replace(/[\\/]/g, '__')
      await params.fileSystem.writeFile(
        joinDiaryHistoryPosixPath(bakDir, `${Date.now()}_${safeName}`),
        currentRaw
      )
    } catch {
      // best-effort local backup
    }
  }

  const lines: string[] = ['---', `date: ${params.dateKey}`]
  if (params.weather) lines.push(`weather: ${params.weather}`)
  if (params.mood) lines.push(`mood: ${params.mood}`)
  if (params.isFavorite) lines.push('is_favorite: true')
  lines.push(`updated_at: ${new Date().toISOString()}`)
  const body = persistDiaryTagsInBody(
    params.bodyContent,
    params.tags.length > 0 ? params.tags.join(',') : undefined
  )
  lines.push('---', '', body)

  const lastSlash = destPath.lastIndexOf('/')
  if (lastSlash > 0) {
    const parentDir = destPath.slice(0, lastSlash)
    if (!(await params.fileSystem.exists(parentDir))) {
      await params.fileSystem.mkdir(parentDir, { recursive: true })
    }
  }

  await params.fileSystem.writeFile(destPath, lines.join('\n'))
  return { restoredRelPath: safeRelPath }
}
