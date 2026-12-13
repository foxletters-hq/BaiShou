import * as crypto from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { parseJournalMarkdown } from '@baishou/core-desktop'
import {
  composeDiaryEditorContent,
  computeDiaryMarkdownHashVariants,
  countDiaryNetWords,
  i18n,
  normalizeMoodId,
  normalizeWeatherId,
  persistDiaryTagsInBody,
  resolveDiaryTagsFromSources,
  stripDedicatedTagLinesFromContent,
  type LocalDiaryHistoryScanItem
} from '@baishou/shared'
import type {
  DiaryLocalHistoryListItem,
  DiaryLocalHistoryPreview,
  LocalSnapshotReason
} from './diary-local-history.service'

export function sanitizeHistoryVaultSegment(raw: string): string {
  const cleaned = (raw || 'default').trim().replace(/[^a-zA-Z0-9._-\u4e00-\u9fa5]/g, '_')
  return cleaned || 'default'
}

export function normalizeHistoryNewlines(text: string): string {
  return text.indexOf('\r') === -1 ? text : text.replace(/\r\n/g, '\n')
}

export function computeLocalSnapshotHash(payload: {
  editorContent: string
  weather: string
  mood: string
  isFavorite: boolean
}): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        c: normalizeHistoryNewlines(payload.editorContent),
        w: payload.weather,
        m: payload.mood,
        f: payload.isFavorite
      })
    )
    .digest('hex')
}

export function localSnapshotReasonToLabel(reason: LocalSnapshotReason): string {
  if (reason === 'sync-conflict') {
    return i18n.t('diary.history_reason_sync_conflict', '同步冲突覆盖前备份')
  }
  if (reason === 'before-restore') {
    return i18n.t('diary.history_reason_before_restore', '恢复前备份')
  }
  if (reason === 'before-delete') {
    return i18n.t('diary.history_reason_before_delete', '删除前保护快照')
  }
  if (reason === 'before-edit') {
    return i18n.t('diary.history_reason_before_edit', '修改前快照')
  }
  if (reason === 'cloud-sync') {
    return i18n.t('diary.history_reason_cloud_sync', '云端同步快照')
  }
  return i18n.t('diary.history_reason_save', '保存快照')
}

export function computeSemanticDiarySignature(payload: {
  editorContent: string
  tags?: readonly string[]
  weather?: string
  mood?: string
  isFavorite?: boolean
}): string {
  const norm = normalizeHistoryNewlines(payload.editorContent)
  const cleanBody = stripDedicatedTagLinesFromContent(norm).trim()
  const tags = resolveDiaryTagsFromSources(
    payload.tags ? [...payload.tags] : undefined,
    norm
  ).sort()
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        b: cleanBody,
        t: tags,
        w: normalizeWeatherId(payload.weather || '') || '',
        m: normalizeMoodId(payload.mood || '') || '',
        f: Boolean(payload.isFavorite)
      })
    )
    .digest('hex')
}

export function computeSnapshotHashFromRawMarkdown(
  rawMarkdown: string,
  dateKey: string
): string | null {
  const parsed = parseJournalMarkdown(rawMarkdown, dateKey)
  const body = parsed ? parsed.content : rawMarkdown
  const tags = parsed ? parsed.tags : []
  const editorContent = normalizeHistoryNewlines(composeDiaryEditorContent(body, tags))
  if (!/\S/.test(editorContent)) return null
  return computeSemanticDiarySignature({
    editorContent,
    tags,
    weather: parsed?.weather,
    mood: parsed?.mood,
    isFavorite: parsed?.isFavorite
  })
}

export function buildLocalSnapshotPlainHashCandidates(record: {
  date: string
  content: string
  tags: string[]
  weather?: string
  mood?: string
  isFavorite?: boolean
  plainHashes?: readonly string[]
}): string[] {
  const hashes = new Set<string>(record.plainHashes ?? [])
  const bodyWithTags = persistDiaryTagsInBody(
    record.content,
    record.tags.length > 0 ? record.tags.join(',') : undefined
  )
  const fmLinesHeader = ['---', `date: ${record.date}`]
  if (record.weather) fmLinesHeader.push(`weather: ${record.weather}`)
  if (record.mood) fmLinesHeader.push(`mood: ${record.mood}`)
  if (record.isFavorite) fmLinesHeader.push('is_favorite: true')

  const editorContent = composeDiaryEditorContent(record.content, record.tags)
  const cleanBody = stripDedicatedTagLinesFromContent(record.content).trim()
  const topTagLine = record.tags
    .map((t) => `#${String(t).replace(/^#/, '').trim()}`)
    .filter((t) => t.length > 1)
    .join(' ')
  const topTagBody = topTagLine
    ? cleanBody
      ? `${topTagLine}\n${cleanBody}`
      : topTagLine
    : cleanBody
  const fmBottomTags = [...fmLinesHeader, '---', '', bodyWithTags].join('\n')
  const fmTopTags = [...fmLinesHeader, '---', '', topTagBody].join('\n')
  for (const md of [fmBottomTags, fmTopTags, editorContent, topTagBody]) {
    for (const h of computeDiaryMarkdownHashVariants(md)) {
      hashes.add(h)
    }
  }
  return Array.from(hashes)
}

