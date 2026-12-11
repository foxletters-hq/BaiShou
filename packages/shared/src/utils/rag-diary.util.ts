import { coerceDiaryCalendarDate, formatLocalDate, parseDateStr } from './date.utils'
import { logger } from './logger'
import {
  aggregateEmbedLedgerFromVectorRowsWithCanonicalizer,
  hashEmbedSourceContent,
  type AggregatedEmbedLedgerRow,
  type EmbedLedgerVectorRow
} from './rag-diary-ledger.util'

export {
  EMBED_METADATA_CONTENT_HASH_KEY,
  EMBED_LEDGER_REBUILD_SAVEPOINT,
  setEmbedLedgerRebuildListener,
  notifyEmbedLedgerRebuilt,
  finishEmbedLedgerRebuild,
  extractEmbedContentHashFromMetadata,
  extractEmbedUpdatedAtFromMetadata,
  mergeEmbedContentHashIntoMetadata,
  hashEmbedSourceContent,
  type EmbedLedgerVectorRow,
  type AggregatedEmbedLedgerRow
} from './rag-diary-ledger.util'

export interface DiaryEmbeddingPrefixMeta {
  title?: string | null
  tags?: string[] | string | null
}

const MAX_PREFIX_TITLE_CHARS = 60
const MAX_PREFIX_TAGS = 8
const MARKDOWN_HEADING_RE = /^#{1,2}\s+(.+)$/

function extractFirstMarkdownHeading(content: string): string {
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const match = line.match(MARKDOWN_HEADING_RE)
    if (!match?.[1]) return ''
    const cleaned = match[1].replace(/#+$/, '').trim()
    return cleaned.length > MAX_PREFIX_TITLE_CHARS
      ? `${cleaned.slice(0, MAX_PREFIX_TITLE_CHARS).trim()}…`
      : cleaned
  }
  return ''
}

function normalizePrefixTags(tags?: string[] | string | null): string[] {
  if (!tags) return []
  const rawList = Array.isArray(tags) ? tags : tags.split(/[,，、;\s]+/)
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of rawList) {
    const cleaned = String(item ?? '')
      .trim()
      .replace(/^#+/, '')
      .trim()
    if (!cleaned || seen.has(cleaned)) continue
    seen.add(cleaned)
    result.push(cleaned)
    if (result.length >= MAX_PREFIX_TAGS) break
  }
  return result
}

/** 日记向量分块基础日期前缀（无标题/标签时回退格式） */
export function buildDiaryEmbeddingDatePrefix(date: Date | string): string {
  const d = coerceDiaryCalendarDate(date)
  if (!d) return ''
  return `[${formatLocalDate(d)} 日记:]\n`
}

/**
 * 构建日记向量分块富上下文前缀：
 * - 存在非空标题或标签时输出 `[日期 | 标题 | 标签]\n`（仅拼接非空项）；
 * - 仅日期时保持兼容格式 `[YYYY-MM-DD 日记:]\n`。
 */
export function buildDiaryEmbeddingRichPrefix(
  date: Date | string,
  meta?: DiaryEmbeddingPrefixMeta,
  content?: string
): string {
  const d = coerceDiaryCalendarDate(date)
  const datePart = d ? formatLocalDate(d) : ''
  const explicitTitle = meta?.title?.trim() ?? ''
  const titlePart = explicitTitle || (content ? extractFirstMarkdownHeading(content) : '')
  const normalizedTags = normalizePrefixTags(meta?.tags)
  const tagsPart = normalizedTags.length > 0 ? normalizedTags.map((t) => `#${t}`).join(' ') : ''

  if (!titlePart && !tagsPart) {
    return datePart ? `[${datePart} 日记:]\n` : ''
  }

  const parts = [datePart, titlePart, tagsPart].filter(Boolean)
  return parts.length > 0 ? `[${parts.join(' | ')}]\n` : ''
}

/** 日记嵌入入参：正文原样作为 text，富上下文头单独放在 chunkPrefix。 */
export function buildDiaryEmbeddingTextArgs(
  content: string,
  date: Date | string,
  meta?: DiaryEmbeddingPrefixMeta
): { text: string; chunkPrefix: string } {
  return {
    text: content,
    chunkPrefix: buildDiaryEmbeddingRichPrefix(date, meta, content)
  }
}

