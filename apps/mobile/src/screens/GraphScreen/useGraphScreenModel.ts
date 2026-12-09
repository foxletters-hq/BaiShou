import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  deriveLegacyVaultId,
  clampGraphMonthRange,
  defaultGraphMonthRange,
  type GraphMonthRange
} from '@baishou/shared'
import { useDialog, useNativeToast } from '@baishou/ui/native'
import { useBaishou } from '@/src/providers/BaishouProvider'
import { countGraphCanvasNodes } from './graph-screen-display.util'
import {
  graphScreenPhaseKey,
  shouldShowGraphEmptyGuide,
  shouldShowGraphMonthEmpty
} from './graph-screen-derive.util'
import type { GraphScreenTab, GraphScreenTranslateFn } from './graph-screen.types'
import { useGraphScreenData } from './useGraphScreenData'
import { useGraphScreenDetail } from './useGraphScreenDetail'
import { useGraphScreenExtract } from './useGraphScreenExtract'
import { useGraphScreenReview } from './useGraphScreenReview'
import { useGraphScreenSearch } from './useGraphScreenSearch'
import { useGraphScreenInventory } from './useGraphScreenInventory'
import { consumeGraphPendingFocus, subscribeGraphPendingFocus } from './graph-pending-focus'
import { consumeGraphOpsNodeFocus, subscribeGraphOpsNodeFocus } from './graph-cross-page-focus'
import { useGraphScreenSettings } from './useGraphScreenSettings'
import { useGraphScreenDisplayModel } from './useGraphScreenDisplayModel'
import { useGraphScreenSourcePreview } from './useGraphScreenSourcePreview'
import { useGraphScreenMutations } from './useGraphScreenMutations'

