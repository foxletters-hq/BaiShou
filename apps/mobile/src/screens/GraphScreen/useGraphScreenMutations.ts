import { useEffect, useRef } from 'react'
import {
  applyGraphLocalEdgeDelete,
  applyGraphLocalNodeDelete,
  emptyGraphExtractQueueSnapshot
} from '@baishou/shared'
import { ShadowIndexRepository, shadowConnectionManager } from '@baishou/database'
import { invalidateMobilePendingEmbedCountsCache } from '@/src/services/mobile-pending-embed-counts'
import {
  mobileClearLifeGraph,
  mobileGetNode,
  mobileListEdgesTouching
} from '@/src/services/mobile-graph.service'
import { getAgentDbRuntime } from '@/src/services/mobile-agent-db-runtime-ref'
import {
  subscribeGraphDataChanged,
  subscribeGraphOptimisticDelete
} from '@/src/services/mobile-graph-data-changed'
import { mobileGraphExtractQueue } from '@/src/services/mobile-graph-extract-queue.service'
import { resolveGraphNodeSourcePreview } from './graph-screen-derive.util'
import type { GraphScreenTranslateFn } from './graph-screen.types'
import type { useGraphScreenData } from './useGraphScreenData'
import type { useGraphScreenExtract } from './useGraphScreenExtract'
import type { useGraphScreenInventory } from './useGraphScreenInventory'
import type { useGraphScreenReview } from './useGraphScreenReview'
import type { useGraphScreenSearch } from './useGraphScreenSearch'

type MutationsDeps = {
  t: GraphScreenTranslateFn
  toast: {
    showInfo: (msg: string) => void
    showSuccess: (msg: string) => void
    showError: (msg: string) => void
  }
  dialog: {
    prompt: (message: string, defaultValue?: string, title?: string) => Promise<string | null>
  }
  services: {
    pathService: unknown
    fileSystem: unknown
    settingsManager: unknown
    ragService: { batchEmbed: () => Promise<unknown> }
  } | null
  vaultId: string
  vaultName: string
  busy: boolean
  setBusy: (busy: boolean) => void
  data: ReturnType<typeof useGraphScreenData>
  search: ReturnType<typeof useGraphScreenSearch>
  review: ReturnType<typeof useGraphScreenReview>
  inventory: ReturnType<typeof useGraphScreenInventory>
  extract: ReturnType<typeof useGraphScreenExtract>
  openSource: (sourceRef?: string | null, excerpt?: string | null) => Promise<void>
  refreshVisibleAfterReview: (opts?: {
    stripSuspectOnNodeId?: string
    selectedIdOverride?: string
  }) => Promise<void>
  onUnifiedOrganize?: () => void | Promise<void>
}

