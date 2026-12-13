import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'
import Animated, { type SharedValue } from 'react-native-reanimated'
import { ListChecks, Trash2 } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AgentSessionList, useDialog, useNativeTheme } from '@baishou/ui/native'
import type { AgentSession } from '@baishou/ui/native'
import { sharedTokens } from '@baishou/ui/theme/tokens'
import { TabOverlayPortal } from '../providers/TabOverlayPortal'
import { AgentDrawerHeader, type AssistantSummary } from './AgentDrawerHeader'
import { agentDrawerStyles as styles } from './agent-drawer.styles'
import { DRAWER_WIDTH } from './agent-drawer.motion'
import { useAgentDrawerMotion } from './useAgentDrawerMotion'

export type { AssistantSummary } from './AgentDrawerHeader'

interface AgentDrawerProps {
  visible: boolean
  onClose: () => void
  drawerProgressSv?: SharedValue<number>
  drawerTargetSv?: SharedValue<number>
  prewarmRequested?: boolean
  hostActive?: boolean
  currentAssistant: AssistantSummary | null
  pinnedAssistants: AssistantSummary[]
  sessions: AgentSession[]
  sessionListScrollKey: number
  hasMoreSessions: boolean
  isLoadingMoreSessions: boolean
  isRefreshingSessions?: boolean
  sessionSearchQuery?: string
  onSessionSearchQueryChange?: (query: string) => void
  onLoadMoreSessions: () => void
  onRefreshSessions: () => void
  /** 置顶/重命名/删除后的静默列表刷新，避免误触发下拉刷新 SwipeRefreshLayout 回弹 */
  onSilentRefreshSessions?: () => void
  selectedSessionId?: string
  onSelectSession: (sessionId: string) => Promise<void> | void
  isSessionCached?: (sessionId: string) => boolean
  onPrefetchSession?: (sessionId: string) => void
  onPrepareSessionSwitch?: (sessionId: string) => void
  onClearPendingSessionSwitch?: (sessionId?: string) => void
  onCreateSession: () => void
  onShowAssistantPicker: () => void
  onSelectAssistant: (assistant: AssistantSummary) => void
  onPinSession: (sessionId: string, isPinned: boolean) => void
  onDeleteSession: (sessionId: string) => void
  onDeleteSessions?: (sessionIds: string[]) => Promise<void> | void
  onRenameSession: (sessionId: string, title: string) => void
}