/** 批量嵌入时优先处理最早日记（日期从旧到新） */
export function sortDiariesByDateAsc<T extends { date: Date }>(diaries: T[]): T[] {
  return [...diaries].sort((a, b) => a.date.getTime() - b.date.getTime())
}

/** 按日记日期从新到旧排序（展示等场景） */
export function sortDiariesByDateDesc<T extends { date: Date }>(diaries: T[]): T[] {
  return [...diaries].sort((a, b) => b.date.getTime() - a.date.getTime())
}

/** @deprecated V2.2 起新写入 group_id 仅为 'diary'；保留供存量解析 */
export const DIARY_EMBED_GROUP_PREFIX = 'diary:'

/** 新写入的日记向量 group_id（仓库隔离改靠 vault_id 列） */
export const DIARY_EMBED_GROUP_ID = 'diary'

/** 新写入的记忆向量 group_id */
export const MEMORY_EMBED_GROUP_ID = 'memory'

/** 旧版未按工作空间隔离的日记嵌入 groupId（迁移时需清理） */
export const LEGACY_DIARY_EMBED_GROUP_IDS = [
  'diary_batch',
  'diary_auto',
  'diary_post_sync'
] as const

const DIARY_EMBED_SOURCE_SEP = '#'

/**
 * 日记向量 sourceId：{vaultId}#{diaryId}，避免多工作空间 numeric id 冲突。
 * 调用方须传入稳定 vaultId（非显示名）。
 */
export function buildDiaryEmbeddingSourceId(vaultId: string, diaryId: number | string): string {
  const vault = vaultId.trim()
  if (!vault) throw new Error('buildDiaryEmbeddingSourceId: vaultId is required')
  return `${vault}${DIARY_EMBED_SOURCE_SEP}${String(diaryId)}`
}

/**
 * 日记向量 groupId。V2.2 起固定为 `'diary'`（仓库隔离靠 vault_id 列）。
 * 保留可选参数以兼容旧调用方签名。
 */
export function buildDiaryEmbeddingGroupId(_vaultIdOrName?: string): string {
  return DIARY_EMBED_GROUP_ID
}

export function isLegacyDiaryEmbeddingSourceId(sourceId: string): boolean {
  return !sourceId.includes(DIARY_EMBED_SOURCE_SEP)
}

export function parseDiaryEmbeddingSourceId(
  sourceId: string
): { vaultId: string; diaryId: string } | null {
  const idx = sourceId.indexOf(DIARY_EMBED_SOURCE_SEP)
  if (idx <= 0) return null
  return {
    vaultId: sourceId.slice(0, idx),
    diaryId: sourceId.slice(idx + 1)
  }
}

/**
 * 日记待嵌入检测行。
 * `contentHash` 必须是正文 `hashEmbedSourceContent`，不能用 journals_index.content_hash（整份 Markdown 的 MD5）。
 */
export interface DiaryEmbedDetectionRow {
  id: number
  date: Date
  updatedAt?: Date
  contentHash: string
}

const DIARY_CONTENT_HASH_CACHE_MAX_ENTRIES = 10_000
const diaryContentHashCache = new Map<
  number,
  {
    updatedAtMs: number
    rawContent: string
    contentHash: string
  }
>()

function resolveCachedDiaryContentHash(
  id: number,
  updatedAt: Date | undefined,
  rawContent: string
): string {
  const updatedAtMs = updatedAt ? updatedAt.getTime() : -1
  const cached = diaryContentHashCache.get(id)
  if (cached && cached.updatedAtMs === updatedAtMs && cached.rawContent === rawContent) {
    return cached.contentHash
  }
  const contentHash = hashEmbedSourceContent(rawContent)
  if (diaryContentHashCache.size >= DIARY_CONTENT_HASH_CACHE_MAX_ENTRIES) {
    const oldestKey = diaryContentHashCache.keys().next().value
    if (oldestKey !== undefined) {
      diaryContentHashCache.delete(oldestKey)
    }
  }
  diaryContentHashCache.set(id, {
    updatedAtMs,
    rawContent,
    contentHash
  })
  return contentHash
}

