import React, { useContext, useEffect, useRef, useState } from 'react'
import { type ForceCollide, type Simulation } from 'd3-force'
import { MainPageCacheActiveContext } from '../../layouts/main-page-cache.context'
import type { GraphForceSimLink, GraphForceSimNode } from './graph-force-canvas.types'
import {
  GRAPH_APPEARANCE_DEFAULTS,
  GRAPH_FORCE_DEFAULTS,
  type GraphAppearanceSettings,
  type GraphForceSettings
} from '@baishou/shared'
import { bindGraphForceCanvasPointer } from './bind-graph-force-canvas-pointer'
import { drawGraphForceFrame } from './graph-force-canvas-draw'
import { createGraphLabelLayoutController } from './graph-label-layout'
import type { GraphCanvasSurfacePalette } from './graph-force-canvas-theme'
import {
  easeGraphForceCameraTowardSelected,
  startGraphForceCameraEase
} from './graph-force-canvas-camera'
import {
  applyGraphForceStrengths,
  desktopGraphCollideRadius,
  graphForceSettingsSignature,
  rebuildGraphForceSimulation
} from './graph-force-canvas-simulation'
import {
  bindGraphForceCanvasViewportObservers,
  reheatAndJitterGraphSimulation
} from './graph-force-canvas-lifecycle'
import type { GraphForceCanvasEngineRefs } from './graph-force-canvas-engine.types'
import type { GraphCanvasEdge, GraphCanvasNode } from './graph-force-canvas.types'
import {
  GRAPH_CANVAS_CAMERA_FOLLOW_LERP,
  GRAPH_CANVAS_LOCATE_TARGET_K
} from './graph-force-canvas.util'
import { useDocumentPageVisible } from './useDocumentPageVisible'

export type { GraphCanvasEdge, GraphCanvasNode } from './graph-force-canvas.types'

