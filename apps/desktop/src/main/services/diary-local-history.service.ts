import { app } from 'electron'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { parseJournalMarkdown } from '@baishou/core-desktop'
import {
  DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS,
  composeDiaryEditorContent,
  computeDiaryMarkdownHashVariants,
  countDiaryNetWords,
  normalizeDiaryHistoryMaxSnapshots,
  normalizeMoodId,
  normalizeWeatherId,
  resolveDiaryTagsFromSources,
  type LocalDiaryHistoryScanItem
} from '@baishou/shared'
import {
  buildLocalSnapshotPlainHashCandidates,
  computeLocalSnapshotHash,
  computeSemanticDiarySignature,
  computeSnapshotHashFromRawMarkdown,
  localSnapshotReasonToLabel,
  normalizeHistoryNewlines,
  pruneLegacyDotVersionsInVault,
  readLegacyDotVersionPreview,
  readLegacyDotVersions,
  sanitizeHistoryVaultSegment,
  scanAllLocalDiarySnapshots
} from './diary-local-history.helper'

export type LocalSnapshotReason =
  | 'before-edit'
  | 'save'
  | 'before-restore'
  | 'before-delete'
  | 'cloud-sync'
  | 'sync-conflict'

export interface ActiveLocalJournalDiskSnapshot {
  rawMarkdown: string
  mtimeMs: number
}

export type LocalJournalDiskProbe = (
  vaultId: string,
  dateKey: string
) => Promise<ActiveLocalJournalDiskSnapshot | null>

export interface LocalDiarySnapshotRecord {
  id: string
  date: string
  createdAt: string
  reason: LocalSnapshotReason
  content: string
  tags: string[]
  weather?: string
  mood?: string
  isFavorite?: boolean
  sizeBytes: number
  charCount: number
  contentHash: string
  plainHashes?: string[]
  diskPlainHash?: string
  fileMtimeMs?: number
}

export interface DiaryLocalHistoryListItem {
  id: string
  source: 'local'
  createdAt: string
  sizeBytes: number
  charCount: number
  summaryLabel: string
  contentHash: string
  semanticSignature?: string
  reason?: LocalSnapshotReason | 'legacy'
  plainHashes?: string[]
  diskPlainHash?: string
  timestampMs?: number
}

export interface DiaryLocalHistoryPreview {
  id: string
  source: 'local'
  createdAt: string
  editorContent: string
  bodyContent: string
  tags: string[]
  charCount: number
  weather?: string
  mood?: string
  isFavorite?: boolean
}

const SETTINGS_FILENAME = '_settings.json'
const BURST_COALESCE_WINDOW_MS = 30_000
const BURST_COALESCE_MAX_CHAR_DELTA = 20

export class DiaryLocalHistoryService {
  private readonly resolveBaseDir: () => string
  private readonly defaultMaxSnapshots: number
  private cachedMaxSnapshots: number | null = null
  private cachedPendingCloudSync: boolean | null = null
  private diskJournalProbe: LocalJournalDiskProbe | null = null

  constructor(options?: {
    baseDirResolver?: () => string
    maxSnapshots?: number
    diskJournalProbe?: LocalJournalDiskProbe
  }) {
    this.resolveBaseDir =
      options?.baseDirResolver ?? (() => path.join(app.getPath('userData'), 'diary_history'))
    this.defaultMaxSnapshots =
      options?.maxSnapshots !== undefined
        ? normalizeDiaryHistoryMaxSnapshots(options.maxSnapshots)
        : DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS
    this.diskJournalProbe = options?.diskJournalProbe ?? null
  }

  setDiskJournalProbe(probe: LocalJournalDiskProbe | null): void {
    this.diskJournalProbe = probe
  }

  private getSettingsFilePath(): string {
    return path.join(this.resolveBaseDir(), SETTINGS_FILENAME)
  }