function AgentDrawerComponent({
  visible,
  onClose,
  drawerProgressSv,
  drawerTargetSv,
  prewarmRequested = false,
  hostActive = true,
  currentAssistant,
  pinnedAssistants,
  sessions,
  sessionListScrollKey,
  hasMoreSessions,
  isLoadingMoreSessions,
  isRefreshingSessions = false,
  sessionSearchQuery,
  onSessionSearchQueryChange,
  onLoadMoreSessions,
  onRefreshSessions,
  onSilentRefreshSessions,
  selectedSessionId,
  onSelectSession,
  isSessionCached,
  onPrefetchSession,
  onPrepareSessionSwitch,
  onClearPendingSessionSwitch,
  onCreateSession,
  onShowAssistantPicker,
  onSelectAssistant,
  onPinSession,
  onDeleteSession,
  onDeleteSessions,
  onRenameSession
}: AgentDrawerProps) {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const dialog = useDialog()
  const insets = useSafeAreaInsets()
  const [warmed, setWarmed] = useState(false)
  const [listReady, setListReady] = useState(false)
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [pendingSelectedId, setPendingSelectedId] = useState<string | null>(null)
  const pendingSelectRef = useRef<string | null>(null)
  const pendingCreateRef = useRef(false)
  const closePendingRef = useRef(false)

  const flushPendingCloseAction = useCallback(() => {
    const pendingSessionId = pendingSelectRef.current
    const shouldCreate = pendingCreateRef.current
    pendingSelectRef.current = null
    pendingCreateRef.current = false
    if (pendingSessionId) {
      void Promise.resolve(onSelectSession(pendingSessionId)).finally(() => {
        onClearPendingSessionSwitch?.(pendingSessionId)
      })
    } else if (shouldCreate) {
      onClearPendingSessionSwitch?.()
      onCreateSession()
    }
  }, [onSelectSession, onClearPendingSessionSwitch, onCreateSession])

  const finishClose = useCallback(() => {
    if (!closePendingRef.current) return
    closePendingRef.current = false
    setSelectionMode((prev) => (prev ? false : prev))
    setSelectedIds((prev) => (prev.size === 0 ? prev : new Set()))
    setPendingSelectedId((prev) => (prev === null ? prev : null))
    flushPendingCloseAction()
  }, [flushPendingCloseAction])

  const { overlayVisibilityStyle, backdropStyle, drawerSlideStyle, closePanGesture } =
    useAgentDrawerMotion({
      visible,
      warmed,
      setWarmed,
      hostActive,
      drawerProgressSv,
      drawerTargetSv,
      closePendingRef,
      finishClose,
      onClose
    })

  const onListReady = useCallback(() => {
    setListReady((prev) => (prev ? prev : true))
  }, [])

  useLayoutEffect(() => {
    if (prewarmRequested) {
      setWarmed(true)
    }
    if (!visible) return
    // 快速重新打开抽屉时取消上一次尚未落地的待切会话/新建动作，避免误切回旧目标
    pendingSelectRef.current = null
    pendingCreateRef.current = false
    onClearPendingSessionSwitch?.()
    setPendingSelectedId((prev) => (prev === null ? prev : null))
    closePendingRef.current = true
    setWarmed(true)
  }, [visible, prewarmRequested, onClearPendingSessionSwitch])

  useEffect(() => {
    if (!warmed || listReady) return
    let rafId: number | null = null
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        onListReady()
      })
    }
    const fallbackTimer = setTimeout(() => {
      onListReady()
    }, 60)
    return () => {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId)
      }
      clearTimeout(fallbackTimer)
    }
  }, [warmed, listReady, onListReady])

  useEffect(() => {
    if (!visible || !hostActive) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose()
      return true
    })
    return () => sub.remove()
  }, [visible, hostActive, onClose])

  const sessionsRef = useRef(sessions)
  sessionsRef.current = sessions

  const handleToggleSelectionMode = useCallback(() => {
    setSelectionMode((prev) => {
      if (prev) setSelectedIds(new Set())
      return !prev
    })
  }, [])

  const handleToggleSelectItem = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }, [])

  const allSelected = sessions.length > 0 && sessions.every((s) => selectedIds.has(s.id))
  const handleToggleSelectAll = useCallback(() => {
    if (allSelected) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(sessionsRef.current.map((s) => s.id)))
    }
  }, [allSelected])

  const silentRefreshSessions = onSilentRefreshSessions ?? onRefreshSessions

  const handleBatchDelete = useCallback(async () => {
    const ids = Array.from(selectedIds)
    if (ids.length === 0) return
    const confirmed = await dialog.confirm(
      t('agent.sessions.batch_delete_confirm', {
        defaultValue: '确定删除选中的 {{count}} 条对话记录吗？此操作无法撤销。',
        count: ids.length
      }),
      {
        title: t('agent.sessions.batch_delete_title', '批量删除对话'),
        cancelText: t('common.cancel', '取消'),
        confirmText: t('common.delete', '删除'),
        destructive: true
      }
    )
    if (!confirmed) return
    if (onDeleteSessions) {
      await onDeleteSessions(ids)
    } else {
      for (const id of ids) {
        await onDeleteSession(id)
      }
    }
    setSelectedIds(new Set())
    setSelectionMode(false)
    silentRefreshSessions()
  }, [dialog, selectedIds, t, onDeleteSessions, onDeleteSession, silentRefreshSessions])

  const handleSelect = useCallback(
    (id: string) => {
      if (id === selectedSessionId) {
        pendingSelectRef.current = null
        pendingCreateRef.current = false
        onClearPendingSessionSwitch?.()
        onClose()
        return
      }
      // LRU 已命中会话直接同步切入，不强等 180ms 关闭动画与流光遮罩
      if (isSessionCached?.(id)) {
        pendingSelectRef.current = null
        pendingCreateRef.current = false
        onClearPendingSessionSwitch?.()
        void Promise.resolve(onSelectSession(id))
        onClose()
        return
      }
      setPendingSelectedId(id)
      pendingSelectRef.current = id
      pendingCreateRef.current = false
      onPrepareSessionSwitch?.(id)
      onPrefetchSession?.(id)
      onClose()
    },
    [
      selectedSessionId,
      isSessionCached,
      onClearPendingSessionSwitch,
      onSelectSession,
      onPrepareSessionSwitch,
      onPrefetchSession,
      onClose
    ]
  )

  const handleCreate = useCallback(() => {
    pendingSelectRef.current = null
    pendingCreateRef.current = true
    onClose()
  }, [onClose])

  const handlePin = useCallback(
    async (id: string) => {
      const session = sessionsRef.current.find((s) => s.id === id)
      if (session) await onPinSession(id, session.isPinned)
      silentRefreshSessions()
    },
    [onPinSession, silentRefreshSessions]
  )

  const handleDelete = useCallback(
    async (id: string) => {
      await onDeleteSession(id)
      silentRefreshSessions()
    },
    [onDeleteSession, silentRefreshSessions]
  )

  const handleRename = useCallback(
    async (id: string, title: string) => {
      await onRenameSession(id, title)
      silentRefreshSessions()
    },
    [onRenameSession, silentRefreshSessions]
  )

  if (!warmed) return null

  const interactive = visible && hostActive

  return (
    <TabOverlayPortal id="agent-drawer">
      <GestureDetector gesture={closePanGesture}>
        <Animated.View
          collapsable={false}
          style={[styles.overlay, overlayVisibilityStyle]}
          pointerEvents={interactive ? 'auto' : 'none'}
          accessibilityElementsHidden={!interactive}
          importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
        >
          <Animated.View style={[styles.backdrop, backdropStyle]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
          </Animated.View>

          <Animated.View
            collapsable={false}
            style={[styles.drawerWrap, { top: 0, bottom: 0 }, drawerSlideStyle]}
          >
            <View
              style={[
                styles.drawer,
                {
                  width: DRAWER_WIDTH,
                  backgroundColor: colors.bgCanvasMist,
                  borderRightColor: colors.borderPaperHairline,
                  paddingTop: Math.max(insets.top, 0) + sharedTokens.spacing.smPlus,
                  paddingBottom: Math.max(insets.bottom, 0) + sharedTokens.spacing.xs
                }
              ]}
            >
              <AgentDrawerHeader
                currentAssistant={currentAssistant}
                pinnedAssistants={pinnedAssistants}
                onShowAssistantPicker={onShowAssistantPicker}
                onSelectAssistant={onSelectAssistant}
                onCreate={handleCreate}
                onClose={onClose}
              />

              <View style={[styles.sectionDivider, { backgroundColor: colors.borderSubtle }]} />

              <View style={styles.historyHeader}>
                <Text style={[styles.historyTitle, { color: colors.textSecondary }]}>
                  {t('agent.sidebar.recent_chats', '最近对话')}
                </Text>
                {sessions.length > 0 ? (
                  <TouchableOpacity
                    onPress={handleToggleSelectionMode}
                    style={[
                      styles.batchToggleBtn,
                      {
                        backgroundColor: selectionMode
                          ? colors.primaryLight
                          : colors.bgSurfacePaper,
                        borderColor: selectionMode ? colors.primary : colors.borderMuted
                      }
                    ]}
                    activeOpacity={0.75}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  >
                    <ListChecks
                      size={13}
                      color={selectionMode ? colors.primary : colors.textSecondary}
                      strokeWidth={2}
                    />
                    <Text
                      style={[
                        styles.batchToggleText,
                        { color: selectionMode ? colors.primary : colors.textSecondary }
                      ]}
                    >
                      {selectionMode
                        ? t('common.cancel', '取消')
                        : t('agent.sessions.batch_manage', '批量管理')}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              <View style={styles.listWrap}>
                {listReady ? (
                  <AgentSessionList
                    sessions={sessions}
                    selectedSessionId={pendingSelectedId ?? selectedSessionId}
                    selectionMode={selectionMode}
                    selectedIds={selectedIds}
                    onToggleSelect={handleToggleSelectItem}
                    scrollKey={sessionListScrollKey}
                    onSelect={handleSelect}
                    onPin={handlePin}
                    onDelete={handleDelete}
                    onRename={handleRename}
                    hasMore={hasMoreSessions}
                    isLoadingMore={isLoadingMoreSessions}
                    onLoadMore={onLoadMoreSessions}
                    isRefreshing={isRefreshingSessions}
                    onRefresh={onRefreshSessions}
                    searchQuery={sessionSearchQuery}
                    onSearchQueryChange={onSessionSearchQueryChange}
                  />
                ) : (
                  <View style={styles.listPlaceholder}>
                    <ActivityIndicator size="small" color={colors.textTertiary} />
                  </View>
                )}
              </View>

              {selectionMode ? (
                <View
                  style={[
                    styles.batchBar,
                    { borderTopColor: colors.borderMuted, backgroundColor: colors.bgSurfacePaper }
                  ]}
                >
                  <TouchableOpacity
                    onPress={handleToggleSelectAll}
                    style={[
                      styles.batchActionBtn,
                      {
                        backgroundColor: colors.bgApp,
                        borderColor: colors.borderMuted
                      }
                    ]}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.batchBtnText, { color: colors.textPrimary }]}>
                      {allSelected
                        ? t('common.deselect_all', '取消全选')
                        : t('common.select_all', '全选')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => void handleBatchDelete()}
                    disabled={selectedIds.size === 0}
                    activeOpacity={0.8}
                    style={[
                      styles.batchDeleteBtn,
                      {
                        backgroundColor:
                          selectedIds.size > 0 ? colors.error : colors.bgSurfaceNormal
                      }
                    ]}
                  >
                    <Trash2
                      size={14}
                      color={selectedIds.size > 0 ? colors.textOnPrimary : colors.textTertiary}
                    />
                    <Text
                      style={[
                        styles.batchBtnText,
                        { color: selectedIds.size > 0 ? colors.textOnPrimary : colors.textTertiary }
                      ]}
                    >
                      {t('common.delete', '删除')}
                      {selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          </Animated.View>
        </Animated.View>
      </GestureDetector>
    </TabOverlayPortal>
  )
}

export const AgentDrawer = React.memo(AgentDrawerComponent)