export const GraphForceCanvas: React.FC<{
  /** 标签页切走时停力导向 tick，避免隐藏画布继续占 CPU。 */
  paused?: boolean
  nodes: GraphCanvasNode[]
  edges: GraphCanvasEdge[]
  highlightIds?: Set<string>
  /** Selected node + 1-hop neighbors for focus dimming / labels. */
  focusIds?: Set<string>
  selectedId?: string | null
  /** Extra rings for merge-mode multi-select. */
  selectedIds?: Set<string>
  /** Highlight specific edges (pending relation「查看」). */
  highlightEdgeIds?: Set<string>
  /** Camera-fit these node ids on locateSeq (relation pair). */
  locateIds?: string[]
  onSelectNode?: (id: string) => void
  /** Click empty canvas (no drag) clears focus / selection. */
  onClearSelection?: () => void
  forceSettings?: GraphForceSettings
  appearanceSettings?: GraphAppearanceSettings
  animationTick?: number
  /** Bump to pan+zoom the current selectedId into view (e.g. pending「查看」). */
  locateSeq?: number
}> = ({
  paused = false,
  nodes,
  edges,
  highlightIds,
  focusIds,
  selectedId,
  selectedIds,
  highlightEdgeIds,
  locateIds,
  onSelectNode,
  onClearSelection,
  forceSettings = GRAPH_FORCE_DEFAULTS,
  appearanceSettings = GRAPH_APPEARANCE_DEFAULTS,
  animationTick = 0,
  locateSeq = 0
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const simRef = useRef<Simulation<GraphForceSimNode, GraphForceSimLink> | null>(null)
  const nodesRef = useRef<GraphForceCanvasEngineRefs['nodesRef']['current']>([])
  const linksRef = useRef<GraphForceCanvasEngineRefs['linksRef']['current']>([])
  const transformRef = useRef({ x: 0, y: 0, k: 1 })
  const forceRef = useRef<GraphForceSettings>(forceSettings)
  /** 重建时已经应用过当前参数；挂载后的第一次 effect 不再 restart。 */
  const appliedForceRef = useRef(graphForceSettingsSignature(forceSettings))
  const appearanceRef = useRef<GraphAppearanceSettings>(appearanceSettings)
  const paletteRef = useRef<GraphCanvasSurfacePalette | null>(null)
  const hoveredRef = useRef<string | null>(null)
  const dragRef = useRef<GraphForceCanvasEngineRefs['dragRef']['current']>({
    id: null,
    pan: false,
    dragging: false,
    pointerId: null,
    lastX: 0,
    lastY: 0,
    startX: 0,
    startY: 0
  })
  const highlightRef = useRef(highlightIds)
  const focusRef = useRef(focusIds)
  const selectedRef = useRef(selectedId)
  const selectedIdsRef = useRef(selectedIds)
  const highlightEdgeRef = useRef(highlightEdgeIds)
  const locateIdsRef = useRef(locateIds)
  const onSelectRef = useRef(onSelectNode)
  const onClearRef = useRef(onClearSelection)
  const drawRef = useRef<() => void>(() => {})
  const centerRafRef = useRef<number | null>(null)
  const labelAlphaRafRef = useRef<number | null>(null)
  const labelLayoutRef = useRef(createGraphLabelLayoutController())
  const locateSeqRef = useRef(locateSeq)
  const pendingZoomRef = useRef(false)
  /** True while scripted pan/zoom easing is running. */
  const cameraAnimRef = useRef(false)
  /** Keep selected node screen-centered until this timestamp (ms). */
  const followUntilRef = useRef(0)
  /** User is dragging a node or panning; do not fight the pointer with camera follow. */
  const suppressCameraRef = useRef(false)
  /** Pointer is down; async select must not start camera follow until the gesture ends. */
  const interactingRef = useRef(false)
  const kickFollowRef = useRef<() => void>(() => {})
  const easeCameraTowardSelectedRef = useRef<(opts?: { k?: number; alpha?: number }) => boolean>(
    () => false
  )
  const [followKick, setFollowKick] = useState(0)
  const isPageActive = useContext(MainPageCacheActiveContext)
  const isDocumentVisible = useDocumentPageVisible()
  const effectivePaused = paused || !isPageActive || !isDocumentVisible
  const graphFpRef = useRef('')
  const pausedRef = useRef(effectivePaused)
  pausedRef.current = effectivePaused
  const dirtyWhilePausedRef = useRef({ resize: false, palette: false })
  const resizeCanvasRef = useRef<() => void>(() => {})
  const refreshPaletteRef = useRef<() => void>(() => {})
  const cameraEaseCleanupRef = useRef<(() => void) | null>(null)
  const degreeByIdRef = useRef(new Map<string, number>())
  const engineRefsRef = useRef<GraphForceCanvasEngineRefs | null>(null)
  if (!engineRefsRef.current) {
    engineRefsRef.current = {
      canvasRef,
      simRef,
      nodesRef,
      linksRef,
      transformRef,
      forceRef,
      appearanceRef,
      dragRef,
      hoveredRef,
      highlightRef,
      focusRef,
      selectedRef,
      selectedIdsRef,
      highlightEdgeRef,
      locateIdsRef,
      onSelectRef,
      onClearRef,
      drawRef,
      centerRafRef,
      locateSeqRef,
      pendingZoomRef,
      cameraAnimRef,
      followUntilRef,
      suppressCameraRef,
      interactingRef,
      kickFollowRef,
      easeCameraTowardSelectedRef,
      graphFpRef,
      degreeByIdRef,
      pausedRef
    }
  }
  const refs = engineRefsRef.current

  kickFollowRef.current = () => {
    if (interactingRef.current) return
    setFollowKick((n) => n + 1)
  }

  // Sync locate intent during render so topology rebuild in the same commit can seed/center.
  if (locateSeq !== locateSeqRef.current) {
    locateSeqRef.current = locateSeq
    if (locateSeq > 0) {
      pendingZoomRef.current = true
      followUntilRef.current = performance.now() + 1600
    }
  }

  easeCameraTowardSelectedRef.current = (opts) => easeGraphForceCameraTowardSelected(refs, opts)
  forceRef.current = forceSettings
  highlightRef.current = highlightIds
  focusRef.current = focusIds
  selectedRef.current = selectedId
  selectedIdsRef.current = selectedIds
  highlightEdgeRef.current = highlightEdgeIds
  locateIdsRef.current = locateIds
  onSelectRef.current = onSelectNode
  onClearRef.current = onClearSelection

  useEffect(() => {
    const prevNodeSize = appearanceRef.current.nodeSize
    appearanceRef.current = appearanceSettings
    if (prevNodeSize !== appearanceSettings.nodeSize && simRef.current) {
      const collide = simRef.current.force('collide') as ForceCollide<GraphForceSimNode> | undefined
      if (collide) {
        collide.radius((d) =>
          desktopGraphCollideRadius(
            d,
            appearanceSettings.nodeSize,
            degreeByIdRef.current.get(d.id) ?? 0
          )
        )
        if (!pausedRef.current) simRef.current.alpha(0.2).restart()
      }
    }
    if (!pausedRef.current) drawRef.current()
  }, [appearanceSettings])

  // Canvas chrome (resize + theme observer) mounts once; simulation lifecycle is separate.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const unbindObservers = bindGraphForceCanvasViewportObservers({
      canvas,
      ctx,
      refs,
      paletteRef,
      pausedRef,
      dirtyWhilePausedRef,
      resizeCanvasRef,
      refreshPaletteRef
    })
    return () => {
      unbindObservers()
      cameraEaseCleanupRef.current?.()
      cameraEaseCleanupRef.current = null
      if (labelAlphaRafRef.current != null) {
        cancelAnimationFrame(labelAlphaRafRef.current)
        labelAlphaRafRef.current = null
      }
      simRef.current?.stop()
      simRef.current = null
      graphFpRef.current = ''
    }
  }, [refs])

  // Simulation depends only on graph topology — soft-patch metadata when ids unchanged.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const draw = () => {
      if (labelAlphaRafRef.current != null) {
        cancelAnimationFrame(labelAlphaRafRef.current)
        labelAlphaRafRef.current = null
      }
      if (pausedRef.current) return
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (w <= 0 || h <= 0) return

      if (
        !interactingRef.current &&
        !suppressCameraRef.current &&
        !cameraAnimRef.current &&
        followUntilRef.current > performance.now() &&
        (locateIdsRef.current?.length || selectedRef.current)
      ) {
        easeCameraTowardSelectedRef.current({
          k: pendingZoomRef.current
            ? Math.max(transformRef.current.k, GRAPH_CANVAS_LOCATE_TARGET_K)
            : undefined,
          alpha: GRAPH_CANVAS_CAMERA_FOLLOW_LERP
        })
      } else if (pendingZoomRef.current && followUntilRef.current <= performance.now()) {
        pendingZoomRef.current = false
      }

      const { labelAlphaAnimating } = drawGraphForceFrame({
        ctx,
        canvas,
        palette: paletteRef.current ?? undefined,
        width: w,
        height: h,
        transform: transformRef.current,
        nodes: nodesRef.current,
        links: linksRef.current,
        appearance: appearanceRef.current,
        hoveredId: hoveredRef.current,
        draggedId: dragRef.current.dragging ? dragRef.current.id : null,
        isDragging: dragRef.current.dragging,
        highlightIds: highlightRef.current,
        highlightEdgeIds: highlightEdgeRef.current,
        focusIds: focusRef.current,
        selectedId: selectedRef.current,
        selectedIds: selectedIdsRef.current,
        degreeById: degreeByIdRef.current,
        labelLayout: labelLayoutRef.current
      })
      if (labelAlphaAnimating && !pausedRef.current) {
        labelAlphaRafRef.current = requestAnimationFrame(() => {
          labelAlphaRafRef.current = null
          if (!pausedRef.current) drawRef.current()
        })
      }
    }
    drawRef.current = draw

    const rebuilt = rebuildGraphForceSimulation(refs, canvas, nodes, edges)
    if (rebuilt) labelLayoutRef.current.reset()
    if (
      hoveredRef.current &&
      !nodesRef.current.some((simNode) => simNode.id === hoveredRef.current)
    ) {
      hoveredRef.current = null
    }
    if (pausedRef.current) {
      simRef.current?.stop()
      return
    }
    draw()
  }, [nodes, edges, refs])

  useEffect(() => {
    if (effectivePaused) {
      cameraEaseCleanupRef.current?.()
      cameraEaseCleanupRef.current = null
      if (labelAlphaRafRef.current != null) {
        cancelAnimationFrame(labelAlphaRafRef.current)
        labelAlphaRafRef.current = null
      }
      simRef.current?.stop()
      return
    }
    const dirty = dirtyWhilePausedRef.current
    if (dirty.resize) {
      dirty.resize = false
      dirty.palette = false
      resizeCanvasRef.current()
    } else if (dirty.palette) {
      dirty.palette = false
      refreshPaletteRef.current()
    }
    const sim = simRef.current
    if (sim) {
      const signature = graphForceSettingsSignature(forceRef.current)
      if (signature !== appliedForceRef.current) {
        appliedForceRef.current = signature
        applyGraphForceStrengths(sim, forceRef.current, degreeByIdRef.current)
        sim.alpha(Math.max(sim.alpha(), 0.35)).restart()
      } else if (sim.alpha() > sim.alphaMin()) {
        sim.restart()
      }
    }
    drawRef.current()
  }, [effectivePaused])

  useEffect(() => {
    const sim = simRef.current
    if (!sim || pausedRef.current) return
    const signature = graphForceSettingsSignature(forceSettings)
    if (signature === appliedForceRef.current) return
    appliedForceRef.current = signature
    applyGraphForceStrengths(sim, forceSettings, degreeByIdRef.current)
    sim.alpha(0.35).restart()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 按字段订阅
  }, [
    forceSettings.centerStrength,
    forceSettings.linkStrength,
    forceSettings.chargeStrength,
    forceSettings.linkDistance
  ])

  useEffect(() => {
    if (animationTick <= 0) return
    reheatAndJitterGraphSimulation(refs)
  }, [animationTick, refs])

  useEffect(() => {
    const cleanup = startGraphForceCameraEase(refs, { selectedId, locateIds })
    cameraEaseCleanupRef.current = cleanup
    return () => {
      if (cameraEaseCleanupRef.current === cleanup) cameraEaseCleanupRef.current = null
      cleanup()
    }
  }, [selectedId, locateIds, locateSeq, followKick, refs])

  useEffect(() => {
    if (!pausedRef.current) drawRef.current()
  }, [highlightIds, selectedId, selectedIds, focusIds, highlightEdgeIds])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    return bindGraphForceCanvasPointer(canvas, refs)
  }, [refs])

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: '100%',
        height: '100%',
        display: 'block',
        cursor: 'move',
        touchAction: 'none'
      }}
    />
  )
}