/** 从影子索引瘦行生成检测行：优先复用已持久化的正文 embedContentHash，缺失时回退按 raw_content 哈希。 */
export function toDiaryEmbedDetectionRow(input: {
  id: number
  date: string | Date
  updatedAt?: string | Date | null
  rawContent?: string | null
  embedContentHash?: string | null
}): DiaryEmbedDetectionRow {
  const date =
    typeof input.date === 'string' ? parseDateStr(String(input.date).split('T')[0]!) : input.date
  const rawUpdatedAt = input.updatedAt
    ? input.updatedAt instanceof Date
      ? input.updatedAt
      : new Date(input.updatedAt)
    : undefined
  const updatedAt = rawUpdatedAt && !Number.isNaN(rawUpdatedAt.getTime()) ? rawUpdatedAt : undefined
  const rawContent = input.rawContent ?? ''
  const persistedHash = input.embedContentHash?.trim() || ''
  let resolvedHash: string | undefined = persistedHash || undefined

  return {
    id: input.id,
    date,
    updatedAt,
    get contentHash(): string {
      if (resolvedHash === undefined) {
        resolvedHash = resolveCachedDiaryContentHash(input.id, updatedAt, rawContent)
      }
      return resolvedHash
    }
  }
}

const DEFAULT_EMBED_HASH_BACKFILL_CHUNK_SIZE = 20

function yieldEmbedHashBackfillTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * 批量构造待嵌入检测行：
 * - 若所有行均已持久化 embedContentHash，直接零哈希同步返回；
 * - 若存在缺失 embedContentHash 的旧行，按小批次分片让出事件循环计算正文哈希，避免在移动端冻结 JS 主线程，
 *   并在提供 persistComputedHashes 时回写持久化，使后续冷启动彻底免重算。
 */
export async function resolveDiaryEmbedDetectionRows(
  rows: ReadonlyArray<{
    id: number
    date: string | Date
    updatedAt?: string | Date | null
    rawContent?: string | null
    embedContentHash?: string | null
  }>,
  options?: {
    chunkSize?: number
    persistComputedHashes?: (
      entries: Array<{ id: number; embedContentHash: string }>
    ) => Promise<void>
  }
): Promise<DiaryEmbedDetectionRow[]> {
  let hasMissingHash = false
  for (const row of rows) {
    if (!row.embedContentHash?.trim()) {
      hasMissingHash = true
      break
    }
  }
  if (!hasMissingHash) {
    return rows.map((row) => toDiaryEmbedDetectionRow(row))
  }

  const chunkSize = Math.max(1, options?.chunkSize ?? DEFAULT_EMBED_HASH_BACKFILL_CHUNK_SIZE)
  const resolvedRows: DiaryEmbedDetectionRow[] = new Array(rows.length)
  const computedToPersist: Array<{ id: number; embedContentHash: string }> = []
  let hashedInCurrentChunk = 0

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!
    const existing = row.embedContentHash?.trim() || ''
    if (existing) {
      resolvedRows[i] = toDiaryEmbedDetectionRow(row)
      continue
    }

    const detection = toDiaryEmbedDetectionRow(row)
    const computedHash = detection.contentHash
    computedToPersist.push({ id: row.id, embedContentHash: computedHash })
    resolvedRows[i] = detection
    hashedInCurrentChunk += 1

    if (hashedInCurrentChunk >= chunkSize && i + 1 < rows.length) {
      hashedInCurrentChunk = 0
      await yieldEmbedHashBackfillTick()
    }
  }

  if (computedToPersist.length > 0 && options?.persistComputedHashes) {
    try {
      await options.persistComputedHashes(computedToPersist)
    } catch (error) {
      logger.warn('[RagDiary] Failed to persist backfilled embed_content_hash:', error as Error)
    }
  }

  return resolvedRows
}

export function countPendingMemoriesAgainstLedger(
  liveRows: Array<{ id: string; content: string }>,
  ledgerBySourceId: Map<string, { contentHash: string; status: string }>
): number {
  let pending = 0
  for (const row of liveRows) {
    const hash = hashEmbedSourceContent(row.content)
    const ledger = ledgerBySourceId.get(row.id)
    if (!ledger || ledger.status !== 'embedded' || ledger.contentHash.trim() !== hash) {
      pending += 1
    }
  }
  return pending
}

const CHUNK_PREFIX_DATE_RE = /^\[(\d{4}-\d{2}-\d{2})(?:\s+日记(?::|\s*\||\])|\s*\||\])/