  async getSettingsState(): Promise<{ maxSnapshots: number; pendingCloudSync: boolean }> {
    if (this.cachedMaxSnapshots !== null && this.cachedPendingCloudSync !== null) {
      return {
        maxSnapshots: this.cachedMaxSnapshots,
        pendingCloudSync: this.cachedPendingCloudSync
      }
    }
    try {
      const raw = await fs.readFile(this.getSettingsFilePath(), 'utf8')
      const parsed = JSON.parse(raw) as { maxSnapshots?: unknown; pendingCloudSync?: unknown }
      this.cachedMaxSnapshots = normalizeDiaryHistoryMaxSnapshots(parsed?.maxSnapshots)
      this.cachedPendingCloudSync = parsed?.pendingCloudSync === true
    } catch {
      this.cachedMaxSnapshots = this.defaultMaxSnapshots
      this.cachedPendingCloudSync = false
    }
    return {
      maxSnapshots: this.cachedMaxSnapshots,
      pendingCloudSync: this.cachedPendingCloudSync
    }
  }

  async getMaxSnapshots(): Promise<number> {
    const state = await this.getSettingsState()
    return state.maxSnapshots
  }

  async setPendingCloudSync(pending: boolean): Promise<void> {
    const state = await this.getSettingsState()
    if (state.pendingCloudSync === pending) return
    this.cachedPendingCloudSync = pending
    const settingsPath = this.getSettingsFilePath()
    await fs.mkdir(path.dirname(settingsPath), { recursive: true })
    await fs.writeFile(
      settingsPath,
      JSON.stringify(
        {
          version: 1,
          maxSnapshots: state.maxSnapshots,
          ...(pending ? { pendingCloudSync: true } : {})
        },
        null,
        2
      ),
      'utf8'
    )
  }

