import {
  DEFAULT_LATTE_ASSISTANT_ID,
  SYSTEM_LATTE_ASSISTANT_ID,
  deriveLegacyVaultId,
  isVaultId
} from '@baishou/shared'
import { AssistantRepository, type AppDatabase } from '@baishou/database'

export interface AssistantLookupRecord {
  id?: string
  vaultId?: string
  name?: string | null
  systemPrompt?: string | null
  customSystemPrompt?: string | null
  assistantKind?: string | null
  isDefault?: boolean | null
  contextWindow?: number | null
  compressTokenThreshold?: number | null
  compressKeepTurns?: number | null
  compressSystemPrompt?: string | null
  compressModelContextWindow?: number | null
  compressPreserveRecentTokens?: number | null
  updatedAt?: Date | number | string | null
}

export interface AssistantLookupRepoLike {
  findById: (
    id: string,
    vaultId?: string | null
  ) => Promise<AssistantLookupRecord | null | undefined>
  findAllAcrossVaults?: () => Promise<AssistantLookupRecord[]>
}

function normalizeCandidateVaultId(raw: unknown): string | null {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) return null
  return isVaultId(value) ? value : deriveLegacyVaultId(value)
}

function toTimestampMs(raw: Date | number | string | null | undefined): number {
  if (raw instanceof Date) {
    const ms = raw.getTime()
    return Number.isFinite(ms) ? ms : 0
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw)
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

function extractDrizzleDb(
  sessionRepo: { db?: unknown; database?: unknown } | null | undefined
): AppDatabase | null {
  if (!sessionRepo || typeof sessionRepo !== 'object') return null
  const candidate = sessionRepo.db ?? sessionRepo.database
  if (!candidate || typeof candidate !== 'object') return null
  if ('select' in candidate && typeof (candidate as { select?: unknown }).select === 'function') {
    return candidate as AppDatabase
  }
  return null
}

function buildTargetAssistantIds(linkedAssistantId: string | null): string[] {
  if (!linkedAssistantId) return []
  if (linkedAssistantId === 'default') {
    return ['default', SYSTEM_LATTE_ASSISTANT_ID, DEFAULT_LATTE_ASSISTANT_ID]
  }
  return [linkedAssistantId]
}

function pickBestMatchingRow(
  rows: AssistantLookupRecord[],
  targetIds: readonly string[],
  preferredVaultIds: readonly string[]
): AssistantLookupRecord | null {
  for (const targetId of targetIds) {
    const idMatches = rows.filter((row) => row.id === targetId)
    if (idMatches.length === 0) continue

    for (const vId of preferredVaultIds) {
      const exactVault = idMatches.find((row) => row.vaultId === vId)
      if (exactVault) return exactVault
    }

    const sorted = [...idMatches].sort(
      (a, b) => toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt)
    )
    if (sorted[0]) return sorted[0]
  }
  return null
}

/**
 * 跨历史 vault_id 漂移与缺省 Latte 回退的安全伙伴解析：
 * 1. 优先按 activeVaultId -> session.vaultId 精确查询；
 * 2. 若会话残留旧版 `'default'` / 名称派生 vault_id 导致 scoped 查询落空，跨仓按 id 回退对齐；
 * 3. 当 `fallbackToDefaultAssistant` 开启时，未绑定伙伴的会话自动回退到当前仓的默认 Latte 伙伴。
 */
