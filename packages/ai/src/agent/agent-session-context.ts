import {
  createAgentStreamAbortError,
  isAutoInjectCurrentTimeEnabled,
  resolveVaultIdentity,
  type AssistantKind
} from '@baishou/shared'
import {
  estimateContextTokensForTrigger,
  estimateEnabledToolsTokens,
  estimateTokensSinceLastSnapshot,
  resolveSessionCompressionConfig,
  resolveCompressionTrigger,
  usableContextTokens
} from './context-compression.utils'
import {
  shouldCountTokensSinceLastSnapshot,
  shouldEvaluateCompressionAfterResend
} from './agent-session-recompress.util'
import { COMPRESSION_MESSAGE_FETCH_LIMIT } from './compression.constants'
import { ContextCompressorService } from './context-compressor.service'
import { ContextWindowBuilder } from './context-window.builder'
import { coordinateIncomingTurnWithPrecompute } from './idle-compaction-precompute.service'
import { MessageAdapter, type MessageWithParts } from './message.adapter'
import {
  resolveSessionAssistantContext,
  type ResolvedAssistantRecord
} from './session-assistant-context.util'
import { loadSessionMessagesAlignedWithSnapshots } from './session-message-window.loader'
import { ensureSessionSnapshotsRestored } from './session-snapshot-restore'
import type { SessionCompressionConfig } from './context-compression.types'
import { runCompressionSaveDiaryLifecycle } from '../baishou-agent-gate/compression-save-diary.lifecycle'
import {
  prepareSystemPromptWithEpoch,
  replaceEpochBaselineAfterCompression
} from '../session-runtime/context-epoch'
import { resolveEffectiveProviderType } from '../providers/opencodego/opencodego.model-protocol'
import { logger } from '@baishou/shared'
import type { IBaishouAgentGate } from '../baishou-agent-gate/baishou-agent-gate.service'
import type { StreamChatOptions } from './agent-session.types'
import {
  buildMiddlewareChain,
  wrapLanguageModelWithMiddlewares,
  type ProviderType
} from '../middleware/middleware-factory'

export interface ResolvedAgentSessionMetadata {
  mergedUserConfig: Record<string, unknown>
  effectiveSystemPrompt?: string
  assistantKind: AssistantKind
  injectMessageTime: boolean
  configRecentCount: number
  vaultId: string
  vaultName: string
  saveDiaryBeforeCompression: (messages: MessageWithParts[]) => Promise<void>
  sessionObj?: {
    vaultId?: string | null
    vaultName?: string | null
    assistantId?: string | null
    modelId?: string | null
    instructionState?: string | null
  } | null
  resolvedAssistant?: ResolvedAssistantRecord | null
}

export interface PrefetchedAgentSessionContextInputs {
  compressionConfig: SessionCompressionConfig
  sessionMessages: MessageWithParts[]
  snapshotForWindow: Awaited<ReturnType<typeof ensureSessionSnapshotsRestored>>
}

export async function resolveAgentSessionMetadata(input: {
  options: StreamChatOptions
  sessionAgentGate?: IBaishouAgentGate
}): Promise<ResolvedAgentSessionMetadata> {
  const { options, sessionAgentGate } = input
  const {
    sessionId,
    sessionRepo,
    systemPrompt,
    userConfig,
    resolveVaultDisplayName,
    diarySearcher
  } = options

  const sessionObj = await sessionRepo.getSessionById?.(sessionId)
  const { mergedUserConfig, effectiveSystemPrompt, assistantKind, resolvedAssistant } =
    await resolveSessionAssistantContext({
      sessionId,
      sessionRepo: sessionRepo as Parameters<
        typeof resolveSessionAssistantContext
      >[0]['sessionRepo'],
      userConfig: userConfig || {},
      systemPrompt,
      sessionObj
    })

  const injectMessageTime = isAutoInjectCurrentTimeEnabled(
    Array.isArray(mergedUserConfig['disabledToolIds'])
      ? (mergedUserConfig['disabledToolIds'] as string[])
      : undefined
  )

  const configRecentCount =
    typeof mergedUserConfig['recentCount'] === 'number' ? mergedUserConfig['recentCount'] : 0

  const vaultIdentity = resolveVaultIdentity({
    vaultId: sessionObj?.vaultId,
    vaultName: sessionObj?.vaultName,
    resolveNameById: resolveVaultDisplayName,
    defaultName: 'Personal'
  })
  const vaultId = vaultIdentity.id
  const vaultName = vaultIdentity.name
  const saveDiaryBeforeCompression = async (messages: MessageWithParts[]) => {
    await runCompressionSaveDiaryLifecycle({
      agentGate: sessionAgentGate,
      diarySearcher,
      sessionId,
      vaultName,
      messages
    })
  }

  return {
    mergedUserConfig,
    effectiveSystemPrompt,
    assistantKind,
    injectMessageTime,
    configRecentCount,
    vaultId,
    vaultName,
    saveDiaryBeforeCompression,
    sessionObj,
    resolvedAssistant
  }
}

