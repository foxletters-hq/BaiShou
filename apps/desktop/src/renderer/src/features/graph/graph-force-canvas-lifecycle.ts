import type { MutableRefObject } from 'react'
import {
  resolveGraphCanvasSurfacePalette,
  type GraphCanvasSurfacePalette
} from './graph-force-canvas-theme'
import { applyGraphForceCenter, fitInitialGraphCanvasCamera } from './graph-force-canvas-simulation'
import type { GraphForceCanvasEngineRefs } from './graph-force-canvas-engine.types'
import { seedGraphForceNodePosition } from './graph-force-canvas.util'

export interface GraphForceDirtyWhilePausedState {
  resize: boolean
  palette: boolean
}

export function bindGraphForceCanvasViewportObservers(params: {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  refs: GraphForceCanvasEngineRefs
  paletteRef: MutableRefObject<GraphCanvasSurfacePalette | null>
  pausedRef: MutableRefObject<boolean>
  dirtyWhilePausedRef: MutableRefObject<GraphForceDirtyWhilePausedState>
  resizeCanvasRef: MutableRefObject<() => void>
  refreshPaletteRef: MutableRefObject<() => void>
}): () => void {
  const {
    canvas,
    ctx,
    refs,
    paletteRef,
    pausedRef,
    dirtyWhilePausedRef,
    resizeCanvasRef,
    refreshPaletteRef
  } = params

  const refreshPalette = () => {
    paletteRef.current = resolveGraphCanvasSurfacePalette(canvas)
  }
  refreshPaletteRef.current = refreshPalette

  let pendingInitialFit = true
  const resize = () => {
    const parent = canvas.parentElement
    const cw = parent ? parent.clientWidth : 800
    const ch = parent ? parent.clientHeight : 600
    if (cw <= 0 || ch <= 0) return
    const w = Math.max(1, cw)
    const h = Math.max(1, ch)
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.floor(w * dpr)
    canvas.height = Math.floor(h * dpr)
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    refreshPalette()
    if (
      pendingInitialFit &&
      w >= 120 &&
      h >= 120 &&
      refs.nodesRef.current.length >= 24 &&
      refs.transformRef.current.k === 1 &&
      refs.transformRef.current.x === 0 &&
      refs.transformRef.current.y === 0 &&
      !refs.selectedRef.current
    ) {
      fitInitialGraphCanvasCamera(refs, w, h)
      pendingInitialFit = false
    }
    if (!pausedRef.current) refs.drawRef.current()
  }
  resizeCanvasRef.current = resize

  const onViewportResize = () => {
    if (pausedRef.current) {
      dirtyWhilePausedRef.current.resize = true
      return
    }
    resize()
  }

  if (!pausedRef.current) {
    refreshPalette()
    resize()
  } else {
    dirtyWhilePausedRef.current.resize = true
  }

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onViewportResize) : null
  if (ro && canvas.parentElement) ro.observe(canvas.parentElement)

  const mo =
    typeof MutationObserver !== 'undefined' && typeof document !== 'undefined'
      ? new MutationObserver(() => {
          if (pausedRef.current) {
            dirtyWhilePausedRef.current.palette = true
            return
          }
          refreshPalette()
          refs.drawRef.current()
        })
      : null
  if (mo && document.documentElement) {
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style']
    })
  }

  window.addEventListener('resize', onViewportResize)
  return () => {
    window.removeEventListener('resize', onViewportResize)
    ro?.disconnect()
    mo?.disconnect()
  }
}

export function reheatAndJitterGraphSimulation(refs: GraphForceCanvasEngineRefs): void {
  const sim = refs.simRef.current
  if (!sim || refs.pausedRef?.current) return
  const canvas = refs.canvasRef.current
  const w = Math.max(1, canvas?.clientWidth ?? 800)
  const h = Math.max(1, canvas?.clientHeight ?? 600)
  const { x: tx, y: ty, k } = refs.transformRef.current
  const cx = k > 0 ? (w / 2 - tx) / k : w / 2
  const cy = k > 0 ? (h / 2 - ty) / k : h / 2
  applyGraphForceCenter(sim, cx, cy)
  const isolatedCount = refs.nodesRef.current.filter(
    (n) => (refs.degreeByIdRef.current.get(n.id) ?? 0) <= 0
  ).length
  const jitter = 48
  for (const n of refs.nodesRef.current) {
    if (n.x == null || n.y == null) continue
    if ((refs.degreeByIdRef.current.get(n.id) ?? 0) <= 0) {
      const pos = seedGraphForceNodePosition({
        locating: false,
        isSelected: false,
        isolated: true,
        isolatedCount,
        cx,
        cy,
        nodeCount: refs.nodesRef.current.length
      })
      n.x = pos.x
      n.y = pos.y
      n.vx = 0
      n.vy = 0
      continue
    }
    n.x += (Math.random() - 0.5) * jitter * 2
    n.y += (Math.random() - 0.5) * jitter * 2
    n.vx = (Math.random() - 0.5) * 12
    n.vy = (Math.random() - 0.5) * 12
  }
  sim.alpha(1).alphaTarget(0).restart()
  refs.drawRef.current()
}
