import {
  resolveSessionDisabledToolIds,
  normalizeAssistantKind,
  buildEffectiveAssistantSystemPrompt,
  type AssistantKind
} from '@baishou/shared'
import {
  lookupAssistantForSession,
  type AssistantLookupRepoLike
} from './session-assistant-lookup.util'

export interface ResolvedAssistantRecord {
  name?: string | null
  systemPrompt?: string | null
  customSystemPrompt?: string | null
  assistantKind?: string | null
  contextWindow?: number | null
  compressTokenThreshold?: number | null
  compressKeepTurns?: number | null
  compressSystemPrompt?: string | null
  compressModelContextWindow?: number | null
  compressPreserveRecentTokens?: number | null
}

export interface SessionAssistantContext {
  effectiveSystemPrompt?: string
  assistantKind: AssistantKind
  mergedUserConfig: Record<string, unknown>
  resolvedAssistant?: ResolvedAssistantRecord | null
}

export async function resolveSessionAssistantContext(params: {
  sessionId: string
  sessionRepo: {
    getSessionById?: (
      id: string
    ) => Promise<{ assistantId?: string; vaultId?: string; vaultName?: string } | null>
    db?: unknown
    database?: unknown
  }
  assistantRepo?: AssistantLookupRepoLike
  userConfig?: Record<string, unknown>
  /** 调用方传入的默认人设（当会话未绑定助手或助手无自定义人设时作为回退） */
  systemPrompt?: string
  /** 已预取的会话对象，传入时不再重复调用 getSessionById */
  sessionObj?: { assistantId?: string; vaultId?: string; vaultName?: string } | null
}): Promise<SessionAssistantContext> {
  const sessionObj =
    params.sessionObj !== undefined
      ? params.sessionObj
      : await params.sessionRepo.getSessionById?.(params.sessionId)
  let mergedUserConfig = params.userConfig ?? {}
  let effectiveSystemPrompt = params.systemPrompt
  let assistantKind: AssistantKind = 'companion'
  let resolvedAssistant: ResolvedAssistantRecord | null = null

  if (sessionObj?.assistantId) {
    const ast = await lookupAssistantForSession({
      sessionRepo: params.sessionRepo,
      assistantRepo: params.assistantRepo,
      sessionObj,
      userConfig: mergedUserConfig,
      fallbackToDefaultAssistant: false
    })

    if (ast) {
      resolvedAssistant = ast
      assistantKind = normalizeAssistantKind(ast.assistantKind)
      const combined = buildEffectiveAssistantSystemPrompt(
        ast.systemPrompt,
        ast.customSystemPrompt,
        ast.name
      )
      if (combined) {
        effectiveSystemPrompt = combined
      }
      const inferredRecentCount = mergedUserConfig['recentCount'] === undefined ? 0 : undefined
      mergedUserConfig = {
        ...mergedUserConfig,
        ...(inferredRecentCount !== undefined ? { recentCount: inferredRecentCount } : {}),
        disabledToolIds: resolveSessionDisabledToolIds(
          Array.isArray(mergedUserConfig['disabledToolIds'])
            ? (mergedUserConfig['disabledToolIds'] as string[])
            : [],
          assistantKind
        )
      }
    }
  }

  return { effectiveSystemPrompt, assistantKind, mergedUserConfig, resolvedAssistant }
}
