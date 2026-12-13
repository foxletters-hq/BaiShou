import { useCallback, useMemo, type Dispatch, type SetStateAction } from 'react'
import { AppState } from 'react-native'
import { useAgentGateInboxStore, useAgentStore } from '@baishou/store'
import {
  isAgentStreamSessionBusy,
  truncateSessionAfterOrderIndex,
  truncateOptionsWithDiskFlush
} from '@baishou/ai'
import { cleanupAttachmentsForParts } from '@baishou/core-mobile'
import { logger } from '@baishou/shared'
import { stopAllAgentMarkdownRevealing } from '@baishou/ui/native'

import { useBaishou } from '../providers/BaishouProvider'
import { agentDbRuntimeRef } from '../services/mobile-agent-db-runtime-ref'
import { runMobileAgentDbWrite } from '../services/mobile-agent-db-write.util'
import { sessionFileWatcher } from '../services/session-file-watcher.service'
import { mapSessionMessageFromDb } from '../utils/map-session-message.util'
import { mobileSessionMetaCache } from '../utils/mobile-session-cache'
import { resolveMobileActiveVaultId } from '../utils/mobile-session-vault.util'
import {
  type AgentStreamRefs,
  type RefreshSessionMessagesFn,
  type TokenUsage
} from './useAgentStream-types'
import { applyTokenUsage } from './useAgentStream.util'
import {
  ensureAssistantTurnPresentInStore,
  type CompletedStreamSnapshot
} from './useAgentStream-finish.helpers'

interface UseAgentStreamFinishOptions {
  refs: AgentStreamRefs
  refreshSessionMessages?: RefreshSessionMessagesFn
  onInvalidateSessionMessages?: (sessionId: string) => void
  setTokenUsage: Dispatch<SetStateAction<TokenUsage>>
  setIsStreaming: (value: boolean) => void
  setStreamingSessionId?: (sessionId: string | null) => void
  resetStreamingBuffers?: () => void
  isActiveSession: (sessionId: string) => boolean
  flushStreamingDisplayBuffers: () => void
  beginStreamBridgeHandoff: () => void
  releaseRetryAction: () => void
}

const OPTIMISTIC_FALLBACK_RESYNC_DELAY_MS = 350

