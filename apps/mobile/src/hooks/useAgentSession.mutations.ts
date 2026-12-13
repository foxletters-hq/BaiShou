import { useCallback, type MutableRefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { useNativeToast } from '@baishou/ui/native'
import { useAgentStore } from '@baishou/store'
import { useBaishou } from '../providers/BaishouProvider'
import { agentDbRuntimeRef } from '../services/mobile-agent-db-runtime-ref'
import { buildInsertSessionInput } from '../utils/session-input.util'
import {
  assertMobileSessionInActiveVault,
  resolveMobileActiveVaultId,
  withMobileActiveVaultService
} from '../utils/mobile-session-vault.util'
import { invalidateMobileSessionCache, mobileSessionMetaCache } from '../utils/mobile-session-cache'
import {
  resetPaginationRefs,
  type MobileCompactionAnchor,
  type SessionPaginationRefs
} from './useAgentSession.helpers'

export interface UseAgentSessionMutationsParams {
  currentSessionId: string | null
  activeSessionIdRef: MutableRefObject<string | null>
  handledSessionIdRef: MutableRefObject<string | null>
  compactionAnchorRef: MutableRefObject<MobileCompactionAnchor | null>
  compactionAnchorResolvedRef: MutableRefObject<boolean>
  paginationRefs: SessionPaginationRefs
  setCurrentSessionId: (nextId: string | null) => void
  setHasMore: (value: boolean) => void
  setCompactionAnchor: (anchor: MobileCompactionAnchor | null) => void
  setIsSessionLoading: (loading: boolean) => void
  saveSessionToLruCache: (sessionId: string | null) => void
  resetSessionState: () => void
}

export function useAgentSessionMutations({
  currentSessionId,
  activeSessionIdRef,
  handledSessionIdRef,
  compactionAnchorRef,
  compactionAnchorResolvedRef,
  paginationRefs,
  setCurrentSessionId,
  setHasMore,
  setCompactionAnchor,
  setIsSessionLoading,
  saveSessionToLruCache,
  resetSessionState
}: UseAgentSessionMutationsParams) {
  const { t } = useTranslation()
  const toast = useNativeToast()
  const clearSession = useAgentStore((s) => s.clearSession)
  const { services, dbReady } = useBaishou()

  const handleAssistantSwitched = useCallback(
    async (_assistantId: string, _providerId?: string, _modelId?: string) => {
      saveSessionToLruCache(activeSessionIdRef.current)
      handledSessionIdRef.current = null
      setCurrentSessionId(null)
      resetPaginationRefs(paginationRefs)
      clearSession()
      setHasMore(false)
      setCompactionAnchor(null)
      compactionAnchorRef.current = null
      compactionAnchorResolvedRef.current = false
      setIsSessionLoading(false)
    },
    [
      activeSessionIdRef,
      clearSession,
      compactionAnchorRef,
      compactionAnchorResolvedRef,
      handledSessionIdRef,
      paginationRefs,
      saveSessionToLruCache,
      setCompactionAnchor,
      setCurrentSessionId,
      setHasMore,
      setIsSessionLoading
    ]
  )

  const handleCreateSession = useCallback(
    async (options?: { assistantId?: string; providerId?: string; modelId?: string }) => {
      if (!dbReady || !services) return null
      try {
        saveSessionToLruCache(activeSessionIdRef.current)
        const newId = Date.now().toString()
        const liveServices = agentDbRuntimeRef.current ?? services
        const vaultId = resolveMobileActiveVaultId(services)
        await liveServices.sessionManager.upsertSession(
          buildInsertSessionInput(
            {
              id: newId,
              title: t('agent.sessions.default_title', '新对话'),
              assistantId: options?.assistantId,
              providerId: options?.providerId,
              modelId: options?.modelId
            },
            vaultId
          )
        )
        invalidateMobileSessionCache(newId)
        mobileSessionMetaCache.set({
          id: newId,
          vaultId,
          assistantId: options?.assistantId ?? null,
          providerId: options?.providerId ?? null,
          modelId: options?.modelId ?? null,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          totalCacheReadInputTokens: 0,
          totalCacheWriteInputTokens: 0,
          totalCostMicros: 0
        })
        handledSessionIdRef.current = newId
        resetPaginationRefs(paginationRefs)
        setCompactionAnchor(null)
        compactionAnchorRef.current = null
        compactionAnchorResolvedRef.current = true
        setIsSessionLoading(false)
        setCurrentSessionId(newId)
        clearSession()
        setHasMore(false)
        return newId
      } catch (e) {
        console.error('Failed to create session', e)
        const msg = e instanceof Error ? e.message : String(e)
        toast.showError(
          t('agent.error.create_session', '由于系统原因创建会话失败: {{msg}}', { msg })
        )
        return null
      }
    },
    [
      activeSessionIdRef,
      clearSession,
      compactionAnchorRef,
      compactionAnchorResolvedRef,
      dbReady,
      handledSessionIdRef,
      paginationRefs,
      saveSessionToLruCache,
      services,
      setCompactionAnchor,
      setCurrentSessionId,
      setHasMore,
      setIsSessionLoading,
      t,
      toast
    ]
  )

  const handleDeleteSession = useCallback(
    async (sessionId: string) => {
      if (!services) return
      try {
        const live = agentDbRuntimeRef.current ?? services
        if (
          !(await assertMobileSessionInActiveVault(
            withMobileActiveVaultService(live, services.vaultService),
            sessionId
          ))
        ) {
          toast.showError(t('agent.sessions.cross_vault_denied', '无权访问其他小窝的会话'))
          return
        }
        await live.sessionManager.deleteSessions([sessionId])
        invalidateMobileSessionCache(sessionId)
        if (sessionId === currentSessionId) resetSessionState()
      } catch (e) {
        console.error('Failed to delete session', e)
        toast.showError(t('agent.sessions.delete_session', '删除对话'))
      }
    },
    [services, t, currentSessionId, resetSessionState, toast]
  )

  const handleDeleteSessions = useCallback(
    async (sessionIds: string[]) => {
      if (!services || sessionIds.length === 0) return
      try {
        const live = agentDbRuntimeRef.current ?? services
        const vaultScopedLive = withMobileActiveVaultService(live, services.vaultService)
        const checks = await Promise.all(
          sessionIds.map(async (id) =>
            (await assertMobileSessionInActiveVault(vaultScopedLive, id)) ? id : null
          )
        )
        const validIds = checks.filter((id): id is string => Boolean(id))
        if (validIds.length === 0) return
        await live.sessionManager.deleteSessions(validIds)
        for (const id of validIds) invalidateMobileSessionCache(id)
        if (currentSessionId && validIds.includes(currentSessionId)) resetSessionState()
      } catch (e) {
        console.error('Failed to batch delete sessions', e)
        toast.showError(t('agent.sessions.delete_session', '删除对话'))
      }
    },
    [services, t, currentSessionId, resetSessionState, toast]
  )

  const handlePinSession = useCallback(
    async (sessionId: string, isPinned: boolean) => {
      if (!services) return
      try {
        const live = agentDbRuntimeRef.current ?? services
        if (
          await assertMobileSessionInActiveVault(
            withMobileActiveVaultService(live, services.vaultService),
            sessionId
          )
        ) {
          await live.sessionManager.togglePin(sessionId, !isPinned)
        }
      } catch (e) {
        console.error('Failed to pin session', e)
      }
    },
    [services]
  )

  const handleRenameSession = useCallback(
    async (sessionId: string, newTitle: string) => {
      if (!services || !newTitle.trim()) return
      try {
        const live = agentDbRuntimeRef.current ?? services
        if (
          await assertMobileSessionInActiveVault(
            withMobileActiveVaultService(live, services.vaultService),
            sessionId
          )
        ) {
          await live.sessionManager.updateTitle(sessionId, newTitle.trim())
        }
      } catch (e) {
        console.error('Failed to rename session', e)
      }
    },
    [services]
  )

  return {
    handleAssistantSwitched,
    handleCreateSession,
    handleDeleteSession,
    handleDeleteSessions,
    handlePinSession,
    handleRenameSession
  }
}