export async function prefetchAgentSessionContextInputs(
  options: StreamChatOptions,
  metadata?: ResolvedAgentSessionMetadata
): Promise<PrefetchedAgentSessionContextInputs> {
  const { sessionId, sessionRepo, snapshotRepo, forceRecompress } = options
  const effectiveUserConfig = metadata?.mergedUserConfig ?? options.userConfig
  const locale =
    typeof effectiveUserConfig?.['locale'] === 'string'
      ? (effectiveUserConfig['locale'] as string)
      : undefined
  const activeModelId = options.modelId?.trim() || undefined
  const preloaded =
    metadata && 'sessionObj' in metadata
      ? {
          session: metadata.sessionObj,
          ...(activeModelId ? { modelId: activeModelId } : {}),
          assistant: metadata.resolvedAssistant,
          ...(effectiveUserConfig ? { userConfig: effectiveUserConfig } : {}),
          ...(locale ? { locale } : {})
        }
      : activeModelId || effectiveUserConfig || locale
        ? {
            ...(activeModelId ? { modelId: activeModelId } : {}),
            ...(effectiveUserConfig ? { userConfig: effectiveUserConfig } : {}),
            ...(locale ? { locale } : {})
          }
        : undefined

  const [compressionConfig, existingSnapshot] = await Promise.all([
    resolveSessionCompressionConfig(sessionId, sessionRepo, preloaded),
    snapshotRepo.getLatestSnapshot(sessionId)
  ])

  if (existingSnapshot) {
    const sessionMessages = await loadSessionMessagesAlignedWithSnapshots(
      sessionRepo,
      sessionId,
      [existingSnapshot],
      {
        anchorLowerBoundOnly: true,
        ...(options.userMessageId ? { requiredMessageId: options.userMessageId } : {})
      }
    )
    return {
      compressionConfig,
      sessionMessages,
      snapshotForWindow: existingSnapshot
    }
  }

  const initialMessages = (await sessionRepo.getMessagesBySession(
    sessionId,
    COMPRESSION_MESSAGE_FETCH_LIMIT
  )) as MessageWithParts[]

  const snapshotForWindow = await ensureSessionSnapshotsRestored(
    sessionId,
    snapshotRepo,
    sessionRepo,
    {
      restoreSynthesizedFromMarkers: forceRecompress !== true,
      prefetchedMessages: initialMessages
    }
  )

  const sessionMessages = await loadSessionMessagesAlignedWithSnapshots(
    sessionRepo,
    sessionId,
    [snapshotForWindow],
    { initialMessages }
  )

  return {
    compressionConfig,
    sessionMessages,
    snapshotForWindow
  }
}