/** 从日记向量 metadata_json 或分块前缀（`[YYYY-MM-DD 日记:]` / `[YYYY-MM-DD | ...]`）提取日历日期 */
export function extractDiaryDateFromEmbedInput(input?: {
  metadataJson?: string | null
  chunkText?: string | null
}): string {
  const rawMeta = input?.metadataJson?.trim()
  if (rawMeta) {
    try {
      const parsed = JSON.parse(rawMeta) as Record<string, unknown>
      if (typeof parsed.date === 'string') {
        const day = parsed.date.trim().split('T')[0] ?? ''
        if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return day
      }
    } catch {
      /* ignore */
    }
  }
  const text = input?.chunkText ?? ''
  const match = text.match(CHUNK_PREFIX_DATE_RE)
  if (match?.[1]) return match[1]
  return ''
}

/** 筛选尚未嵌入或日记内容已更新、需重新嵌入的条目 */
export function filterUnindexedDiaries<
  T extends { id: unknown; date?: Date | string; updatedAt?: Date; contentHash?: string }
>(
  diaries: T[],
  embeddedIds: Set<string>,
  embeddedUpdatedAtMap: Map<string, number>,
  options?: {
    resolveSourceId?: (diary: T) => string
    embeddedContentHashMap?: Map<string, string>
    resolveContentHash?: (diary: T) => string | undefined
    /** 按 YYYY-MM-DD 日期兜底匹配（跨端或重建影子索引后 journals_index.id 漂移时识别已嵌入日记） */
    embeddedDateMap?: Map<string, { contentHash?: string; updatedAt?: number }>
  }
): T[] {
  const resolveSourceId = options?.resolveSourceId ?? ((d) => String(d.id))
  const embeddedContentHashMap = options?.embeddedContentHashMap
  const resolveContentHash = options?.resolveContentHash
  const embeddedDateMap = options?.embeddedDateMap

  return diaries.filter((d) => {
    const sId = resolveSourceId(d)
    const hasById = embeddedIds.has(sId)
    let fallbackDateEntry: { contentHash?: string; updatedAt?: number } | undefined
    if (embeddedDateMap && d.date != null) {
      const parsedDate = coerceDiaryCalendarDate(d.date)
      const dateKey = parsedDate ? formatLocalDate(parsedDate) : ''
      if (dateKey) {
        fallbackDateEntry = embeddedDateMap.get(dateKey)
      }
    }
    if (!hasById && !fallbackDateEntry) {
      return true
    }

    const ledgerHash =
      (hasById ? embeddedContentHashMap?.get(sId)?.trim() : undefined) ||
      fallbackDateEntry?.contentHash?.trim() ||
      ''
    if (ledgerHash) {
      const diaryHash = (resolveContentHash?.(d) ?? d.contentHash ?? '').trim()
      // 长度不同说明账本还是旧摘要算法，不能当成正文已改；改回按 updated_at 判断。
      if (diaryHash && ledgerHash.length === diaryHash.length) {
        return ledgerHash !== diaryHash
      }
    }

    const existingUpdatedAt =
      (hasById ? embeddedUpdatedAtMap.get(sId) : undefined) ?? fallbackDateEntry?.updatedAt
    if (existingUpdatedAt === undefined) {
      return true
    }
    if (d.updatedAt) {
      return d.updatedAt.getTime() > existingUpdatedAt
    }
    return false
  })
}

/** 记忆中心的条目是否来自日记 */
export function isDiaryRagEntry(sourceType?: string): boolean {
  return sourceType === 'diary'
}

/**
 * 记忆中心的条目能不能直接编辑。
 *
 * 伙伴记忆可以：编辑会把新内容写回 Memory JSONL 再重新嵌入，那一行 JSONL 就是事实来源。
 * 日记不行：日记正文才是事实来源，改切片不会回写正文，下一次补齐又会按正文重新生成、
 * 覆盖掉这次手改，而且账本的内容哈希会停在旧值。
 */
export function isRagEntryEditable(sourceType?: string): boolean {
  return !isDiaryRagEntry(sourceType) && sourceType !== 'graph_node'
}

export function canonicalizeEmbedLedgerSourceId(
  sourceType: string,
  sourceId: string,
  vaultId: string
): string {
  if (sourceType === 'diary' && isLegacyDiaryEmbeddingSourceId(sourceId) && vaultId.trim()) {
    try {
      return buildDiaryEmbeddingSourceId(vaultId, sourceId)
    } catch {
      return sourceId
    }
  }
  return sourceId
}

export function aggregateEmbedLedgerFromVectorRows(
  rows: EmbedLedgerVectorRow[]
): AggregatedEmbedLedgerRow[] {
  return aggregateEmbedLedgerFromVectorRowsWithCanonicalizer(rows, canonicalizeEmbedLedgerSourceId)
}