export function useGraphScreenModel(options?: { onUnifiedOrganize?: () => void | Promise<void> }) {
  const { t } = useTranslation()
  const tr = useCallback((key: string, defaultValue?: string) => t(key, defaultValue ?? ''), [t])
  const translate: GraphScreenTranslateFn = useCallback(
    (key, defaultValue, options) =>
      options ? t(key, defaultValue ?? '', options) : t(key, defaultValue ?? ''),
    [t]
  )
  const toast = useNativeToast()
  const dialog = useDialog()
  const { services, dbReady } = useBaishou()
  const [tab, setTab] = useState<GraphScreenTab>('search')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [dismissGuide, setDismissGuide] = useState(false)
  const [animationTick, setAnimationTick] = useState(0)
  const { sourcePreview, setSourcePreview, openSource } = useGraphScreenSourcePreview({
    services,
    toast
  })

  useEffect(() => {
    const applyPendingFocus = () => {
      if (consumeGraphPendingFocus()) setTab('pending')
    }
    applyPendingFocus()
    return subscribeGraphPendingFocus(applyPendingFocus)
  }, [])

  const activeVault = services?.vaultService.getActiveVault()
  const vaultName = activeVault?.name || 'Personal'
  const vaultId = activeVault?.id?.trim() || deriveLegacyVaultId(vaultName)

  const settings = useGraphScreenSettings({
    t: translate,
    toast,
    services,
    dbReady,
    vaultId,
    vaultName,
    setStatus
  })
  const data = useGraphScreenData({
    services,
    dbReady,
    vaultId,
    vaultName,
    monthRange: settings.monthRange,
    viewMaxNodes: settings.viewMaxNodes
  })
  const search = useGraphScreenSearch({
    t: translate,
    toast,
    vaultId,
    services,
    graphNodes: data.graphNodes,
    pendingNodes: data.pendingNodes,
    setStatus
  })
  const inventory = useGraphScreenInventory({
    vaultId,
    dbReady,
    query: search.query,
    searchMode: search.searchMode,
    searchHits: search.hits,
    revision: data.revision
  })
  const onSelectNodeRef = useRef(search.onSelectNode)
  onSelectNodeRef.current = search.onSelectNode

  useEffect(() => {
    const applyOpsNodeFocus = () => {
      const id = consumeGraphOpsNodeFocus()
      if (id) void onSelectNodeRef.current(id)
    }
    applyOpsNodeFocus()
    return subscribeGraphOpsNodeFocus(applyOpsNodeFocus)
  }, [])

  const refreshVisibleAfterReview = (opts?: {
    stripSuspectOnNodeId?: string
    selectedIdOverride?: string
  }) =>
    data.refreshVisibleAfterReview({
      selectedId: opts?.selectedIdOverride ?? search.selectedId,
      pinNeighborhood: search.pinNeighborhood,
      localView: search.localView,
      focusDepth: search.focusDepth,
      setSelectedNode: search.setSelectedNode,
      setLocalView: search.setLocalView,
      stripSuspectOnNodeId: opts?.stripSuspectOnNodeId
    })

  const review = useGraphScreenReview({
    t: translate,
    toast,
    dialog,
    services,
    vaultId,
    vaultName,
    graphNodes: data.graphNodes,
    pendingNodes: data.pendingNodes,
    pendingEdges: data.pendingEdges,
    similarPairs: data.similarPairs,
    selectedId: search.selectedId,
    setSelectedId: search.setSelectedId,
    setSelectedNode: search.setSelectedNode,
    setBusy,
    refresh: data.refresh,
    refreshVisibleAfterReview
  })
  const detail = useGraphScreenDetail({
    t: translate,
    toast,
    dialog,
    services,
    vaultId,
    vaultName,
    selectedId: search.selectedId,
    selectedNode: search.selectedNode,
    setSelectedId: search.setSelectedId,
    setSelectedNode: search.setSelectedNode,
    setLocalView: search.setLocalView,
    setPinNeighborhood: search.setPinNeighborhood,
    setHighlightIds: search.setHighlightIds,
    setHighlightedEdgeIds: search.setHighlightedEdgeIds,
    setLocateIds: search.setLocateIds,
    setStatus,
    setBusy,
    graphNodes: data.graphNodes,
    graphEdges: data.graphEdges,
    pendingNodes: data.pendingNodes,
    pendingEdges: data.pendingEdges,
    pendingSelected: review.pendingSelected,
    setGraphNodes: data.setGraphNodes,
    setGraphEdges: data.setGraphEdges,
    setPendingNodes: data.setPendingNodes,
    setPendingEdges: data.setPendingEdges,
    setPendingSelected: review.setPendingSelected,
    highlightIds: search.highlightIds,
    highlightedEdgeIds: search.highlightedEdgeIds,
    locateIds: search.locateIds,
    localView: search.localView,
    pinNeighborhood: search.pinNeighborhood,
    focusDepth: search.focusDepth,
    refresh: data.refresh,
    onSelectNode: search.onSelectNode,
    inFlightDeletedNodeIdsRef: data.inFlightDeletedNodeIdsRef,
    inFlightDeletedEdgeIdsRef: data.inFlightDeletedEdgeIdsRef,
    graphViewRef: data.graphViewRef
  })
  const extract = useGraphScreenExtract({
    t: translate,
    toast,
    dialog,
    services,
    vaultId,
    vaultName,
    pending: data.pending,
    setStatus,
    setSelfNameReady: settings.setSelfNameReady,
    setDismissGuide,
    refreshRef: data.refreshRef
  })

  data.graphViewRef.current = {
    nodes: data.graphNodes,
    edges: data.graphEdges,
    pendingNodes: data.pendingNodes,
    pendingEdges: data.pendingEdges,
    localView: search.localView
  }

  useEffect(() => {
    if (!dbReady || !vaultId) return
    void data.refreshRef.current().catch((e) => setStatus(String(e?.message || e)))
  }, [dbReady, vaultId, settings.monthRange, settings.viewMaxNodes, data.refreshRef])

  const { openNodeSource, clearLifeGraph, startOrganize } = useGraphScreenMutations({
    t: translate,
    toast,
    dialog,
    services,
    vaultId,
    vaultName,
    busy,
    setBusy,
    data,
    search,
    review,
    inventory,
    extract,
    openSource,
    refreshVisibleAfterReview,
    onUnifiedOrganize: options?.onUnifiedOrganize
  })

  const updateMonthRange = useCallback(
    (next: GraphMonthRange | Partial<GraphMonthRange>) => {
      const merged = clampGraphMonthRange({ ...settings.monthRange, ...next })
      settings.persistMonthRange(merged)
      search.resetViewForMonthChange()
    },
    [settings, search]
  )
  const resetMonthRange = useCallback(() => {
    updateMonthRange(defaultGraphMonthRange())
  }, [updateMonthRange])

  const canvasNodeCount = countGraphCanvasNodes(data.graphNodes)
  const showAwakenGate = settings.selfNameReady === false
  const awakenPending = settings.selfNameReady === null
  const selfNameReadyBool = settings.selfNameReady === true
  const showEmptyGuide = shouldShowGraphEmptyGuide({
    selfNameReady: selfNameReadyBool,
    dismissGuide,
    canvasNodeCount,
    estimate: data.estimate,
    pendingReextractCount: data.pending.length,
    monthRange: settings.monthRange
  })
  const showMonthEmpty = shouldShowGraphMonthEmpty({
    selfNameReady: selfNameReadyBool,
    showEmptyGuide,
    canvasNodeCount,
    pinNeighborhood: search.pinNeighborhood
  })

  const { displayNodes, displayEdges, focusIds, graphNodeNameById, detailEdges } =
    useGraphScreenDisplayModel({
      graphNodes: data.graphNodes,
      graphEdges: data.graphEdges,
      pendingNodes: data.pendingNodes,
      pendingEndpointNodes: data.pendingEndpointNodes,
      localView: search.localView,
      selectedId: search.selectedId,
      selectedNode: search.selectedNode,
      pinNeighborhood: search.pinNeighborhood,
      focusDepth: search.focusDepth,
      highlightIds: search.highlightIds,
      highlightedEdgeIds: search.highlightedEdgeIds,
      hideEntry: settings.hideEntry,
      approvedOnly: settings.approvedOnly,
      enabledNodeTypes: settings.enabledNodeTypes,
      t
    })

  const tabItems = useMemo(
    () =>
      [
        ['search', t('graph.tab_search', '搜索')],
        ['pending', `${t('graph.tab_pending', '待确认')}(${review.pendingItems.length})`],
        ['similar', `${t('graph.tab_similar', '相似待合并')}(${data.similarPairs.length})`],
        ['reextract', `${t('graph.tab_reextract', '待重抽')}(${data.pending.length})`]
      ] as const,
    [t, data.pending.length, review.pendingItems.length, data.similarPairs.length]
  )

  const saveProfileCtx = () => ({
    selectedId: search.selectedId,
    selectedNode: search.selectedNode,
    focusDepth: search.focusDepth,
    setLocalView: search.setLocalView,
    setSelectedNode: search.setSelectedNode,
    refresh: data.refresh
  })

  const saveProfileFromSettings = () => settings.saveProfileFromSettings(saveProfileCtx())
  const saveProfileModal = (saved: Parameters<typeof settings.saveProfileModal>[0]) =>
    settings.saveProfileModal(saved, saveProfileCtx())

  return {
    t,
    tr,
    toast,
    dialog,
    services,
    dbReady,
    tab,
    setTab,
    tabItems,
    busy,
    status,
    animationTick,
    setAnimationTick,
    sourcePreview,
    setSourcePreview,
    vaultId,
    vaultName,
    settings,
    data,
    search,
    inventory,
    review,
    detail,
    extract,
    updateMonthRange,
    resetMonthRange,
    showEmptyGuide,
    showMonthEmpty,
    displayNodes,
    displayEdges,
    focusIds,
    graphNodeNameById,
    detailEdges,
    openSource,
    openNodeSource,
    clearLifeGraph,
    saveProfileFromSettings,
    saveProfileModal,
    setDismissGuide,
    startOrganize,
    phaseKey: graphScreenPhaseKey({ awakenPending, showAwakenGate })
  }
}
