import { isAgentGateScopeOnSurface, type AgentGateRequest } from '@baishou/shared'

export interface PendingRequestGroupLike {
  requests: ReadonlyArray<AgentGateRequest>
}

/** 过滤掉当前对话已由内联/弹窗卡片直接承载的伙伴待确认请求，避免在底部重复出现 */
export function filterCrossSessionPendingRequests(
  groups: ReadonlyArray<PendingRequestGroupLike>,
  currentSessionId?: string | null
): AgentGateRequest[] {
  const out: AgentGateRequest[] = []
  for (const group of groups) {
    for (const request of group.requests) {
      const handledInCurrentSession =
        Boolean(currentSessionId) &&
        request.sessionId === currentSessionId &&
        isAgentGateScopeOnSurface('companion', request.scope)
      if (!handledInCurrentSession) {
        out.push(request)
      }
    }
  }
  return out
}