export function useAgentStreamFinish({
  refs,
  refreshSessionMessages,
  onInvalidateSessionMessages,
  setTokenUsage,
  setIsStreaming,
  setStreamingSessionId,
  resetStreamingBuffers,
  isActiveSession,
  flushStreamingDisplayBuffers,
  beginStreamBridgeHandoff,
  releaseRetryAction
}: UseAgentStreamFinishOptions) {
  const addMessage = useAgentStore((s) => s.addMessage)
  const clearSession = useAgentStore((s) => s.clearSession)
  const setLoading = useAgentStore((s) => s.setLoading)
  const { services } = useBaishou()

  const {
    reloadInFlightRef,
    retryEpochRef,
    streamFinalizeLockRef,
    finishStreamPassRef,
    finishStreamInFlightRef,
    streamAbortRef,
    streamingTextDisplayRef,
    streamingReasoningDisplayRef,
    timelineRef,
    pendingRetryReleaseEpochRef,
    isStreamingRef,
    isScreenFocusedRef,
    streamingSessionIdRef
  } = refs

  const syncTokenUsageFromSession = useCallback(
    async (sessionId: string, options?: { forceFromDb?: boolean }) => {
      const liveSessionRepo = agentDbRuntimeRef.current?.sessionRepo ?? services?.sessionRepo
      if (!liveSessionRepo) return
      if (!isActiveSession(sessionId)) return

      const vaultId = services ? resolveMobileActiveVaultId(services) : null
      if (!options?.forceFromDb && vaultId) {
        const cached = mobileSessionMetaCache.get(vaultId, sessionId)
        if (cached && cached.totalInputTokens != null) {
          setTokenUsage((prev) =>
            applyTokenUsage(prev, {
              inputTokens: cached.totalInputTokens ?? 0,
              outputTokens: cached.totalOutputTokens ?? 0,
              cacheReadInputTokens: cached.totalCacheReadInputTokens ?? 0,
              cacheWriteInputTokens: cached.totalCacheWriteInputTokens ?? 0,
              totalCostMicros: cached.totalCostMicros ?? 0
            })
          )
          return
        }
      }

      const session = await liveSessionRepo.getSessionById(sessionId)
      if (!session) return
      if (vaultId) {
        mobileSessionMetaCache.set({
          id: sessionId,
          vaultId,
          assistantId: session.assistantId ?? null,
          providerId: session.providerId ?? null,
          modelId: session.modelId ?? null,
          totalInputTokens: session.totalInputTokens ?? 0,
          totalOutputTokens: session.totalOutputTokens ?? 0,
          totalCacheReadInputTokens: session.totalCacheReadInputTokens ?? 0,
          totalCacheWriteInputTokens: session.totalCacheWriteInputTokens ?? 0,
          totalCostMicros: session.totalCostMicros ?? 0
        })
      }
      if (!isActiveSession(sessionId)) return
      setTokenUsage((prev) =>
        applyTokenUsage(prev, {
          inputTokens: session.totalInputTokens ?? 0,
          outputTokens: session.totalOutputTokens ?? 0,
          cacheReadInputTokens: session.totalCacheReadInputTokens ?? 0,
          cacheWriteInputTokens: session.totalCacheWriteInputTokens ?? 0,
          totalCostMicros: session.totalCostMicros ?? 0
        })
      )
    },
    [services, isActiveSession, setTokenUsage]
  )

  const reloadMessagesFromDb = useCallback(
    async (
      sessionId: string,
      options?: {
        preserveWindow?: boolean
        retryCount?: number
        waitForLatestUsage?: boolean
        commitToUi?: boolean
      }
    ): Promise<boolean> => {
      const run = async (): Promise<boolean> => {
        const commitToUi = options?.commitToUi ?? isActiveSession(sessionId)
        const liveServices = agentDbRuntimeRef.current ?? services

        if (refreshSessionMessages) {
          const ok = await refreshSessionMessages(sessionId, { ...options, commitToUi })
          if (!ok) return false
        } else if (liveServices && commitToUi) {
          const [storageRoot, attachmentsBasePath] = await Promise.all([
            liveServices.pathService.getRootDirectory(),
            liveServices.pathService.getAttachmentsBaseDirectory()
          ])
          const rows = await liveServices.sessionManager.getMessagesBySession(sessionId, 100)
          clearSession()
          const seen = new Set<string>()
          for (const row of rows) {
            if (seen.has(row.id)) continue
            seen.add(row.id)
            addMessage(mapSessionMessageFromDb(row as any, { storageRoot, attachmentsBasePath }))
          }
        }

        if (commitToUi && isActiveSession(sessionId)) {
          await syncTokenUsageFromSession(sessionId, { forceFromDb: true })
        }

        return true
      }

      const prev = reloadInFlightRef.current
      const next = (async () => {
        if (prev) {
          try {
            await prev
          } catch {
            /* ignore */
          }
        }
        return run()
      })()
      reloadInFlightRef.current = next
      try {
        return await next
      } finally {
        if (reloadInFlightRef.current === next) {
          reloadInFlightRef.current = null
        }
      }
    },
    [
      refreshSessionMessages,
      services,
      clearSession,
      addMessage,
      syncTokenUsageFromSession,
      isActiveSession,
      reloadInFlightRef
    ]
  )

  const truncateSessionAndSyncUi = useCallback(
    async (sessionId: string, cutoffOrderIndex: number, epoch: number): Promise<boolean> => {
      const liveServices = agentDbRuntimeRef.current ?? services
      if (!liveServices?.snapshotRepo) return false
      if (epoch !== retryEpochRef.current) return false

      sessionFileWatcher.suppressSession(sessionId)
      await runMobileAgentDbWrite(`truncateSession(${sessionId})`, async (runtime) => {
        if (!runtime.snapshotRepo) {
          throw new Error('Snapshot repository unavailable')
        }
        const attachmentManager = services?.attachmentManager
        await truncateSessionAfterOrderIndex(
          runtime.sessionRepo,
          runtime.snapshotRepo,
          sessionId,
          cutoffOrderIndex,
          truncateOptionsWithDiskFlush(
            runtime.sessionManager,
            attachmentManager
              ? (sid, parts) => cleanupAttachmentsForParts(attachmentManager, sid, parts)
              : undefined,
            { debouncedDiskFlush: true }
          )
        )
      })
      sessionFileWatcher.suppressSession(sessionId)
      onInvalidateSessionMessages?.(sessionId)
      if (epoch !== retryEpochRef.current) return false
      useAgentGateInboxStore.getState().clearResolvedLiveForSession(sessionId)

      const synced = await reloadMessagesFromDb(sessionId, { preserveWindow: false })
      if (epoch !== retryEpochRef.current) return false
      return synced
    },
    [services, reloadMessagesFromDb, retryEpochRef, onInvalidateSessionMessages]
  )

  const scheduleQuietPostFallbackResync = useCallback(
    (sessionId: string, finishPass: number) => {
      if (AppState.currentState !== 'active') return
      setTimeout(() => {
        if (finishPass !== finishStreamPassRef.current) return
        if (!isActiveSession(sessionId)) return
        if (isAgentStreamSessionBusy(sessionId)) return
        void reloadMessagesFromDb(sessionId, {
          preserveWindow: true,
          retryCount: 1,
          waitForLatestUsage: false,
          commitToUi: true
        }).catch(() => undefined)
      }, OPTIMISTIC_FALLBACK_RESYNC_DELAY_MS)
    },
    [finishStreamPassRef, isActiveSession, reloadMessagesFromDb]
  )

  const finishStream = useCallback(
    async (
      sessionId: string,
      options?: { waitForLatestUsage?: boolean; releaseRetryEpoch?: number }
    ) => {
      const finishPass = ++finishStreamPassRef.current
      const releaseEpoch = options?.releaseRetryEpoch ?? null

      const runFinalize = async () => {
        streamFinalizeLockRef.current = sessionId

        const isAppActive = AppState.currentState === 'active'
        const isScreenFocused = isScreenFocusedRef?.current !== false
        if (!isAppActive) {
          stopAllAgentMarkdownRevealing()
        } else if (!isScreenFocused) {
          stopAllAgentMarkdownRevealing(sessionId)
        }

        const ownsStreamUi = !streamingSessionIdRef || streamingSessionIdRef.current === sessionId

        if (isActiveSession(sessionId)) {
          setLoading(false)
        }
        if (ownsStreamUi) {
          streamAbortRef.current = null
        }

        // 先立即冲刷仍在节流缓冲（或失焦暂停期）中积攒的末帧文本/思考块，再截取落盘兜底快照，
        // 避免高频尾包或切去日记页期间产生的文本未被纳入 snapshot。
        if (isActiveSession(sessionId) && ownsStreamUi) {
          flushStreamingDisplayBuffers()
        }

        const snapshot: CompletedStreamSnapshot = {
          streamedText: streamingTextDisplayRef.current?.getFullText() ?? '',
          streamedReasoning: streamingReasoningDisplayRef.current?.getFullText() ?? '',
          streamedTimeline: timelineRef.current.slice()
        }

        try {
          onInvalidateSessionMessages?.(sessionId)
          const liveSessionManager =
            agentDbRuntimeRef.current?.sessionManager ?? services?.sessionManager
          sessionFileWatcher.suppressSession(sessionId)
          if (liveSessionManager) {
            try {
              const flushFn =
                typeof liveSessionManager.flushSessionToDiskIfDirty === 'function'
                  ? liveSessionManager.flushSessionToDiskIfDirty.bind(liveSessionManager)
                  : liveSessionManager.flushSessionToDisk.bind(liveSessionManager)
              await flushFn(sessionId)
            } catch (flushErr) {
              logger.warn('[useAgentStreamFinish] flushSessionToDisk failed:', flushErr as Error)
            } finally {
              sessionFileWatcher.suppressSession(sessionId)
            }
          }

          if (!isActiveSession(sessionId)) return

          let reloaded = await reloadMessagesFromDb(sessionId, {
            preserveWindow: true,
            retryCount: isAppActive && options?.waitForLatestUsage ? 2 : 1,
            waitForLatestUsage: isAppActive && (options?.waitForLatestUsage ?? false),
            commitToUi: true
          })

          if (!reloaded && isActiveSession(sessionId)) {
            reloaded = await reloadMessagesFromDb(sessionId, {
              preserveWindow: true,
              retryCount: 1,
              waitForLatestUsage: false,
              commitToUi: true
            })
          }

          if (!reloaded && isActiveSession(sessionId)) {
            await syncTokenUsageFromSession(sessionId, { forceFromDb: true })
          }
        } catch (e) {
          console.error('Failed to finish stream', e)
          if (isActiveSession(sessionId)) {
            await syncTokenUsageFromSession(sessionId, { forceFromDb: true })
          }
        } finally {
          if (finishPass === finishStreamPassRef.current && isActiveSession(sessionId)) {
            const injectedFallback = ensureAssistantTurnPresentInStore({
              sessionId,
              finishPass,
              snapshot
            })
            if (injectedFallback) {
              scheduleQuietPostFallbackResync(sessionId, finishPass)
            }
          }

          if (streamFinalizeLockRef.current === sessionId) {
            streamFinalizeLockRef.current = null
          }

          if (finishPass !== finishStreamPassRef.current) {
            if (releaseEpoch !== null && pendingRetryReleaseEpochRef.current === releaseEpoch) {
              releaseRetryAction()
            }
          } else {
            useAgentGateInboxStore.getState().clearResolvedLiveForSession(sessionId)
            if (ownsStreamUi) {
              if (isActiveSession(sessionId)) {
                beginStreamBridgeHandoff()
                isStreamingRef.current = false
                setIsStreaming(false)
              } else {
                // 后台会话已结束但用户正在浏览其他会话：不要在当前会话开启桥接/渐显，直接清掉旧流态与缓冲
                isStreamingRef.current = false
                setIsStreaming(false)
                setStreamingSessionId?.(null)
                resetStreamingBuffers?.()
              }
            }
            if (releaseEpoch !== null && pendingRetryReleaseEpochRef.current === releaseEpoch) {
              releaseRetryAction()
            }
          }
        }
      }

      const prev = finishStreamInFlightRef.current
      const task = (prev ? prev.then(runFinalize, runFinalize) : runFinalize()).finally(() => {
        if (finishStreamInFlightRef.current === task) {
          finishStreamInFlightRef.current = null
        }
      })
      finishStreamInFlightRef.current = task
      return task
    },
    [
      finishStreamPassRef,
      streamFinalizeLockRef,
      streamAbortRef,
      streamingTextDisplayRef,
      streamingReasoningDisplayRef,
      timelineRef,
      flushStreamingDisplayBuffers,
      reloadMessagesFromDb,
      beginStreamBridgeHandoff,
      releaseRetryAction,
      setLoading,
      setIsStreaming,
      setStreamingSessionId,
      resetStreamingBuffers,
      services,
      syncTokenUsageFromSession,
      isActiveSession,
      pendingRetryReleaseEpochRef,
      isStreamingRef,
      isScreenFocusedRef,
      streamingSessionIdRef,
      finishStreamInFlightRef,
      scheduleQuietPostFallbackResync,
      onInvalidateSessionMessages
    ]
  )

  return useMemo(
    () => ({
      syncTokenUsageFromSession,
      reloadMessagesFromDb,
      truncateSessionAndSyncUi,
      finishStream
    }),
    [syncTokenUsageFromSession, reloadMessagesFromDb, truncateSessionAndSyncUi, finishStream]
  )
}