export async function prepareAgentSessionContext(input: {
  options: StreamChatOptions
  sessionAgentGate?: IBaishouAgentGate
  prebuiltMetadata?: ResolvedAgentSessionMetadata
  builtSystemPrompt?: string
  enabledTools?: Record<string, unknown>
  prefetchedContextInputs?: PrefetchedAgentSessionContextInputs
}): Promise<{
  model: ReturnType<typeof wrapLanguageModelWithMiddlewares>
  effectiveProviderType: string
  messagesForModel: Awaited<ReturnType<typeof MessageAdapter.toVercelMessages>>
  dbHistory: Awaited<ReturnType<typeof ContextWindowBuilder.buildFromMessages>>
  mergedUserConfig: Record<string, unknown>
  effectiveSystemPrompt?: string
  assistantKind: AssistantKind
  injectMessageTime: boolean
  configRecentCount: number
  vaultId: string
  vaultName: string
  saveDiaryBeforeCompression: (messages: MessageWithParts[]) => Promise<void>
  compressedDuringPrepare: boolean
}> {
  const {
    options,
    sessionAgentGate,
    prebuiltMetadata,
    builtSystemPrompt,
    enabledTools,
    prefetchedContextInputs
  } = input
  const {
    sessionId,
    provider,
    modelId,
    sessionRepo,
    snapshotRepo,
    abortSignal,
    userMessageId,
    streamClaimGeneration,
    forceRecompress,
    flushSessionToDisk
  } = options

  const baseModel = provider.getLanguageModel(modelId, { sessionId })
  const effectiveProviderType = resolveEffectiveProviderType(
    provider.config?.type || 'openai',
    modelId
  )
  const model = wrapLanguageModelWithMiddlewares(baseModel, {
    providerType: effectiveProviderType,
    providerId: provider.config?.id,
    modelId,
    sessionId,
    baseUrl: provider.config?.baseUrl
  })

  const metadata =
    prebuiltMetadata ??
    (await resolveAgentSessionMetadata({
      options,
      sessionAgentGate
    }))
  const {
    mergedUserConfig,
    effectiveSystemPrompt,
    assistantKind,
    injectMessageTime,
    configRecentCount,
    vaultId,
    vaultName,
    saveDiaryBeforeCompression
  } = metadata
  const systemPromptForTokens = builtSystemPrompt || effectiveSystemPrompt
  const toolsTokens = estimateEnabledToolsTokens(enabledTools)
  const sessionAssistantId = metadata.sessionObj?.assistantId ?? null
  const configuredCompressionModelId =
    typeof mergedUserConfig['compressionModelId'] === 'string' &&
    mergedUserConfig['compressionModelId'].trim()
      ? mergedUserConfig['compressionModelId'].trim()
      : undefined

  const initialInputs =
    prefetchedContextInputs ?? (await prefetchAgentSessionContextInputs(options, metadata))
  const compressionConfig = initialInputs.compressionConfig
  let sessionMessages = initialInputs.sessionMessages
  let snapshotForWindow = initialInputs.snapshotForWindow
  let compressedDuringPrepare = false

  const loadSessionMessages = async (anchorSnapshot = snapshotForWindow) =>
    loadSessionMessagesAlignedWithSnapshots(sessionRepo, sessionId, [anchorSnapshot], {
      anchorLowerBoundOnly: Boolean(anchorSnapshot),
      ...(userMessageId ? { requiredMessageId: userMessageId } : {})
    })

  {
    if (abortSignal?.aborted) {
      throw createAgentStreamAbortError()
    }

    const usableWindow = usableContextTokens(
      compressionConfig.modelContextWindow ?? 0,
      compressionConfig.reservedTokens
    )
    const canCompress =
      Boolean(compressionConfig.force) || compressionConfig.threshold > 0 || usableWindow > 0
    const countTokensSinceLastSnapshot = shouldCountTokensSinceLastSnapshot({
      forceRecompress,
      hasCompressionSnapshot: Boolean(snapshotForWindow),
      force: compressionConfig.force
    })
    const evaluateContextTokens = (
      messages: MessageWithParts[],
      calibrateWithLastRoundUsage: boolean
    ) =>
      countTokensSinceLastSnapshot && snapshotForWindow
        ? estimateTokensSinceLastSnapshot(messages, snapshotForWindow)
        : estimateContextTokensForTrigger(messages, snapshotForWindow, {
            recentCount: configRecentCount,
            systemPrompt: systemPromptForTokens,
            toolsTokens,
            calibrateWithLastRoundUsage
          })

    let contextTokens = canCompress ? evaluateContextTokens(sessionMessages, true) : 0
    let calibrateWithUsageForCompressor = true
    const exceedsThreshold =
      canCompress && resolveCompressionTrigger(contextTokens, compressionConfig)
    const shouldEvaluateCompression =
      canCompress &&
      shouldEvaluateCompressionAfterResend({
        forceRecompress,
        hasCompressionSnapshot: Boolean(snapshotForWindow),
        force: compressionConfig.force,
        exceedsThreshold
      })

    if (!shouldEvaluateCompression) {
      await coordinateIncomingTurnWithPrecompute({
        sessionId,
        assistantId: sessionAssistantId,
        reachedHardThreshold: false,
        abortSignal
      })
    } else {
      if (!resolveCompressionTrigger(contextTokens, compressionConfig)) {
        await coordinateIncomingTurnWithPrecompute({
          sessionId,
          assistantId: sessionAssistantId,
          reachedHardThreshold: false,
          abortSignal
        })
      }

      if (
        resolveCompressionTrigger(contextTokens, compressionConfig) &&
        !compressionConfig.force &&
        !countTokensSinceLastSnapshot
      ) {
        const prePruned = await ContextCompressorService.runPrune(
          sessionRepo,
          sessionId,
          sessionMessages,
          {
            flushSessionToDisk,
            mode: 'pre-compress',
            keepTurns: compressionConfig.keepTurns
          }
        )
        if (prePruned > 0) {
          sessionMessages = await loadSessionMessages()
          calibrateWithUsageForCompressor = false
          contextTokens = evaluateContextTokens(sessionMessages, false)
          if (!resolveCompressionTrigger(contextTokens, compressionConfig)) {
            await coordinateIncomingTurnWithPrecompute({
              sessionId,
              assistantId: sessionAssistantId,
              reachedHardThreshold: false,
              abortSignal
            })
            logger.info(
              `[AgentSessionService] Stage-1 lossless tool prune reduced context to ~${contextTokens} tokens (<= threshold ${compressionConfig.threshold}); skipping LLM summary compaction.`
            )
          }
        }
      }

      if (resolveCompressionTrigger(contextTokens, compressionConfig)) {
        await coordinateIncomingTurnWithPrecompute({
          sessionId,
          assistantId: sessionAssistantId,
          reachedHardThreshold: true,
          abortSignal
        })

        const systemPromptForCompaction = builtSystemPrompt
          ? prepareSystemPromptWithEpoch({ sessionId, fullSystemPrompt: builtSystemPrompt })
              .systemPrompt
          : effectiveSystemPrompt

        logger.info(
          `[AgentSessionService] Context ~${contextTokens} tokens hit compression trigger (threshold=${compressionConfig.threshold}, window=${compressionConfig.modelContextWindow ?? 0}, force=${Boolean(compressionConfig.force)}), compressing before request.`
        )
        const compressed = await ContextCompressorService.tryCompress(
          provider,
          modelId,
          sessionRepo,
          snapshotRepo,
          sessionId,
          compressionConfig,
          resolveEffectiveProviderType(provider.config?.type ?? '', modelId),
          {
            ...(userMessageId ? { triggerUserMessageId: userMessageId } : {}),
            abortSignal,
            streamClaimGeneration,
            wrapMessageTime: injectMessageTime,
            prefetchedMessages: sessionMessages,
            recentCount: configRecentCount,
            systemPrompt: systemPromptForCompaction,
            enabledTools,
            toolsTokens,
            calibrateWithLastRoundUsage: calibrateWithUsageForCompressor,
            userConfig: mergedUserConfig,
            assistantId: sessionAssistantId,
            dialogueModelId: modelId,
            compressionModelId: configuredCompressionModelId,
            countTokensSinceLastSnapshot
          }
        )
        if (abortSignal?.aborted) {
          throw createAgentStreamAbortError()
        }
        if (compressed) {
          compressedDuringPrepare = true
          snapshotForWindow = await snapshotRepo.getLatestSnapshot(sessionId)
          sessionMessages = await loadSessionMessages(snapshotForWindow)
          await ContextCompressorService.runPrune(sessionRepo, sessionId, sessionMessages, {
            flushSessionToDisk
          })
          sessionMessages = await loadSessionMessages(snapshotForWindow)
          replaceEpochBaselineAfterCompression(sessionId, '')
        }
      }
    }
  }

  if (userMessageId && !sessionMessages.some((message) => message.id === userMessageId)) {
    sessionMessages = await loadSessionMessages()
  }

  const targetUserMsg = userMessageId
    ? sessionMessages.find((message) => message.id === userMessageId)
    : undefined
  const upToOrderIndex = targetUserMsg?.orderIndex

  const dbHistory = await ContextWindowBuilder.buildFromMessages(
    sessionId,
    snapshotRepo,
    sessionMessages,
    {
      recentCount: configRecentCount,
      ...(userMessageId ? { requiredMessageId: userMessageId } : {}),
      ...(upToOrderIndex !== undefined ? { upToOrderIndex } : {})
    },
    snapshotForWindow
  )
  const coreMessages = await MessageAdapter.toVercelMessages(
    dbHistory,
    modelId,
    effectiveProviderType,
    { wrapMessageTime: injectMessageTime }
  )

  if (userMessageId && !dbHistory.some((message) => message.id === userMessageId)) {
    throw new Error('无法发送：用户消息未加载到上下文，请重试')
  }

  const providerType = effectiveProviderType as ProviderType
  const messageMiddlewareChain = buildMiddlewareChain(providerType)
  const messagesForModel = messageMiddlewareChain.isEmpty
    ? coreMessages
    : messageMiddlewareChain.apply(coreMessages)

  return {
    model,
    effectiveProviderType,
    messagesForModel,
    dbHistory,
    mergedUserConfig,
    effectiveSystemPrompt,
    assistantKind,
    injectMessageTime,
    configRecentCount,
    vaultId,
    vaultName,
    saveDiaryBeforeCompression,
    compressedDuringPrepare
  }
}