export function useGraphScreenMutations(deps: MutationsDeps) {
  const {
    t,
    toast,
    dialog,
    services,
    vaultId,
    vaultName,
    data,
    search,
    review,
    inventory,
    extract
  } = deps
  const refreshVisibleAfterReviewRef = useRef(deps.refreshVisibleAfterReview)
  refreshVisibleAfterReviewRef.current = deps.refreshVisibleAfterReview
  const busyRef = useRef(deps.busy)
  busyRef.current = deps.busy
  const selectedIdRef = useRef(search.selectedId)
  selectedIdRef.current = search.selectedId
  const suppressNextDataChangedRef = useRef(0)
  const localDeleteCtxRef = useRef({ data, search, review, inventory })
  localDeleteCtxRef.current = { data, search, review, inventory }

  useEffect(() => {
    return subscribeGraphOptimisticDelete((event) => {
      const ctx = localDeleteCtxRef.current
      if (event.phase === 'optimistic') {
        suppressNextDataChangedRef.current += 1
        if (event.kind === 'node') {
          ctx.data.inFlightDeletedNodeIdsRef.current.add(event.id)
          for (const edgeId of event.deletedEdgeIds ?? []) {
            ctx.data.inFlightDeletedEdgeIdsRef.current.add(edgeId)
          }
          const next = applyGraphLocalNodeDelete({
            nodeId: event.id,
            nodes: ctx.data.graphViewRef.current.nodes,
            edges: ctx.data.graphViewRef.current.edges,
            pendingNodes: ctx.data.graphViewRef.current.pendingNodes,
            pendingEdges: ctx.data.graphViewRef.current.pendingEdges,
            pendingSelected: ctx.review.pendingSelected,
            highlightIds: ctx.search.highlightIds,
            highlightedEdgeIds: ctx.search.highlightedEdgeIds,
            locateIds: ctx.search.locateIds,
            localView: ctx.data.graphViewRef.current.localView
          })
          ctx.data.setGraphNodes(next.nodes)
          ctx.data.setGraphEdges(next.edges)
          ctx.data.setPendingNodes(next.pendingNodes)
          ctx.data.setPendingEdges(next.pendingEdges)
          ctx.review.setPendingSelected(next.pendingSelected)
          ctx.search.setHighlightIds(next.highlightIds)
          ctx.search.setHighlightedEdgeIds(next.highlightedEdgeIds)
          ctx.search.setLocateIds(
            next.locateIds && next.locateIds.length > 0 ? next.locateIds : null
          )
          ctx.search.setLocalView(next.localView)
          if (selectedIdRef.current === event.id) {
            ctx.search.setSelectedNode(null)
            ctx.search.setSelectedId(null)
            ctx.search.setPinNeighborhood(false)
          }
          ctx.inventory.applyLocalNodeDelete(event.id, event.deletedEdgeIds?.length ?? 0)
          ctx.search.removeNodeFromHits(event.id)
          ctx.data.setSimilarPairs((prev) =>
            prev.filter((pair) => pair.nodeId !== event.id && pair.peerId !== event.id)
          )
          return
        }
        ctx.data.inFlightDeletedEdgeIdsRef.current.add(event.id)
        const next = applyGraphLocalEdgeDelete({
          edgeId: event.id,
          edges: ctx.data.graphViewRef.current.edges,
          pendingEdges: ctx.data.graphViewRef.current.pendingEdges,
          pendingSelected: ctx.review.pendingSelected,
          highlightedEdgeIds: ctx.search.highlightedEdgeIds,
          localView: ctx.data.graphViewRef.current.localView
        })
        ctx.data.setGraphEdges(next.edges)
        ctx.data.setPendingEdges(next.pendingEdges)
        ctx.review.setPendingSelected(next.pendingSelected)
        ctx.search.setHighlightedEdgeIds(next.highlightedEdgeIds)
        ctx.search.setLocalView(next.localView)
        ctx.inventory.applyLocalEdgeDelete(1)
        return
      }
      if (event.phase === 'committed') {
        if (event.kind === 'node') {
          ctx.data.inFlightDeletedNodeIdsRef.current.delete(event.id)
          for (const edgeId of event.deletedEdgeIds ?? []) {
            ctx.data.inFlightDeletedEdgeIdsRef.current.delete(edgeId)
          }
          void ctx.inventory.reloadSilent()
        } else {
          ctx.data.inFlightDeletedEdgeIdsRef.current.delete(event.id)
        }
        return
      }
      suppressNextDataChangedRef.current = Math.max(0, suppressNextDataChangedRef.current - 1)
      if (event.kind === 'node') {
        ctx.data.inFlightDeletedNodeIdsRef.current.delete(event.id)
        for (const edgeId of event.deletedEdgeIds ?? []) {
          ctx.data.inFlightDeletedEdgeIdsRef.current.delete(edgeId)
        }
      } else {
        ctx.data.inFlightDeletedEdgeIdsRef.current.delete(event.id)
      }
      void ctx.data.refreshRef.current()
    })
  }, [])

  useEffect(() => {
    return subscribeGraphDataChanged(() => {
      if (suppressNextDataChangedRef.current > 0) {
        suppressNextDataChangedRef.current -= 1
        return
      }
      if (
        !busyRef.current &&
        selectedIdRef.current &&
        data.inFlightDeletedNodeIdsRef.current.size === 0 &&
        data.inFlightDeletedEdgeIdsRef.current.size === 0
      ) {
        void refreshVisibleAfterReviewRef.current()
        return
      }
      void data.refreshRef.current()
    })
  }, [data.refreshRef, data.inFlightDeletedNodeIdsRef, data.inFlightDeletedEdgeIdsRef])

  const openNodeSource = async (nodeId: string, node?: { propsJson?: string | null } | null) => {
    const inMemory = resolveGraphNodeSourcePreview({
      nodeId,
      node,
      edges: [...data.pendingEdges, ...data.graphEdges, ...(search.localView?.edges || [])]
    })
    if (inMemory.sourceRef || inMemory.excerpt) {
      await deps.openSource(inMemory.sourceRef, inMemory.excerpt)
      return
    }
    const runtime = getAgentDbRuntime()
    if (!runtime?.drizzleDb) {
      toast.showInfo(t('graph.source_unavailable', '没有可预览的原文'))
      return
    }
    try {
      const [freshNode, touching] = await Promise.all([
        node ? Promise.resolve(node) : mobileGetNode(runtime.drizzleDb, vaultId, nodeId),
        mobileListEdgesTouching(runtime.drizzleDb, vaultId, nodeId)
      ])
      const resolved = resolveGraphNodeSourcePreview({
        nodeId,
        node: freshNode,
        edges: touching
      })
      if (!resolved.sourceRef && !resolved.excerpt) {
        toast.showInfo(t('graph.source_unavailable', '没有可预览的原文'))
        return
      }
      await deps.openSource(resolved.sourceRef, resolved.excerpt)
    } catch (e: any) {
      toast.showError(e?.message || t('graph.source_load_failed', '加载原文失败'))
    }
  }

  const clearLifeGraph = async () => {
    if (!services) return
    const runtime = getAgentDbRuntime()
    if (!runtime?.drizzleDb) return
    const phrase = t('graph.clear_life_confirm_phrase', '确认清空')
    const input = await dialog.prompt(
      t(
        'graph.clear_life_confirm_input',
        '将删除本工作区人生关系图的全部节点、连线和抽取记录，包括你手改过的内容。同步后其他设备上的人生关系图也会变空。笔记本关系图不会被改动。请输入「{{phrase}}」以确认：',
        { phrase }
      ),
      '',
      t('graph.clear_life_title', '清空人生关系图')
    )
    if (input !== phrase) {
      if (input !== null) {
        toast.showError(t('graph.clear_life_mismatch', '输入内容不匹配，操作已取消。'))
      }
      return
    }
    deps.setBusy(true)
    try {
      const shadowRepo = new ShadowIndexRepository(shadowConnectionManager.getDb(), vaultId)
      await mobileClearLifeGraph({
        vaultId,
        vaultName,
        drizzleDb: runtime.drizzleDb,
        shadowRepo,
        pathService: services.pathService as never,
        fileSystem: services.fileSystem as never,
        stopExtract: () => {
          void mobileGraphExtractQueue.stopAndDropPersisted()
        }
      })
      invalidateMobilePendingEmbedCountsCache()
      search.resetViewForMonthChange()
      extract.setExtractRunning(false)
      extract.setExtractQueue(emptyGraphExtractQueueSnapshot())
      extract.setQueueModalOpen(false)
      toast.showSuccess(t('graph.clear_life_done', '已清空人生关系图'))
      await data.refreshRef.current()
    } catch (e: any) {
      toast.showError(e?.message || String(e))
    } finally {
      deps.setBusy(false)
    }
  }

  // 空图「开始整理」走记忆中心同一条 batchEmbed，不要只在本页抽已嵌入的待重抽
  const startOrganize = async () => {
    if (deps.onUnifiedOrganize) {
      await deps.onUnifiedOrganize()
      return
    }
    if (!services) return
    const runtime = getAgentDbRuntime()
    if (runtime?.drizzleDb) {
      mobileGraphExtractQueue.setContext({
        vaultId,
        vaultName,
        drizzleDb: runtime.drizzleDb,
        shadowRepo: new ShadowIndexRepository(shadowConnectionManager.getDb(), vaultId),
        pathService: services.pathService as never,
        fileSystem: services.fileSystem as never,
        settingsManager: services.settingsManager as never
      })
    }
    deps.setBusy(true)
    try {
      toast.showInfo(t('memory.readiness_organizing', '正在整理记忆…'))
      await services.ragService.batchEmbed()
      await data.refresh()
    } catch (e: unknown) {
      toast.showError(e instanceof Error ? e.message : String(e))
    } finally {
      deps.setBusy(false)
    }
  }

  return { openNodeSource, clearLifeGraph, startOrganize }
}