export async function readLegacyDotVersions(
  vaultPath: string,
  dateKey: string
): Promise<DiaryLocalHistoryListItem[]> {
  const year = dateKey.slice(0, 4)
  const month = dateKey.slice(5, 7)
  const candidates = [`Journals/${year}/${month}/${dateKey}.md`, `Journals/${dateKey}.md`]
  const out: DiaryLocalHistoryListItem[] = []
  for (const rel of candidates) {
    const dir = path.join(vaultPath, '.versions', rel)
    let entries: string[] = []
    try {
      entries = await fs.readdir(dir)
    } catch {
      continue
    }
    for (const name of entries.filter((e) => e.endsWith('.md'))) {
      const versionId = name.slice(0, -3)
      if (!/^\d+$/.test(versionId)) continue
      try {
        const raw = await fs.readFile(path.join(dir, name), 'utf8')
        const parsed = parseJournalMarkdown(raw, dateKey)
        const body = parsed ? parsed.content : raw
        const tags = parsed ? parsed.tags : []
        const editorContent = composeDiaryEditorContent(body, tags)
        if (!/\S/.test(editorContent)) continue
        const contentHash = computeLocalSnapshotHash({
          editorContent,
          weather: normalizeWeatherId(parsed?.weather || '') || '',
          mood: normalizeMoodId(parsed?.mood || '') || '',
          isFavorite: Boolean(parsed?.isFavorite)
        })
        const rawBuffer = Buffer.from(raw, 'utf8')
        const diskMd5 = crypto.createHash('md5').update(rawBuffer).digest('hex')
        const tsMs = Number(versionId)
        const semanticSignature = computeSemanticDiarySignature({
          editorContent,
          tags,
          weather: parsed?.weather,
          mood: parsed?.mood,
          isFavorite: parsed?.isFavorite
        })
        out.push({
          id: `legacy:${encodeURIComponent(rel)}::${versionId}`,
          source: 'local',
          createdAt: new Date(tsMs).toISOString(),
          sizeBytes: rawBuffer.byteLength,
          charCount: countDiaryNetWords(editorContent),
          summaryLabel: i18n.t('diary.history_reason_legacy_backup', '历史备份'),
          contentHash,
          semanticSignature,
          reason: 'legacy',
          plainHashes: computeDiaryMarkdownHashVariants(raw),
          diskPlainHash: diskMd5,
          timestampMs: tsMs
        })
      } catch {
        // ignore unreadable legacy file
      }
    }
  }
  return out
}

