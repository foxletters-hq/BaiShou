import {
  findGraphCanvasNodeAtPoint,
  graphCanvasApplyZoom,
  graphCanvasWorldPoint,
  GRAPH_CANVAS_DRAG_THRESHOLD_PX
} from './graph-force-canvas.util'
import type { GraphForceCanvasEngineRefs } from './graph-force-canvas-engine.types'

/** 指针停止移动超过该窗口后立即将 alphaTarget 归零，消除按住节点静止时的邻居高频抖动。 */
export const GRAPH_CANVAS_DRAG_IDLE_DECAY_MS = 80
export const GRAPH_CANVAS_DRAG_ALPHA_TARGET = 0.12
export const GRAPH_CANVAS_DRAG_WARM_ALPHA = 0.16
export const GRAPH_CANVAS_DRAG_MIN_STEP_SQ_PX = 1.5

function stopCameraFollow(refs: GraphForceCanvasEngineRefs): void {
  refs.suppressCameraRef.current = true
  refs.cameraAnimRef.current = false
  refs.followUntilRef.current = 0
  refs.pendingZoomRef.current = false
  if (refs.centerRafRef.current != null) {
    cancelAnimationFrame(refs.centerRafRef.current)
    refs.centerRafRef.current = null
  }
}

export function bindGraphForceCanvasPointer(
  canvas: HTMLCanvasElement,
  refs: GraphForceCanvasEngineRefs
): () => void {
  let idleDecayTimer: ReturnType<typeof setTimeout> | null = null

  const clearIdleDecayTimer = () => {
    if (idleDecayTimer != null) {
      clearTimeout(idleDecayTimer)
      idleDecayTimer = null
    }
  }

  const scheduleIdleDecay = () => {
    clearIdleDecayTimer()
    idleDecayTimer = setTimeout(() => {
      idleDecayTimer = null
      refs.simRef.current?.alphaTarget(0)
    }, GRAPH_CANVAS_DRAG_IDLE_DECAY_MS)
  }

  const releasePinnedNode = (nodeId: string | null) => {
    if (!nodeId) return
    const n = refs.nodesRef.current.find((x) => x.id === nodeId)
    if (n) {
      n.fx = null
      n.fy = null
    }
  }

  const toWorld = (clientX: number, clientY: number) => {
    const rect = canvas.getBoundingClientRect()
    return graphCanvasWorldPoint(clientX, clientY, rect, refs.transformRef.current)
  }

  const findNode = (x: number, y: number) =>
    findGraphCanvasNodeAtPoint(
      refs.nodesRef.current,
      x,
      y,
      refs.appearanceRef.current.nodeSize,
      refs.degreeByIdRef.current
    )

  const setHovered = (nextId: string | null) => {
    if (refs.hoveredRef.current === nextId) return
    refs.hoveredRef.current = nextId
    refs.drawRef.current()
  }

  const onDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return
    clearIdleDecayTimer()
    refs.interactingRef.current = true
    stopCameraFollow(refs)
    const p = toWorld(ev.clientX, ev.clientY)
    const hit = findNode(p.x, p.y)
    try {
      canvas.setPointerCapture(ev.pointerId)
    } catch {
      // ignore capture failures
    }
    if (hit) {
      refs.hoveredRef.current = hit.id
      hit.fx = hit.x
      hit.fy = hit.y
      refs.dragRef.current = {
        id: hit.id,
        pan: false,
        dragging: false,
        pointerId: ev.pointerId,
        lastX: ev.clientX,
        lastY: ev.clientY,
        startX: ev.clientX,
        startY: ev.clientY
      }
    } else {
      refs.hoveredRef.current = null
      refs.dragRef.current = {
        id: null,
        pan: true,
        dragging: false,
        pointerId: ev.pointerId,
        lastX: ev.clientX,
        lastY: ev.clientY,
        startX: ev.clientX,
        startY: ev.clientY
      }
    }
    canvas.style.cursor = 'move'
  }

  const onMove = (ev: PointerEvent) => {
    const drag = refs.dragRef.current
    if (drag.pointerId != null && ev.pointerId !== drag.pointerId) return
    if (drag.pointerId == null) {
      const p = toWorld(ev.clientX, ev.clientY)
      const hit = findNode(p.x, p.y)
      canvas.style.cursor = hit ? 'pointer' : 'move'
      setHovered(hit?.id ?? null)
      return
    }
    canvas.style.cursor = 'move'
    if (drag.pan) {
      const dist = Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY)
      if (!drag.dragging) {
        if (dist < GRAPH_CANVAS_DRAG_THRESHOLD_PX) return
        drag.dragging = true
        stopCameraFollow(refs)
      }
      refs.transformRef.current.x += ev.clientX - drag.lastX
      refs.transformRef.current.y += ev.clientY - drag.lastY
      drag.lastX = ev.clientX
      drag.lastY = ev.clientY
      refs.drawRef.current()
      return
    }
    if (!drag.id) return
    const dist = Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY)
    if (!drag.dragging) {
      if (dist < GRAPH_CANVAS_DRAG_THRESHOLD_PX) return
      drag.dragging = true
      stopCameraFollow(refs)
    }
    const stepDx = ev.clientX - drag.lastX
    const stepDy = ev.clientY - drag.lastY
    if (stepDx * stepDx + stepDy * stepDy <= GRAPH_CANVAS_DRAG_MIN_STEP_SQ_PX) return
    drag.lastX = ev.clientX
    drag.lastY = ev.clientY

    const p = toWorld(ev.clientX, ev.clientY)
    const n = refs.nodesRef.current.find((x) => x.id === drag.id)
    if (!n) return
    n.fx = p.x
    n.fy = p.y
    const sim = refs.simRef.current
    if (sim) {
      if (sim.alpha() < GRAPH_CANVAS_DRAG_WARM_ALPHA) {
        sim.alpha(GRAPH_CANVAS_DRAG_WARM_ALPHA)
      }
      sim.alphaTarget(GRAPH_CANVAS_DRAG_ALPHA_TARGET).restart()
    }
    scheduleIdleDecay()
    refs.drawRef.current()
  }

  const onLeave = () => {
    if (refs.dragRef.current.pointerId != null) return
    canvas.style.cursor = 'move'
    setHovered(null)
  }

  const endDrag = (ev: PointerEvent) => {
    const drag = refs.dragRef.current
    if (drag.pointerId == null) return
    if (ev.pointerId !== drag.pointerId) return
    clearIdleDecayTimer()
    const wasNodeClick = Boolean(drag.id) && !drag.dragging
    if (drag.pointerId != null) {
      try {
        canvas.releasePointerCapture(drag.pointerId)
      } catch {
        // ignore
      }
    }
    if (drag.pan && !drag.dragging) {
      refs.onClearRef.current?.()
    }
    if (drag.id) {
      releasePinnedNode(drag.id)
      if (drag.dragging) {
        refs.simRef.current?.alphaTarget(0)
      }
    }
    refs.dragRef.current = {
      id: null,
      pan: false,
      dragging: false,
      pointerId: null,
      lastX: 0,
      lastY: 0,
      startX: 0,
      startY: 0
    }
    refs.interactingRef.current = false
    if (wasNodeClick && drag.id) {
      if (refs.selectedRef.current === drag.id) refs.kickFollowRef.current()
      else refs.onSelectRef.current?.(drag.id)
    }
    canvas.style.cursor = drag.id ? 'pointer' : 'move'
    refs.drawRef.current()
  }

  const onWheel = (ev: WheelEvent) => {
    ev.preventDefault()
    stopCameraFollow(refs)
    const rect = canvas.getBoundingClientRect()
    const mx = ev.clientX - rect.left
    const my = ev.clientY - rect.top
    const next = graphCanvasApplyZoom(refs.transformRef.current, mx, my, ev.deltaY)
    if (!next) return
    refs.transformRef.current = next
    const worldPt = graphCanvasWorldPoint(ev.clientX, ev.clientY, rect, next)
    refs.hoveredRef.current = findNode(worldPt.x, worldPt.y)?.id ?? null
    refs.drawRef.current()
  }

  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerleave', onLeave)
  canvas.addEventListener('pointerup', endDrag)
  canvas.addEventListener('pointercancel', endDrag)
  canvas.addEventListener('lostpointercapture', endDrag)
  canvas.addEventListener('wheel', onWheel, { passive: false })
  return () => {
    clearIdleDecayTimer()
    releasePinnedNode(refs.dragRef.current.id)
    refs.hoveredRef.current = null
    refs.simRef.current?.alphaTarget(0)
    canvas.removeEventListener('pointerdown', onDown)
    canvas.removeEventListener('pointermove', onMove)
    canvas.removeEventListener('pointerleave', onLeave)
    canvas.removeEventListener('pointerup', endDrag)
    canvas.removeEventListener('pointercancel', endDrag)
    canvas.removeEventListener('lostpointercapture', endDrag)
    canvas.removeEventListener('wheel', onWheel)
    refs.dragRef.current = {
      id: null,
      pan: false,
      dragging: false,
      pointerId: null,
      lastX: 0,
      lastY: 0,
      startX: 0,
      startY: 0
    }
  }
}
