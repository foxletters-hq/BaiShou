import { AgentGateKind } from './agent-gate.enums'
import {
  mergeAgentGatePreviews,
  shouldDisableAlwaysForPreview,
  type AgentGatePreview
} from './agent-gate-preview.types'
import type { AgentGateRequest, AgentGateResourceRef } from './agent-gate.types'
import { extractAgentGateResourcesFromMetadata } from './agent-gate-policy.util'

/** 可并入同一张确认卡的同类工具调用；提问 / 不完整预览不合并。 */
export function resolveAgentGateToolCoalesceKey(input: {
  kind: AgentGateKind
  action: string
  resources?: AgentGateResourceRef[]
  preview?: AgentGatePreview
  metadata?: Record<string, unknown>
}): string | null {
  if (input.kind !== AgentGateKind.Tool) return null
  if (input.preview?.type === 'command' && shouldDisableAlwaysForPreview(input.preview)) {
    return null
  }

  if (input.action === 'external_directory') {
    return 'external_directory'
  }

  const external = (input.resources ?? []).find((item) => item.kind === 'external_path')
  if (external) {
    return `${input.action}::external::${external.value}`
  }
  return input.action
}

export function resolveAgentGateVisibleGroupKey(
  request: Pick<AgentGateRequest, 'id' | 'sessionId' | 'kind' | 'action' | 'preview' | 'metadata'>
): string {
  const key = resolveAgentGateToolCoalesceKey({
    kind: request.kind,
    action: request.action,
    resources: extractAgentGateResourcesFromMetadata(request.metadata),
    preview: request.preview,
    metadata: request.metadata
  })
  return key ? `${request.sessionId}::${key}` : request.id
}

/** 收件箱只保留用户会看到的确认卡：同类工具并成一项。 */
export function collapseAgentGatePendingRequests<T extends AgentGateRequest>(requests: T[]): T[] {
  const groups = new Map<string, T[]>()
  const order: string[] = []
  for (const request of requests) {
    const groupKey = resolveAgentGateVisibleGroupKey(request)
    const list = groups.get(groupKey)
    if (!list) {
      groups.set(groupKey, [request])
      order.push(groupKey)
    } else {
      list.push(request)
    }
  }

  return order.map((groupKey) => {
    const items = groups.get(groupKey)!
    items.sort((a, b) => {
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt
      return a.id.localeCompare(b.id)
    })
    const head = items[0]!
    const uniqueIds = new Set(items.map((item) => item.id))
    const previews = mergeAgentGatePreviews(...items)
    const coalescedCount = Math.max(head.coalescedCount ?? 1, uniqueIds.size)
    const previewsChanged =
      previews.length !== (head.previews?.length ?? (head.preview ? 1 : 0)) ||
      previews.some((preview, index) => preview !== (head.previews?.[index] ?? head.preview))
    if (coalescedCount === (head.coalescedCount ?? 1) && !previewsChanged) return head
    return {
      ...head,
      coalescedCount,
      previews: previews.length > 0 ? previews : head.previews,
      preview: head.preview ?? previews[0]
    }
  })
}
