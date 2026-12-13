import type { SessionRepository } from '@baishou/database'
import {
  DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
  DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD,
  DEFAULT_MODEL_CONTEXT_WINDOW,
  getModelContextWindow
} from '@baishou/shared'
import type { SessionCompressionConfig } from './context-compression.types'
import {
  lookupAssistantForSession,
  readUserConfigCompressionFallback,
  type AssistantLookupRecord,
  type AssistantLookupRepoLike
} from './session-assistant-lookup.util'

export { DEFAULT_MODEL_CONTEXT_WINDOW, getModelContextWindow }

const MIN_PRESERVE_RECENT_TOKENS = 4_000
const MAX_PRESERVE_RECENT_TOKENS = 60_000

/**
 * 保留区（keepTurns）的动态 token 预算：
 * 随显式阈值或模型可用窗口按 30% 弹性伸缩（夹在 4k ~ 60k），
 * 避免默认保留 6 轮在 20w 阈值下被过小的固定上限（旧版 8k）提前吞掉。
 */
export function preserveRecentTokenBudget(config: SessionCompressionConfig): number {
  if (config.preserveRecentTokens != null && config.preserveRecentTokens > 0) {
    return config.preserveRecentTokens
  }
  const usable = usableContextTokens(
    config.modelContextWindow ?? DEFAULT_MODEL_CONTEXT_WINDOW,
    config.reservedTokens
  )
  const budgetBase = config.threshold > 0 ? config.threshold : usable
  if (budgetBase <= 0) return MAX_PRESERVE_RECENT_TOKENS
  return Math.min(
    MAX_PRESERVE_RECENT_TOKENS,
    Math.max(MIN_PRESERVE_RECENT_TOKENS, Math.floor(budgetBase * 0.3))
  )
}

/** 从伙伴记录读取压缩阈值；缺失或历史 <= 0（旧版关闭态）统一平滑回退至默认阈值 200,000 */
export function readCompressTokenThreshold(
  assistant: { compressTokenThreshold?: number | null } | null | undefined
): number {
  const raw = assistant?.compressTokenThreshold
  if (raw == null) return DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD
  return Math.floor(n)
}

/** 为压缩调用预留的 token（输出 + 系统提示 + 工具）：窗口的 20%，夹在 8k–40k */
export function reservedTokensFor(window: number): number {
  if (window <= 0) return 0
  return Math.min(40_000, Math.max(8_000, Math.floor(window * 0.2)))
}

/** 可用上下文 token：window - reserved */
export function usableContextTokens(window: number, reserved?: number): number {
  if (window <= 0) return 0
  const r = reserved ?? reservedTokensFor(window)
  return Math.max(0, window - r)
}

/**
 * 自动压缩触发判定（始终开启自动压缩）：
 * - 用户显式正数阈值优先；
 * - 若传入 <= 0（历史关闭态兼容），统一按默认阈值 200,000 判定；
 * - force 为 true 时强制触发。
 */
export function resolveCompressionTrigger(
  currentContextTokens: number,
  config: SessionCompressionConfig
): boolean {
  if (config.force) return true

  const effectiveThreshold =
    config.threshold > 0 ? config.threshold : DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD
  return currentContextTokens > effectiveThreshold
}

export interface PreloadedCompressionContext {
  session?: {
    vaultId?: string | null
    assistantId?: string | null
    modelId?: string | null
  } | null
  /** 当前请求实际使用的对话/压缩模型 ID（优先于历史会话里可能过期的 session.modelId） */
  modelId?: string | null
  assistant?: {
    compressTokenThreshold?: number | null
    compressKeepTurns?: number | null
    compressSystemPrompt?: string | null
    compressModelContextWindow?: number | null
    compressPreserveRecentTokens?: number | null
  } | null
  assistantRepo?: AssistantLookupRepoLike
  userConfig?: Record<string, unknown>
  activeVaultId?: string | null
  locale?: string
}

export async function resolveSessionCompressionConfig(
  sessionId: string,
  sessionRepo: SessionRepository,
  preloaded?: PreloadedCompressionContext
): Promise<SessionCompressionConfig> {
  const userConfigFallback = readUserConfigCompressionFallback(preloaded?.userConfig)
  try {
    const session =
      preloaded && 'session' in preloaded
        ? preloaded.session
        : await sessionRepo.getSessionById?.(sessionId)

    let ast: Partial<AssistantLookupRecord> | null = preloaded?.assistant ?? null
    if (!ast) {
      ast = await lookupAssistantForSession({
        sessionRepo: sessionRepo as unknown as { db?: unknown; database?: unknown },
        assistantRepo: preloaded?.assistantRepo,
        sessionObj: session,
        userConfig: preloaded?.userConfig,
        activeVaultId: preloaded?.activeVaultId,
        fallbackToDefaultAssistant: true
      })
    }
    const effectiveAst: Partial<AssistantLookupRecord> | null = ast
      ? { ...userConfigFallback, ...ast }
      : userConfigFallback

    const effectiveModelId = preloaded?.modelId?.trim() || session?.modelId
    const modelContextWindow = getModelContextWindow(
      effectiveModelId,
      effectiveAst?.compressModelContextWindow ?? null
    )
    const reserved = reservedTokensFor(modelContextWindow)
    const preserveRecentTokens =
      effectiveAst?.compressPreserveRecentTokens != null &&
      effectiveAst.compressPreserveRecentTokens > 0
        ? effectiveAst.compressPreserveRecentTokens
        : undefined

    return {
      threshold: readCompressTokenThreshold(effectiveAst),
      keepTurns: effectiveAst?.compressKeepTurns ?? DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
      systemPrompt: effectiveAst?.compressSystemPrompt?.trim() || undefined,
      ...(preloaded?.locale ? { locale: preloaded.locale } : {}),
      modelContextWindow,
      reservedTokens: reserved,
      preserveRecentTokens
    }
  } catch {
    const effectiveModelId = preloaded?.modelId?.trim() || preloaded?.session?.modelId
    const modelContextWindow = getModelContextWindow(
      effectiveModelId,
      userConfigFallback?.compressModelContextWindow ?? null
    )
    const preserveRecentTokens =
      userConfigFallback?.compressPreserveRecentTokens != null &&
      userConfigFallback.compressPreserveRecentTokens > 0
        ? userConfigFallback.compressPreserveRecentTokens
        : undefined
    return {
      threshold: readCompressTokenThreshold(userConfigFallback),
      keepTurns: userConfigFallback?.compressKeepTurns ?? DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
      systemPrompt: userConfigFallback?.compressSystemPrompt?.trim() || undefined,
      ...(preloaded?.locale ? { locale: preloaded.locale } : {}),
      modelContextWindow,
      reservedTokens: reservedTokensFor(modelContextWindow),
      preserveRecentTokens
    }
  }
}
