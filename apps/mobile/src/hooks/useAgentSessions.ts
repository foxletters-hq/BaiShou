import { useState, useEffect, useRef, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { logger } from '@baishou/shared'
import type { AgentSession } from '@baishou/ui/native'
import { useBaishou } from '../providers/BaishouProvider'
import { subscribeMobileSessionChanged } from '../services/mobile-session-events'
import {
  resolveMobileActiveVaultId,
  resolveMobileSessionVaultCandidateIds
} from '../utils/mobile-session-vault.util'
import { mobileSessionMetaCache } from '../utils/mobile-session-cache'

function isSameAgentSessionRow(a: AgentSession, b: AgentSession): boolean {
  return (
    a.id === b.id &&
    a.title === b.title &&
    a.isPinned === b.isPinned &&
    a.lastMessageAt === b.lastMessageAt &&
    a.messageCount === b.messageCount &&
    a.snippet === b.snippet
  )
}

function mergeSessionsPreserveRefs(prev: AgentSession[], next: AgentSession[]): AgentSession[] {
  if (prev.length === 0) return next
  const prevById = new Map<string, AgentSession>()
  for (const item of prev) {
    prevById.set(item.id, item)
  }
  let allSame = prev.length === next.length
  const stabilized = next.map((item, idx) => {
    const existing = prevById.get(item.id)
    const reused = existing && isSameAgentSessionRow(existing, item) ? existing : item
    if (allSame && prev[idx] !== reused) {
      allSame = false
    }
    return reused
  })
  return allSame ? prev : stabilized
}

/** 每页 20 条；多取 1 条用于判断是否还有下一页（对齐桌面端 useAgentSessions） */
export const SESSION_PAGE_SIZE = 20

const SESSION_LIST_REFRESH_DEBOUNCE_MS = 300
const SESSION_SEARCH_DEBOUNCE_MS = 200

export interface LoadSessionsOptions {
  /** 刷新时保留当前已加载的条数上限，避免把已翻多页的列表打回第一页 */
  preserveLoadedCount?: boolean
  /** resetOffset 为 true 时是否滚回顶部（默认在不保留条数时滚回顶部） */
  scrollToTop?: boolean
}

export function useAgentSessions(activeAssistantId: string | undefined) {
  const { t } = useTranslation()
  const { services, dbReady, vaultRevision, vaultSwitching, ecosystemResyncEpoch } = useBaishou()

  const [sessions, setSessions] = useState<AgentSession[]>([])
  const [hasMoreSessions, setHasMoreSessions] = useState(false)
  const [isLoadingMoreSessions, setIsLoadingMoreSessions] = useState(false)
  const [isRefreshingSessions, setIsRefreshingSessions] = useState(false)
  const [sessionSearchQuery, setSessionSearchQuery] = useState('')
  const [sessionListScrollKey, setSessionListScrollKey] = useState(0)

  const lastLoadRequestId = useRef(0)
  const loadingMoreInFlightRef = useRef(false)
  const hasMoreSessionsRef = useRef(false)
  const assistantIdRef = useRef<string | undefined>(activeAssistantId)
  const searchQueryRef = useRef(sessionSearchQuery)
  const sessionsLoadedFromDbRef = useRef(0)
  const lastVaultRevisionRef = useRef(vaultRevision)
  const lastEcosystemResyncEpochRef = useRef(ecosystemResyncEpoch)
  const lastDbReadyRef = useRef(dbReady)

  const updateHasMoreSessions = useCallback((next: boolean) => {
    hasMoreSessionsRef.current = next
    setHasMoreSessions(next)
  }, [])

  useEffect(() => {
    assistantIdRef.current = activeAssistantId
  }, [activeAssistantId])

  useEffect(() => {
    searchQueryRef.current = sessionSearchQuery
  }, [sessionSearchQuery])

  // 切换小窝瞬间立刻作废在途请求并清空旧小窝列表，防止串展示与旧请求晚到覆写
  useEffect(() => {
    if (!vaultSwitching) return
    lastLoadRequestId.current += 1
    loadingMoreInFlightRef.current = false
    sessionsLoadedFromDbRef.current = 0
    setSessions([])
    updateHasMoreSessions(false)
    setIsLoadingMoreSessions(false)
  }, [vaultSwitching, updateHasMoreSessions])

  const mapSession = useCallback(
    (s: {
      id: string
      title?: string | null
      isPinned?: boolean | null
      updatedAt?: string | Date | null
      createdAt?: string | Date | null
      messageCount?: number | null
      snippet?: string | null
    }): AgentSession => ({
      id: s.id,
      title: s.title || t('agent.sessions.default_title', '新对话'),
      isPinned: Boolean(s.isPinned),
      lastMessageAt: s.updatedAt
        ? new Date(s.updatedAt).getTime()
        : s.createdAt
          ? new Date(s.createdAt).getTime()
          : Date.now(),
      messageCount: s.messageCount ?? 0,
      snippet: s.snippet ?? undefined
    }),
    [t]
  )

  const loadSessions = useCallback(
    async (resetOffset = false, overrideAssistantId?: string, options?: LoadSessionsOptions) => {
      if (!dbReady || !services || vaultSwitching) return

      const targetAssistantId = overrideAssistantId || assistantIdRef.current
      if (!targetAssistantId) return

      if (!resetOffset && (loadingMoreInFlightRef.current || !hasMoreSessionsRef.current)) return

      const reqId = ++lastLoadRequestId.current
      const offset = resetOffset ? 0 : sessionsLoadedFromDbRef.current
      const preserveLoadedCount = Boolean(resetOffset && options?.preserveLoadedCount)
      const targetLimit =
        preserveLoadedCount && sessionsLoadedFromDbRef.current > SESSION_PAGE_SIZE
          ? sessionsLoadedFromDbRef.current
          : SESSION_PAGE_SIZE

      if (!resetOffset) {
        loadingMoreInFlightRef.current = true
        setIsLoadingMoreSessions(true)
      }

      try {
        const activeVaultId = resolveMobileActiveVaultId(services)
        const vaultCandidateIds = resolveMobileSessionVaultCandidateIds(services)
        const normalizedQuery = searchQueryRef.current.trim() || undefined
        logger.debug('[useAgentSessions] 开始加载会话列表:', {
          reqId,
          targetAssistantId,
          offset,
          limit: targetLimit,
          activeVaultId,
          vaultCandidateIds
        })
        const sessionList = await services.sessionManager.list(
          targetLimit + 1,
          offset,
          targetAssistantId.trim(),
          normalizedQuery,
          vaultCandidateIds
        )

        if (reqId !== lastLoadRequestId.current) return

        logger.debug('[useAgentSessions] 会话列表返回:', {
          reqId,
          count: sessionList?.length ?? 0
        })

        if (sessionList && sessionList.length > 0) {
          const hasMore = sessionList.length > targetLimit
          const page = hasMore ? sessionList.slice(0, targetLimit) : sessionList
          mobileSessionMetaCache.primeMany(activeVaultId, page)
          const mapped = page.map(mapSession)

          if (resetOffset) {
            setSessions((prev) => mergeSessionsPreserveRefs(prev, mapped))
            sessionsLoadedFromDbRef.current = page.length
            const shouldScrollTop = options?.scrollToTop ?? !preserveLoadedCount
            if (shouldScrollTop) {
              setSessionListScrollKey((prev) => prev + 1)
            }
          } else {
            setSessions((prev) => {
              const existing = new Set(prev.map((s) => s.id))
              const merged = [...prev]
              for (const row of mapped) {
                if (!existing.has(row.id)) merged.push(row)
              }
              return merged.length === prev.length ? prev : merged
            })
            sessionsLoadedFromDbRef.current += page.length
          }
          updateHasMoreSessions(hasMore)
        } else if (resetOffset) {
          setSessions((prev) => (prev.length === 0 ? prev : []))
          sessionsLoadedFromDbRef.current = 0
          updateHasMoreSessions(false)
        } else {
          updateHasMoreSessions(false)
        }
      } catch (e) {
        console.warn('Failed to load sessions', e)
      } finally {
        if (!resetOffset) {
          loadingMoreInFlightRef.current = false
          setIsLoadingMoreSessions(false)
        }
      }
    },
    [dbReady, services, vaultSwitching, mapSession, updateHasMoreSessions]
  )

  const refreshSessions = useCallback(async () => {
    if (!dbReady || !services || !assistantIdRef.current) return
    setIsRefreshingSessions(true)
    try {
      await loadSessions(true, assistantIdRef.current, {
        preserveLoadedCount: true,
        scrollToTop: false
      })
    } finally {
      setIsRefreshingSessions(false)
    }
  }, [dbReady, services, loadSessions])

  const lastActiveAssistantId = useRef<string | undefined>(activeAssistantId)
  useEffect(() => {
    const isAssistantChanged = lastActiveAssistantId.current !== activeAssistantId
    const dbBecameReady = !lastDbReadyRef.current && dbReady
    lastDbReadyRef.current = dbReady
    lastActiveAssistantId.current = activeAssistantId

    if (!activeAssistantId || !dbReady) {
      if (!activeAssistantId) {
        lastLoadRequestId.current += 1
        sessionsLoadedFromDbRef.current = 0
        setSessions([])
        updateHasMoreSessions(false)
      }
      return
    }

    if (isAssistantChanged || dbBecameReady) {
      if (isAssistantChanged) {
        searchQueryRef.current = ''
        setSessionSearchQuery('')
      }
      lastLoadRequestId.current += 1
      sessionsLoadedFromDbRef.current = 0
      setSessions([])
      updateHasMoreSessions(false)
      void loadSessions(true, activeAssistantId)
      return
    }

    const timer = setTimeout(() => {
      void loadSessions(true, activeAssistantId, {
        preserveLoadedCount: true,
        scrollToTop: false
      })
    }, SESSION_LIST_REFRESH_DEBOUNCE_MS)

    return () => clearTimeout(timer)
  }, [activeAssistantId, dbReady, loadSessions, updateHasMoreSessions])

  // 搜索词变化时走数据库检索（同时匹配标题与消息正文）
  const lastSearchQueryRef = useRef(sessionSearchQuery)
  useEffect(() => {
    if (lastSearchQueryRef.current === sessionSearchQuery) return
    lastSearchQueryRef.current = sessionSearchQuery
    if (!activeAssistantId || !dbReady) return

    const delay = sessionSearchQuery.trim() ? SESSION_SEARCH_DEBOUNCE_MS : 0
    const timer = setTimeout(() => {
      sessionsLoadedFromDbRef.current = 0
      void loadSessions(true, activeAssistantId, { scrollToTop: true })
    }, delay)

    return () => clearTimeout(timer)
  }, [sessionSearchQuery, activeAssistantId, dbReady, loadSessions])

  // vault 切换或后台索引完成后刷新会话列表
  useEffect(() => {
    if (vaultSwitching) return
    const vaultChanged = lastVaultRevisionRef.current !== vaultRevision
    const ecosystemResynced = lastEcosystemResyncEpochRef.current !== ecosystemResyncEpoch
    lastVaultRevisionRef.current = vaultRevision
    lastEcosystemResyncEpochRef.current = ecosystemResyncEpoch

    if (!vaultChanged && !ecosystemResynced) return
    if (!activeAssistantId || !dbReady) return

    if (vaultChanged) {
      lastLoadRequestId.current += 1
      sessionsLoadedFromDbRef.current = 0
      setSessions([])
      updateHasMoreSessions(false)
      void loadSessions(true, activeAssistantId, {
        preserveLoadedCount: false,
        scrollToTop: true
      })
      return
    }

    const timer = setTimeout(() => {
      void loadSessions(true, activeAssistantId, {
        preserveLoadedCount: true,
        scrollToTop: false
      })
    }, SESSION_LIST_REFRESH_DEBOUNCE_MS)

    return () => clearTimeout(timer)
  }, [
    vaultRevision,
    vaultSwitching,
    ecosystemResyncEpoch,
    activeAssistantId,
    dbReady,
    loadSessions,
    updateHasMoreSessions
  ])

  // 监听会话变更（如命名模型生成新标题、批量导入、跨小窝复制）合并防抖刷新列表，避免后台灌库风暴反复争锁查库
  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    const unsubscribe = subscribeMobileSessionChanged(() => {
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        debounceTimer = null
        void loadSessions(true, assistantIdRef.current, {
          preserveLoadedCount: true,
          scrollToTop: false
        })
      }, SESSION_LIST_REFRESH_DEBOUNCE_MS)
    })
    return () => {
      unsubscribe()
      if (debounceTimer) clearTimeout(debounceTimer)
    }
  }, [loadSessions])

  return {
    sessions,
    hasMoreSessions,
    isLoadingMoreSessions,
    isRefreshingSessions,
    sessionSearchQuery,
    setSessionSearchQuery,
    sessionListScrollKey,
    loadSessions,
    refreshSessions
  }
}