  private async pruneVaultDirectoryToLimit(vaultDir: string, limit: number): Promise<number> {
    let prunedCount = 0
    const files = await fs.readdir(vaultDir).catch(() => [] as string[])
    for (const fileName of files) {
      if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(fileName)) continue
      const fullPath = path.join(vaultDir, fileName)
      try {
        const raw = await fs.readFile(fullPath, 'utf8')
        const parsed = JSON.parse(raw) as unknown
        const records: LocalDiarySnapshotRecord[] = Array.isArray(parsed)
          ? (parsed as LocalDiarySnapshotRecord[])
          : parsed &&
              typeof parsed === 'object' &&
              'snapshots' in parsed &&
              Array.isArray((parsed as { snapshots?: unknown }).snapshots)
            ? (parsed as { snapshots: LocalDiarySnapshotRecord[] }).snapshots
            : []
        if (records.length > limit) {
          prunedCount += records.length - limit
          await fs.writeFile(
            fullPath,
            JSON.stringify({ version: 1, snapshots: records.slice(0, limit) }, null, 2),
            'utf8'
          )
        }
      } catch {
        // ignore unreadable snapshot file
      }
    }
    return prunedCount
  }

  async setMaxSnapshots(params: {
    maxSnapshots: number
    vaultId?: string
    pruneAllVaults?: boolean
    legacyVaultPaths?: readonly string[]
    pendingCloudSync?: boolean
  }): Promise<{ maxSnapshots: number; prunedCount: number }> {
    const normalized = normalizeDiaryHistoryMaxSnapshots(params.maxSnapshots)
    const pendingCloudSync = Boolean(params.pendingCloudSync)
    this.cachedMaxSnapshots = normalized
    this.cachedPendingCloudSync = pendingCloudSync
    const settingsPath = this.getSettingsFilePath()
    await fs.mkdir(path.dirname(settingsPath), { recursive: true })
    await fs.writeFile(
      settingsPath,
      JSON.stringify(
        {
          version: 1,
          maxSnapshots: normalized,
          ...(pendingCloudSync ? { pendingCloudSync: true } : {})
        },
        null,
        2
      ),
      'utf8'
    )

    let prunedCount = 0
    if (params.pruneAllVaults) {
      const baseDir = this.resolveBaseDir()
      const entries = await fs.readdir(baseDir, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        prunedCount += await this.pruneVaultDirectoryToLimit(
          path.join(baseDir, entry.name),
          normalized
        )
      }
    } else if (params.vaultId) {
      const vaultDir = path.join(this.resolveBaseDir(), sanitizeHistoryVaultSegment(params.vaultId))
      prunedCount += await this.pruneVaultDirectoryToLimit(vaultDir, normalized)
    }

    if (params.legacyVaultPaths && params.legacyVaultPaths.length > 0) {
      const uniquePaths = Array.from(
        new Set(params.legacyVaultPaths.map((p) => p.trim()).filter(Boolean))
      )
      for (const vaultPath of uniquePaths) {
        prunedCount += await pruneLegacyDotVersionsInVault(vaultPath, normalized).catch(() => 0)
      }
    }

    return { maxSnapshots: normalized, prunedCount }
  }

  private getSnapshotFilePath(vaultId: string, dateStr: string): string {
    const safeVault = sanitizeHistoryVaultSegment(vaultId)
    const safeDate = dateStr.split('T')[0]!.replace(/[^0-9-]/g, '')
    return path.join(this.resolveBaseDir(), safeVault, `${safeDate}.json`)
  }

  private async readRecords(vaultId: string, dateStr: string): Promise<LocalDiarySnapshotRecord[]> {
    const filePath = this.getSnapshotFilePath(vaultId, dateStr)
    try {
      const raw = await fs.readFile(filePath, 'utf8')
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) return parsed as LocalDiarySnapshotRecord[]
      if (
        parsed &&
        typeof parsed === 'object' &&
        'snapshots' in parsed &&
        Array.isArray((parsed as { snapshots?: unknown }).snapshots)
      ) {
        return (parsed as { snapshots: LocalDiarySnapshotRecord[] }).snapshots
      }
      return []
    } catch {
      return []
    }
  }

  private async writeRecords(
    vaultId: string,
    dateStr: string,
    records: LocalDiarySnapshotRecord[]
  ): Promise<void> {
    const filePath = this.getSnapshotFilePath(vaultId, dateStr)
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(
      filePath,
      JSON.stringify({ version: 1, snapshots: records }, null, 2),
      'utf8'
    )
  }

  async captureSnapshot(params: {
    vaultId: string
    dateStr: string
    content: string
    tags?: unknown
    weather?: string | null
    mood?: string | null
    isFavorite?: boolean | null
    reason: LocalSnapshotReason
    createdAt?: Date
  }): Promise<LocalDiarySnapshotRecord | null> {
    const dateKey = params.dateStr.split('T')[0]!
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null

    const bodyContent = normalizeHistoryNewlines(params.content ?? '')
    const tags = resolveDiaryTagsFromSources(
      params.tags as string[] | string | undefined,
      bodyContent
    )
    const editorContent = normalizeHistoryNewlines(composeDiaryEditorContent(bodyContent, tags))
    if (!/\S/.test(editorContent)) return null

    const weather = normalizeWeatherId(params.weather || '') || ''
    const mood = normalizeMoodId(params.mood || '') || ''
    const isFavorite = Boolean(params.isFavorite)
    const contentHash = computeLocalSnapshotHash({ editorContent, weather, mood, isFavorite })

    const records = await this.readRecords(params.vaultId, dateKey)
    const latest = records[0]

    const now = params.createdAt ?? new Date()
    const charCount = countDiaryNetWords(editorContent)
    let sizeBytes = Buffer.byteLength(editorContent, 'utf8')

    const semanticSig = computeSemanticDiarySignature({
      editorContent,
      tags,
      weather,
      mood,
      isFavorite
    })
    let plainHashes: string[] | undefined
    let diskPlainHash: string | undefined
    let fileMtimeMs: number | undefined
    if (this.diskJournalProbe) {
      const diskSnap = await this.diskJournalProbe(params.vaultId, dateKey).catch(() => null)
      if (
        diskSnap?.rawMarkdown &&
        computeSnapshotHashFromRawMarkdown(diskSnap.rawMarkdown, dateKey) === semanticSig
      ) {
        plainHashes = computeDiaryMarkdownHashVariants(diskSnap.rawMarkdown)
        diskPlainHash = crypto.createHash('md5').update(diskSnap.rawMarkdown, 'utf8').digest('hex')
        sizeBytes = Buffer.byteLength(diskSnap.rawMarkdown, 'utf8')
        if (Number.isFinite(diskSnap.mtimeMs)) fileMtimeMs = Math.trunc(diskSnap.mtimeMs)
      }
    }

    const hasNewDiskRevision = Boolean(
      diskPlainHash && latest?.diskPlainHash && diskPlainHash !== latest.diskPlainHash
    )
    if (latest && latest.contentHash === contentHash && !hasNewDiskRevision) {
      if (diskPlainHash && !latest.diskPlainHash) {
        const mergedHashes = Array.from(
          new Set([...(latest.plainHashes ?? []), ...(plainHashes ?? [])])
        )
        const enriched: LocalDiarySnapshotRecord = {
          ...latest,
          diskPlainHash,
          ...(mergedHashes.length > 0 ? { plainHashes: mergedHashes } : {}),
          ...(fileMtimeMs !== undefined && latest.fileMtimeMs === undefined ? { fileMtimeMs } : {}),
          sizeBytes
        }
        await this.writeRecords(params.vaultId, dateKey, [enriched, ...records.slice(1)])
      }
      return null
    }

    const nextRecord: LocalDiarySnapshotRecord = {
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
      ...(plainHashes ? { plainHashes } : {}),
      ...(diskPlainHash ? { diskPlainHash } : {}),
      ...(fileMtimeMs !== undefined ? { fileMtimeMs } : {})
    }

    const sameMetadataAsLatest =
      latest &&
      (latest.weather ?? '') === weather &&
      (latest.mood ?? '') === mood &&
      Boolean(latest.isFavorite) === isFavorite &&
      (latest.tags ?? []).join('\0') === tags.join('\0')

    let nextRecords: LocalDiarySnapshotRecord[]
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

    const maxSnapshots = await this.getMaxSnapshots()
    const pruned = nextRecords.slice(0, maxSnapshots)
    await this.writeRecords(params.vaultId, dateKey, pruned)
    return nextRecord
  }

  /**
   * 直接从落盘的原始日记 Markdown 文本拍摄本机快照（用于增量同步覆盖/删除前跨小窝留档，不依赖当前活跃小窝探针）。
   */
  async captureRawMarkdownSnapshot(params: {
    vaultId: string
    dateStr: string
    rawMarkdown: string
    reason: LocalSnapshotReason
    fileMtimeMs?: number | null
    createdAt?: Date
  }): Promise<LocalDiarySnapshotRecord | null> {
    const dateKey = params.dateStr.split('T')[0]!
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null
    const rawMarkdown = params.rawMarkdown
    if (!rawMarkdown || !/\S/.test(rawMarkdown)) return null

    const parsed = parseJournalMarkdown(rawMarkdown, dateKey)
    const bodyContent = normalizeHistoryNewlines(parsed ? parsed.content : rawMarkdown)
    const tags = resolveDiaryTagsFromSources(parsed ? parsed.tags : undefined, bodyContent)
    const editorContent = normalizeHistoryNewlines(composeDiaryEditorContent(bodyContent, tags))
    if (!/\S/.test(editorContent)) return null

    const weather = normalizeWeatherId(parsed?.weather || '') || ''
    const mood = normalizeMoodId(parsed?.mood || '') || ''
    const isFavorite = Boolean(parsed?.isFavorite)
    const contentHash = computeLocalSnapshotHash({ editorContent, weather, mood, isFavorite })
    const diskPlainHash = crypto.createHash('md5').update(rawMarkdown, 'utf8').digest('hex')
    const plainHashes = computeDiaryMarkdownHashVariants(rawMarkdown)
    const sizeBytes = Buffer.byteLength(rawMarkdown, 'utf8')
    const charCount = countDiaryNetWords(editorContent)
    const fileMtimeMs =
      typeof params.fileMtimeMs === 'number' && Number.isFinite(params.fileMtimeMs)
        ? Math.trunc(params.fileMtimeMs)
        : undefined

    const records = await this.readRecords(params.vaultId, dateKey)
    const latest = records[0]
    const hasNewDiskRevision = Boolean(
      latest?.diskPlainHash && diskPlainHash.toLowerCase() !== latest.diskPlainHash.toLowerCase()
    )

    if (latest && latest.contentHash === contentHash && !hasNewDiskRevision) {
      if (!latest.diskPlainHash) {
        const mergedHashes = Array.from(new Set([...(latest.plainHashes ?? []), ...plainHashes]))
        const enriched: LocalDiarySnapshotRecord = {
          ...latest,
          diskPlainHash,
          ...(mergedHashes.length > 0 ? { plainHashes: mergedHashes } : {}),
          ...(fileMtimeMs !== undefined && latest.fileMtimeMs === undefined ? { fileMtimeMs } : {}),
          sizeBytes
        }
        await this.writeRecords(params.vaultId, dateKey, [enriched, ...records.slice(1)])
      }
      return null
    }

    const now = params.createdAt ?? new Date()
    const nextRecord: LocalDiarySnapshotRecord = {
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
      plainHashes,
      diskPlainHash,
      ...(fileMtimeMs !== undefined ? { fileMtimeMs } : {})
    }

    const maxSnapshots = await this.getMaxSnapshots()
    const pruned = [nextRecord, ...records].slice(0, maxSnapshots)
    await this.writeRecords(params.vaultId, dateKey, pruned)
    return nextRecord
  }

  /**
   * 将从白守云拉取/解密到的历史版本明文回填缓存进本机快照存储（受 `maxSnapshots` 配额限制）。
   * 若已有同磁盘 MD5 或缺失 `diskPlainHash` 的同内容近邻记录，则补全其哈希/大小元数据而非制造重复条目。
   */
  async cacheCloudSnapshots(params: {
    vaultId: string
    dateStr: string
    items: ReadonlyArray<{
      rawMarkdown: string
      createdAt: string
      clientMtimeMs?: number | null
      cloudPlainHash?: string | null
    }>
  }): Promise<number> {
    const dateKey = params.dateStr.split('T')[0]!
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || params.items.length === 0) return 0

    const maxSnapshots = await this.getMaxSnapshots()
    const records = await this.readRecords(params.vaultId, dateKey)
    const nextRecords = [...records]
    let changedCount = 0

    for (const item of params.items) {
      const rawMarkdown = item.rawMarkdown
      if (!rawMarkdown || !/\S/.test(rawMarkdown)) continue

      const parsed = parseJournalMarkdown(rawMarkdown, dateKey)
      const bodyContent = normalizeHistoryNewlines(parsed ? parsed.content : rawMarkdown)
      const tags = parsed ? parsed.tags : []
      const editorContent = normalizeHistoryNewlines(composeDiaryEditorContent(bodyContent, tags))
      if (!/\S/.test(editorContent)) continue

      const weather = normalizeWeatherId(parsed?.weather || '') || ''
      const mood = normalizeMoodId(parsed?.mood || '') || ''
      const isFavorite = Boolean(parsed?.isFavorite)
      const charCount = countDiaryNetWords(editorContent)
      const sizeBytes = Buffer.byteLength(rawMarkdown, 'utf8')
      const contentHash = computeLocalSnapshotHash({ editorContent, weather, mood, isFavorite })
      const diskPlainHash = crypto
        .createHash('md5')
        .update(rawMarkdown, 'utf8')
        .digest('hex')
        .toLowerCase()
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

    const pruned = nextRecords.slice(0, maxSnapshots)
    await this.writeRecords(params.vaultId, dateKey, pruned)
    return changedCount
  }

  async deleteSnapshot(params: {
    vaultId: string
    dateStr: string
    id: string
    legacyVaultPath?: string | null
  }): Promise<boolean> {
    const dateKey = params.dateStr.split('T')[0]!
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return false

    if (params.id.startsWith('local:')) {
      if (params.id === 'local:current') return false
      const targetId = params.id.slice('local:'.length)
      const records = await this.readRecords(params.vaultId, dateKey)
      const removedRecords = records.filter((r) => r.id === targetId)
      const remaining = records.filter((r) => r.id !== targetId)
      if (remaining.length === records.length) return false
      if (remaining.length === 0) {
        await fs.unlink(this.getSnapshotFilePath(params.vaultId, dateKey)).catch(() => undefined)
      } else {
        await this.writeRecords(params.vaultId, dateKey, remaining)
      }
      if (params.legacyVaultPath && removedRecords.length > 0) {
        const removedContentHashes = new Set(removedRecords.map((r) => r.contentHash))
        const removedSemanticSigs = new Set(
          removedRecords.map((r) =>
            computeSemanticDiarySignature({
              editorContent: composeDiaryEditorContent(r.content, r.tags),
              tags: r.tags,
              weather: r.weather,
              mood: r.mood,
              isFavorite: r.isFavorite
            })
          )
        )
        await this.unlinkMatchingLegacyDotVersions(
          params.legacyVaultPath,
          dateKey,
          removedContentHashes,
          removedSemanticSigs
        )
      }
      return true
    }

    if (params.id.startsWith('legacy:') && params.legacyVaultPath) {
      const payload = params.id.slice('legacy:'.length)
      const sepIdx = payload.indexOf('::')
      if (sepIdx <= 0) return false
      const rel = decodeURIComponent(payload.slice(0, sepIdx))
      const versionId = payload.slice(sepIdx + 2)
      if (rel.includes('..') || !/^\d+$/.test(versionId)) return false
      try {
        const legacyItems = await readLegacyDotVersions(params.legacyVaultPath, dateKey)
        const targetLegacy = legacyItems.find((item) => item.id === params.id)
        await fs.unlink(path.join(params.legacyVaultPath, '.versions', rel, `${versionId}.md`))
        if (targetLegacy) {
          await this.unlinkMatchingLegacyDotVersions(
            params.legacyVaultPath,
            dateKey,
            new Set([targetLegacy.contentHash]),
            targetLegacy.semanticSignature
              ? new Set([targetLegacy.semanticSignature])
              : new Set<string>()
          )
        }
        return true
      } catch {
        return false
      }
    }
    return false
  }

  private async unlinkMatchingLegacyDotVersions(
    legacyVaultPath: string,
    dateKey: string,
    contentHashes: ReadonlySet<string>,
    semanticSigs: ReadonlySet<string>
  ): Promise<void> {
    const legacyItems = await readLegacyDotVersions(legacyVaultPath, dateKey)
    for (const leg of legacyItems) {
      const matched =
        contentHashes.has(leg.contentHash) ||
        Boolean(leg.semanticSignature && semanticSigs.has(leg.semanticSignature))
      if (!matched) continue
      const payload = leg.id.slice('legacy:'.length)
      const sepIdx = payload.indexOf('::')
      if (sepIdx <= 0) continue
      const rel = decodeURIComponent(payload.slice(0, sepIdx))
      const versionId = payload.slice(sepIdx + 2)
      if (rel.includes('..') || !/^\d+$/.test(versionId)) continue
      await fs
        .unlink(path.join(legacyVaultPath, '.versions', rel, `${versionId}.md`))
        .catch(() => undefined)
    }
  }

  async clearSnapshots(params: {
    vaultId: string
    dateStr: string
    legacyVaultPath?: string | null
  }): Promise<number> {
    const dateKey = params.dateStr.split('T')[0]!
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return 0
    const records = await this.readRecords(params.vaultId, dateKey)
    let removed = records.length
    await fs.unlink(this.getSnapshotFilePath(params.vaultId, dateKey)).catch(() => undefined)

    if (params.legacyVaultPath) {
      const year = dateKey.slice(0, 4)
      const month = dateKey.slice(5, 7)
      for (const rel of [`Journals/${year}/${month}/${dateKey}.md`, `Journals/${dateKey}.md`]) {
        const dir = path.join(params.legacyVaultPath, '.versions', rel)
        const names = await fs.readdir(dir).catch(() => [] as string[])
        for (const name of names.filter((n) => n.endsWith('.md'))) {
          const ok = await fs
            .unlink(path.join(dir, name))
            .then(() => true)
            .catch(() => false)
          if (ok) removed += 1
        }
      }
    }
    return removed
  }

  async listSnapshots(params: {
    vaultId: string
    dateStr: string
    legacyVaultPath?: string | null
    activeDiskJournal?: ActiveLocalJournalDiskSnapshot | null
  }): Promise<DiaryLocalHistoryListItem[]> {
    const dateKey = params.dateStr.split('T')[0]!
    const records = await this.readRecords(params.vaultId, dateKey)
    const diskSnap =
      params.activeDiskJournal !== undefined
        ? params.activeDiskJournal
        : this.diskJournalProbe
          ? await this.diskJournalProbe(params.vaultId, dateKey).catch(() => null)
          : null
    const activeDiskSemanticSig = diskSnap?.rawMarkdown
      ? computeSnapshotHashFromRawMarkdown(diskSnap.rawMarkdown, dateKey)
      : null
    const activeDiskHashes = diskSnap?.rawMarkdown
      ? computeDiaryMarkdownHashVariants(diskSnap.rawMarkdown)
      : []
    const activeDiskMd5 = diskSnap?.rawMarkdown
      ? crypto.createHash('md5').update(diskSnap.rawMarkdown, 'utf8').digest('hex').toLowerCase()
      : undefined
    const activeDiskSizeBytes = diskSnap?.rawMarkdown
      ? Buffer.byteLength(diskSnap.rawMarkdown, 'utf8')
      : undefined
    const hasExplicitDiskMatch = Boolean(
      activeDiskMd5 && records.some((r) => r.diskPlainHash?.toLowerCase() === activeDiskMd5)
    )

    const seenHashes = new Set<string>()
    const seenSemanticSigs = new Set<string>()
    const entries: Array<{ item: DiaryLocalHistoryListItem; isActiveDisk: boolean }> = []

    for (const r of records) {
      seenHashes.add(r.contentHash)
      const recordEditorContent = composeDiaryEditorContent(r.content, r.tags)
      const recordSemanticSig = computeSemanticDiarySignature({
        editorContent: recordEditorContent,
        tags: r.tags,
        weather: r.weather,
        mood: r.mood,
        isFavorite: r.isFavorite
      })
      seenSemanticSigs.add(recordSemanticSig)
      const normalizedRecordDiskHash = r.diskPlainHash?.toLowerCase()
      const hasDiskConflict = Boolean(
        normalizedRecordDiskHash && activeDiskMd5 && normalizedRecordDiskHash !== activeDiskMd5
      )
      const exactDiskMatch = Boolean(
        normalizedRecordDiskHash && activeDiskMd5 && normalizedRecordDiskHash === activeDiskMd5
      )
      const matchesActiveDisk =
        !hasDiskConflict &&
        activeDiskSemanticSig !== null &&
        activeDiskSemanticSig === recordSemanticSig &&
        (exactDiskMatch || (!hasExplicitDiskMatch && r.reason !== 'before-edit'))
      const candidateHashes = buildLocalSnapshotPlainHashCandidates({
        ...r,
        plainHashes: matchesActiveDisk
          ? [...(r.plainHashes ?? []), ...activeDiskHashes]
          : r.plainHashes
      })
      const diskHash = r.diskPlainHash ?? (matchesActiveDisk ? activeDiskMd5 : undefined)
      const sizeBytes =
        matchesActiveDisk && activeDiskSizeBytes !== undefined
          ? Math.max(r.sizeBytes, activeDiskSizeBytes)
          : r.sizeBytes
      const parsedCreated = Date.parse(r.createdAt)
      entries.push({
        isActiveDisk: matchesActiveDisk,
        item: {
          id: `local:${r.id}`,
          source: 'local',
          createdAt: r.createdAt,
          sizeBytes,
          charCount: countDiaryNetWords(recordEditorContent),
          summaryLabel: localSnapshotReasonToLabel(r.reason),
          contentHash: r.contentHash,
          semanticSignature: recordSemanticSig,
          reason: r.reason,
          plainHashes: candidateHashes,
          ...(diskHash ? { diskPlainHash: diskHash } : {}),
          timestampMs:
            r.fileMtimeMs ??
            (matchesActiveDisk && diskSnap && Number.isFinite(diskSnap.mtimeMs)
              ? Math.trunc(diskSnap.mtimeMs)
              : Number.isFinite(parsedCreated)
                ? parsedCreated
                : undefined)
        }
      })
    }

    if (params.legacyVaultPath) {
      const legacyItems = await readLegacyDotVersions(params.legacyVaultPath, dateKey)
      for (const leg of legacyItems) {
        if (seenHashes.has(leg.contentHash)) continue
        if (leg.semanticSignature && seenSemanticSigs.has(leg.semanticSignature)) continue
        if (
          activeDiskSemanticSig !== null &&
          leg.semanticSignature &&
          leg.semanticSignature === activeDiskSemanticSig
        ) {
          continue
        }
        seenHashes.add(leg.contentHash)
        if (leg.semanticSignature) seenSemanticSigs.add(leg.semanticSignature)
        entries.push({ item: leg, isActiveDisk: false })
      }
    }

    const maxSnapshots = await this.getMaxSnapshots()
    entries.sort((a, b) => {
      if (a.isActiveDisk !== b.isActiveDisk) return a.isActiveDisk ? -1 : 1
      return Date.parse(b.item.createdAt) - Date.parse(a.item.createdAt)
    })
    return entries.slice(0, maxSnapshots).map((e) => e.item)
  }

  async getSnapshotPreview(params: {
    vaultId: string
    dateStr: string
    id: string
    legacyVaultPath?: string | null
  }): Promise<DiaryLocalHistoryPreview | null> {
    const dateKey = params.dateStr.split('T')[0]!

    if (params.id.startsWith('local:')) {
      if (params.id === 'local:current') return null
      const targetId = params.id.slice('local:'.length)
      const records = await this.readRecords(params.vaultId, dateKey)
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

    if (params.id.startsWith('legacy:') && params.legacyVaultPath) {
      return readLegacyDotVersionPreview(params.legacyVaultPath, dateKey, params.id)
    }

    return null
  }

  async scanAllVaultSnapshots(
    legacyVaults?: ReadonlyArray<{ vaultKey: string; vaultPath: string }>
  ): Promise<LocalDiaryHistoryScanItem[]> {
    return scanAllLocalDiarySnapshots({
      baseDir: this.resolveBaseDir(),
      legacyVaults
    })
  }
}

export const diaryLocalHistoryService = new DiaryLocalHistoryService()