export async function readLegacyDotVersionPreview(
  vaultPath: string,
  dateKey: string,
  fullId: string
): Promise<DiaryLocalHistoryPreview | null> {
  const payload = fullId.slice('legacy:'.length)
  const sepIdx = payload.indexOf('::')
  if (sepIdx <= 0) return null
  const rel = decodeURIComponent(payload.slice(0, sepIdx))
  const versionId = payload.slice(sepIdx + 2)
  if (rel.includes('..') || !/^\d+$/.test(versionId)) return null
  try {
    const raw = await fs.readFile(path.join(vaultPath, '.versions', rel, `${versionId}.md`), 'utf8')
    const parsed = parseJournalMarkdown(raw, dateKey)
    const bodyContent = parsed ? parsed.content : raw
    const tags = parsed ? parsed.tags : []
    const editorContent = composeDiaryEditorContent(bodyContent, tags)
    return {
      id: fullId,
      source: 'local',
      createdAt: new Date(Number(versionId)).toISOString(),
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

async function collectLegacyJournalVersionDirs(dir: string, out: string[]): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const full = path.join(dir, entry.name)
    if (/^\d{4}-\d{2}-\d{2}\.md$/i.test(entry.name)) {
      out.push(full)
    } else {
      await collectLegacyJournalVersionDirs(full, out)
    }
  }
}

/**
 * 裁剪指定小窝 `<vault>/.versions/Journals/` 下全部日记目录超出保留上限的旧备份文件。
 * 活跃日记磁盘主文件占 1 份，因此 `.versions` 最多保留 `Math.max(0, maxSnapshots - 1)` 份旧备份。
 */
export async function pruneLegacyDotVersionsInVault(
  vaultPath: string,
  maxSnapshots: number
): Promise<number> {
  const journalsVersionsRoot = path.join(vaultPath, '.versions', 'Journals')
  const journalDirs: string[] = []
  await collectLegacyJournalVersionDirs(journalsVersionsRoot, journalDirs)
  if (journalDirs.length === 0) return 0

  const keepLegacy = Math.max(0, Math.trunc(maxSnapshots) - 1)
  let prunedCount = 0

  for (const dir of journalDirs) {
    const names = await fs.readdir(dir).catch(() => [] as string[])
    const mdEntries = names
      .filter((name) => /^\d+\.md$/i.test(name))
      .map((name) => ({ name, ts: Number(name.slice(0, -3)) }))
      .sort((a, b) => b.ts - a.ts)

    if (mdEntries.length <= keepLegacy) continue
    for (const excess of mdEntries.slice(keepLegacy)) {
      const removedMd = await fs
        .unlink(path.join(dir, excess.name))
        .then(() => true)
        .catch(() => false)
      await fs.unlink(path.join(dir, `${excess.ts}.json`)).catch(() => undefined)
      if (removedMd) prunedCount += 1
    }
  }

  return prunedCount
}

/**
 * 扫描本机 `diary_history` 目录下的全部小窝与日期快照索引（并可选合并旧版 `<vault>/.versions/Journals/`），
 * 供桌面端「历史版本时光机」合并展示正常与已删日记。
 */
export async function scanAllLocalDiarySnapshots(params: {
  baseDir: string
  legacyVaults?: ReadonlyArray<{ vaultKey: string; vaultPath: string }>
}): Promise<LocalDiaryHistoryScanItem[]> {
  const merged = new Map<string, LocalDiaryHistoryScanItem>()

  const upsert = (vaultKey: string, dateKey: string, count: number, lastModified: string) => {
    if (!vaultKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || count <= 0) return
    const key = `${vaultKey}::${dateKey}`
    const prev = merged.get(key)
    if (!prev) {
      merged.set(key, { vaultKey, dateKey, lastModified, snapshotCount: count })
      return
    }
    const prevTs = Date.parse(prev.lastModified)
    const nextTs = Date.parse(lastModified)
    const newerIso =
      Number.isFinite(nextTs) && (!Number.isFinite(prevTs) || nextTs > prevTs)
        ? lastModified
        : prev.lastModified
    merged.set(key, {
      vaultKey: prev.vaultKey,
      dateKey,
      lastModified: newerIso,
      snapshotCount: prev.snapshotCount + count
    })
  }

  const dirEntries = await fs.readdir(params.baseDir, { withFileTypes: true }).catch(() => [])
  for (const entry of dirEntries) {
    if (!entry.isDirectory() || !entry.name || entry.name.startsWith('.')) continue
    const vaultKey = entry.name
    const vaultDir = path.join(params.baseDir, vaultKey)
    const files = await fs.readdir(vaultDir).catch(() => [] as string[])
    for (const fileName of files) {
      if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(fileName)) continue
      const dateKey = fileName.slice(0, -5)
      try {
        const raw = await fs.readFile(path.join(vaultDir, fileName), 'utf8')
        const parsed = JSON.parse(raw) as unknown
        const records = Array.isArray(parsed)
          ? (parsed as Array<{ createdAt?: string }>)
          : parsed &&
              typeof parsed === 'object' &&
              'snapshots' in parsed &&
              Array.isArray((parsed as { snapshots?: unknown }).snapshots)
            ? (parsed as { snapshots: Array<{ createdAt?: string }> }).snapshots
            : []
        if (records.length === 0) continue
        const lastModified = records[0]?.createdAt || new Date(0).toISOString()
        upsert(vaultKey, dateKey, records.length, lastModified)
      } catch {
        // ignore unreadable snapshot file
      }
    }
  }

  for (const leg of params.legacyVaults ?? []) {
    if (!leg.vaultKey || !leg.vaultPath) continue
    const journalsVersionsRoot = path.join(leg.vaultPath, '.versions', 'Journals')
    const journalDirs: string[] = []
    await collectLegacyJournalVersionDirs(journalsVersionsRoot, journalDirs)
    for (const dir of journalDirs) {
      const baseName = path.basename(dir)
      if (!/^\d{4}-\d{2}-\d{2}\.md$/i.test(baseName)) continue
      const dateKey = baseName.slice(0, -3)
      const names = await fs.readdir(dir).catch(() => [] as string[])
      const tsList = names
        .filter((n) => /^\d+\.md$/i.test(n))
        .map((n) => Number(n.slice(0, -3)))
        .filter((n) => Number.isFinite(n) && n > 0)
      if (tsList.length === 0) continue
      const maxTs = Math.max(...tsList)
      upsert(leg.vaultKey, dateKey, tsList.length, new Date(maxTs).toISOString())
    }
  }

  return Array.from(merged.values())
}

/**
 * 将本地历史快照重新组装为带 YAML Frontmatter 的标准日记 Markdown 文本。
 */
export function composeStandardJournalMarkdown(params: {
  dateKey: string
  bodyContent: string
  tags: readonly string[]
  weather?: string
  mood?: string
  isFavorite?: boolean
  updatedAtIso?: string
}): string {
  const lines: string[] = ['---', `date: ${params.dateKey}`]
  if (params.weather) lines.push(`weather: ${params.weather}`)
  if (params.mood) lines.push(`mood: ${params.mood}`)
  if (params.isFavorite) lines.push('is_favorite: true')
  lines.push(`updated_at: ${params.updatedAtIso ?? new Date().toISOString()}`)
  const body = persistDiaryTagsInBody(
    params.bodyContent,
    params.tags.length > 0 ? params.tags.join(',') : undefined
  )
  lines.push('---', '', body)
  return lines.join('\n')
}
