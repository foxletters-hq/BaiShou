import { forceManyBody, type ForceManyBody } from 'd3-force'
import { applyGraphForceIsolatedPairCharge, graphForceChargeDistanceMax } from '@baishou/shared'
import type { GraphForceSimNode } from './graph-force-canvas.types'

export type GraphAwareChargeForce = ((alpha: number) => void) & {
  initialize: (nodes: GraphForceSimNode[], random?: () => number) => void
  configure: (
    chargeStrength: number,
    degreeById: Map<string, number>,
    linkDistance?: number
  ) => void
}

export function desktopConnectedNodeCharge(chargeStrength: number, degree: number): number {
  const base = chargeStrength * 1.65
  const hubBoost = 1 + Math.min(2.4, Math.sqrt(Math.max(0, degree - 1)) * 0.55)
  return base * hubBoost
}

export function desktopChargeDistanceMax(linkDistance: number): number {
  return Math.max(520, graphForceChargeDistanceMax(linkDistance) * 3.2)
}

/**
 * 连通核走度加权 many-body，拉开簇间走廊与 Hub 周围呼吸空间。
 * 独立节点不进四叉树，只跟网格邻居互斥，也不再跟核做 O(n²) 混合排斥。
 */
export function createGraphAwareChargeForce(): GraphAwareChargeForce {
  const manyBody = forceManyBody<GraphForceSimNode>() as ForceManyBody<GraphForceSimNode> & {
    initialize?: (nodes: GraphForceSimNode[], random?: () => number) => void
  }
  let nodes: GraphForceSimNode[] = []
  let degreeById = new Map<string, number>()
  let chargeStrength = 0
  let linkDistance = 70

  function force(alpha: number) {
    const connected: GraphForceSimNode[] = []
    const isolated: GraphForceSimNode[] = []
    for (const node of nodes) {
      if ((degreeById.get(node.id) ?? 0) <= 0) isolated.push(node)
      else connected.push(node)
    }
    if (connected.length > 0) {
      manyBody.strength((d) =>
        desktopConnectedNodeCharge(chargeStrength, degreeById.get(d.id) ?? 1)
      )
      manyBody.distanceMin(12)
      manyBody.distanceMax(desktopChargeDistanceMax(linkDistance))
      manyBody.initialize?.(connected, Math.random)
      manyBody(alpha)
    }
    applyGraphForceIsolatedPairCharge(isolated, chargeStrength * 1.5, alpha)
  }

  force.initialize = (next: GraphForceSimNode[]) => {
    nodes = next
  }

  force.configure = (
    nextCharge: number,
    nextDegree: Map<string, number>,
    nextLinkDistance?: number
  ) => {
    chargeStrength = nextCharge
    degreeById = nextDegree
    if (nextLinkDistance != null) linkDistance = nextLinkDistance
  }

  return force
}