export async function lookupAssistantForSession(params: {
  sessionRepo?: { db?: unknown; database?: unknown } | null
  assistantRepo?: AssistantLookupRepoLike
  sessionObj?: { assistantId?: string | null; vaultId?: string | null } | null
  userConfig?: Record<string, unknown>
  activeVaultId?: string | null
  fallbackToDefaultAssistant?: boolean
}): Promise<AssistantLookupRecord | null> {
  const rawActiveVault =
    params.activeVaultId ??
    (typeof params.userConfig?.['activeVaultId'] === 'string'
      ? (params.userConfig['activeVaultId'] as string)
      : null)
  const rawSessionVault = params.sessionObj?.vaultId ?? null

  const rawVaultCandidates: string[] = []
  for (const candidate of [rawActiveVault, rawSessionVault]) {
    const trimmed = typeof candidate === 'string' ? candidate.trim() : ''
    if (trimmed && !rawVaultCandidates.includes(trimmed)) {
      rawVaultCandidates.push(trimmed)
    }
  }

  const normalizedVaultCandidates: string[] = []
  for (const candidate of rawVaultCandidates) {
    const normalized = normalizeCandidateVaultId(candidate)
    if (normalized && !normalizedVaultCandidates.includes(normalized)) {
      normalizedVaultCandidates.push(normalized)
    }
  }

  const linkedAssistantId = params.sessionObj?.assistantId?.trim() || null
  const primaryIds = buildTargetAssistantIds(linkedAssistantId)
  const defaultIds = params.fallbackToDefaultAssistant
    ? [SYSTEM_LATTE_ASSISTANT_ID, DEFAULT_LATTE_ASSISTANT_ID]
    : []

  const db = extractDrizzleDb(params.sessionRepo)
  const repo: AssistantLookupRepoLike | null =
    params.assistantRepo ??
    (db ? new AssistantRepository(db, () => rawVaultCandidates[0] ?? null) : null)
  if (!repo) return null

  const tryScopedIds = async (ids: readonly string[]): Promise<AssistantLookupRecord | null> => {
    for (const id of ids) {
      if (params.assistantRepo) {
        const direct = await params.assistantRepo.findById(
          id,
          rawVaultCandidates[0] ?? rawSessionVault
        )
        if (direct) return direct
      }
      for (const vId of rawVaultCandidates) {
        const hit = await repo.findById(id, vId)
        if (hit) return hit
      }
    }
    return null
  }

  const scopedPrimary = await tryScopedIds(primaryIds)
  if (scopedPrimary) return scopedPrimary

  if (typeof repo.findAllAcrossVaults === 'function') {
    const allRows = await repo.findAllAcrossVaults()
    if (primaryIds.length > 0) {
      const acrossPrimary = pickBestMatchingRow(allRows, primaryIds, normalizedVaultCandidates)
      if (acrossPrimary) return acrossPrimary
    }

    if (params.fallbackToDefaultAssistant) {
      const scopedDefault = await tryScopedIds(defaultIds)
      if (scopedDefault) return scopedDefault

      const acrossDefault = pickBestMatchingRow(allRows, defaultIds, normalizedVaultCandidates)
      if (acrossDefault) return acrossDefault

      const defaultFlagged = [...allRows]
        .filter((row) => row.isDefault === true)
        .sort((a, b) => toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt))
      if (defaultFlagged[0]) return defaultFlagged[0]
    }
    return null
  }

  if (params.fallbackToDefaultAssistant) {
    return tryScopedIds(defaultIds)
  }
  return null
}

function readOptionalFiniteInt(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined
  const num = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(num)) return undefined
  return Math.floor(num)
}

export function readUserConfigCompressionFallback(
  userConfig?: Record<string, unknown>
): Partial<AssistantLookupRecord> | null {
  if (!userConfig) return null
  const compressTokenThreshold = readOptionalFiniteInt(userConfig['compressTokenThreshold'])
  const compressKeepTurns = readOptionalFiniteInt(userConfig['compressKeepTurns'])
  const compressModelContextWindow = readOptionalFiniteInt(userConfig['compressModelContextWindow'])
  const compressPreserveRecentTokens = readOptionalFiniteInt(
    userConfig['compressPreserveRecentTokens']
  )
  const compressSystemPrompt =
    typeof userConfig['compressSystemPrompt'] === 'string'
      ? userConfig['compressSystemPrompt']
      : undefined

  if (
    compressTokenThreshold === undefined &&
    compressKeepTurns === undefined &&
    compressModelContextWindow === undefined &&
    compressPreserveRecentTokens === undefined &&
    compressSystemPrompt === undefined
  ) {
    return null
  }

  return {
    ...(compressTokenThreshold !== undefined ? { compressTokenThreshold } : {}),
    ...(compressKeepTurns !== undefined ? { compressKeepTurns } : {}),
    ...(compressModelContextWindow !== undefined ? { compressModelContextWindow } : {}),
    ...(compressPreserveRecentTokens !== undefined ? { compressPreserveRecentTokens } : {}),
    ...(compressSystemPrompt !== undefined ? { compressSystemPrompt } : {})
  }
}
