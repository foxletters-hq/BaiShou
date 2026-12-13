import React, { useCallback } from 'react'
import { AgentGateDock, toast } from '@baishou/ui'
import { useAgentGateInboxStore } from '@baishou/store'
import {
  isLocalCompanionAskRequestId,
  waitForLiveCompanionAskRequest
} from './utils/running-companion-ask-request.util'

type GateReplyPayload = Parameters<React.ComponentProps<typeof AgentGateDock>['onReply']>[0]

export const AgentCompanionGateDock = React.memo(function AgentCompanionGateDock({
  sessionId,
  t,
  isReplying,
  replyAgentGate,
  scrollToBottom,
  dockRequest,
  gateQueueIndex,
  gateQueueTotal,
  onQueuePrev,
  onQueueNext,
  sameActionCount
}: {
  sessionId?: string
  t: (key: string, fallback: string) => string
  isReplying: boolean
  replyAgentGate: (payload: GateReplyPayload) => Promise<void>
  scrollToBottom: () => void
  dockRequest: React.ComponentProps<typeof AgentGateDock>['request']
  gateQueueIndex: number
  gateQueueTotal: number
  onQueuePrev: () => void
  onQueueNext: () => void
  sameActionCount: number
}) {
  const handleReply = useCallback(
    async (payload: GateReplyPayload) => {
      let requestId = payload.requestId
      if (isLocalCompanionAskRequestId(requestId)) {
        const live = sessionId
          ? await waitForLiveCompanionAskRequest({
              sessionId,
              listPending: (sid) => window.api.agentGate.listPending(sid),
              readInbox: () => useAgentGateInboxStore.getState().pending
            })
          : undefined
        if (!live) {
          toast.showError(t('agent_gate.ask_not_ready', '确认卡还没连上，请再点一次'))
          return
        }
        requestId = live.id
      }
      await replyAgentGate({ ...payload, requestId })
      scrollToBottom()
    },
    [sessionId, t, replyAgentGate, scrollToBottom]
  )

  return (
    <AgentGateDock
      request={dockRequest}
      isReplying={isReplying}
      onReply={handleReply}
      queueIndex={gateQueueIndex}
      queueTotal={gateQueueTotal}
      onQueuePrev={onQueuePrev}
      onQueueNext={onQueueNext}
      sameActionCount={sameActionCount}
      placement="inline"
    />
  )
})
