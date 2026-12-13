import {
  isGraphNodeRagEntry,
  parseGraphNodeEmbeddingId,
  resolveRagVectorKind,
  splitGraphNodeCardText,
  timestampToMillis,
  type RagVectorKind
} from '@baishou/shared'

export interface RagEntryPreviewSource {
  embeddingId?: string
  text?: string
  modelId?: string
  createdAt?: number
  sourceType?: string
  similarity?: number
  sourceId?: string
  tags?: string[]
  sourceSessionId?: string | null
  memoryCreatedAt?: number
  memoryUpdatedAt?: number
  isManual?: boolean
}

export interface RagEntryPreviewMeta {
  fullText: string
  charCount: number
  kind: RagVectorKind | null
  isGraphNode: boolean
  nodeCard: { name: string; summary: string } | null
  headline: string | null
  diaryDate: string | null
  recordedAtText: string | null
  updatedAtText: string | null
  modelId: string | null
  similarityPct: number | null
  sourceRefText: string | null
  tags: string[]
}

const DIARY_HEADER_DATE_RE = /^\s*\[(\d{4}-\d{2}-\d{2})/

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatFullPreviewDateTime(ts: number | undefined): string | null {
  if (ts == null || !Number.isFinite(ts) || ts <= 0) return null
  const ms = timestampToMillis(ts)
  if (ms == null || !Number.isFinite(ms)) return null
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return null
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function formatFullPreviewDate(ts: number | undefined): string | null {
  if (ts == null || !Number.isFinite(ts) || ts <= 0) return null
  const ms = timestampToMillis(ts)
  if (ms == null || !Number.isFinite(ms)) return null
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return null
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function formatCompactRefId(raw: string | null | undefined): string | null {
  if (!raw) return null
  let clean = raw.trim()
  if (!clean) return null
  const graphId = parseGraphNodeEmbeddingId(clean)
  if (graphId) {
    clean = graphId
  } else if (clean.startsWith('graph-node:')) {
    clean = clean.slice('graph-node:'.length)
  } else if (clean.includes(':')) {
    const afterColon = clean.slice(clean.lastIndexOf(':') + 1).trim()
    if (afterColon) clean = afterColon
  }
  if (clean.length > 18) {
    return `${clean.slice(0, 8)}…${clean.slice(-4)}`
  }
  return clean
}

export function parseGraphPreviewAliases(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean)
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed.map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean)
      }
    } catch {
      return raw
        .split(/[，,]/)
        .map((s) => s.trim())
        .filter(Boolean)
    }
  }
  return []
}

export function deriveRagEntryPreviewMeta(
  entry: RagEntryPreviewSource | null | undefined,
  fallbackText = ''
): RagEntryPreviewMeta {
  const fullText = entry?.text ?? fallbackText
  const charCount = Array.from(fullText.trim()).length
  const kind = entry
    ? resolveRagVectorKind({
        sourceType: entry.sourceType,
        isManual: entry.isManual
      })
    : null
  const isGraphNode = isGraphNodeRagEntry(entry?.sourceType)
  const nodeCard = isGraphNode ? splitGraphNodeCardText(fullText) : null

  const headerDateMatch = kind === 'diary' ? DIARY_HEADER_DATE_RE.exec(fullText) : null
  const diaryDate =
    kind === 'diary' ? (headerDateMatch?.[1] ?? formatFullPreviewDate(entry?.createdAt)) : null

  const headline = nodeCard?.name || diaryDate || null

  const primaryTs = entry?.memoryCreatedAt ?? entry?.createdAt
  const recordedAtText = kind === 'diary' ? null : formatFullPreviewDateTime(primaryTs)

  const hasDistinctUpdate =
    entry?.memoryUpdatedAt != null &&
    entry.memoryUpdatedAt > 0 &&
    entry.memoryUpdatedAt !== primaryTs
  const updatedAtText = hasDistinctUpdate ? formatFullPreviewDateTime(entry?.memoryUpdatedAt) : null

  const modelId =
    entry?.modelId && entry.modelId.trim() && entry.modelId !== 'unknown'
      ? entry.modelId.trim()
      : null

  const similarityPct =
    typeof entry?.similarity === 'number' && Number.isFinite(entry.similarity)
      ? Math.round(entry.similarity * 100)
      : null

  const rawRef = entry?.sourceSessionId || entry?.sourceId || entry?.embeddingId
  const compactRef = formatCompactRefId(rawRef)
  const sourceRefText =
    compactRef && compactRef !== diaryDate && compactRef !== nodeCard?.name ? compactRef : null

  const tags = Array.isArray(entry?.tags) ? entry.tags.map((tag) => tag.trim()).filter(Boolean) : []

  return {
    fullText,
    charCount,
    kind,
    isGraphNode,
    nodeCard,
    headline,
    diaryDate,
    recordedAtText,
    updatedAtText,
    modelId,
    similarityPct,
    sourceRefText,
    tags
  }
}
