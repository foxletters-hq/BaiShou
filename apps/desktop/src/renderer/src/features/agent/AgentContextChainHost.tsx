import React from 'react'
import { ContextChainPanel } from '@baishou/ui'
import type { useAgentChatFlow } from './hooks/useAgentChatFlow'

type FlowType = ReturnType<typeof useAgentChatFlow>

export const AgentContextChainHost = React.memo(function AgentContextChainHost({
  sessionId,
  contextDialogState,
  setContextDialogState,
  contextRecompressJob,
  recompressStreamText,
  recompressStreamReasoning,
  runContextRecompress,
  dismissContextRecompressError
}: {
  sessionId?: string
  contextDialogState: FlowType['contextDialogState']
  setContextDialogState: FlowType['setContextDialogState']
  contextRecompressJob: FlowType['contextRecompressJob']
  recompressStreamText: string
  recompressStreamReasoning: string
  runContextRecompress: FlowType['runContextRecompress']
  dismissContextRecompressError: FlowType['dismissContextRecompressError']
}) {
  if (!contextDialogState.flatEntries) return null
  return (
    <ContextChainPanel
      key={contextDialogState.message?.id ?? 'context-chain'}
      isOpen={contextDialogState.isOpen}
      onClose={() =>
        setContextDialogState((prev) => ({
          ...prev,
          isOpen: false
        }))
      }
      message={
        contextDialogState.message ?? {
          id: '',
          sessionId: sessionId || '',
          role: 'assistant',
          content: '',
          timestamp: new Date()
        }
      }
      flatEntries={contextDialogState.flatEntries}
      meta={contextDialogState.meta}
      compressedContent={contextDialogState.compressedContent}
      systemPrompt={contextDialogState.systemPrompt}
      sessionId={contextDialogState.sessionId ?? sessionId}
      onCompressionSummaryUpdated={(summaryText) => {
        setContextDialogState((prev) => ({
          ...prev,
          compressedContent: summaryText,
          flatEntries: prev.flatEntries?.map((entry) =>
            entry.kind === 'compression-summary' ? { ...entry, summaryText } : entry
          )
        }))
      }}
      recompressBusy={contextRecompressJob?.status === 'running'}
      recompressStartedAt={
        contextRecompressJob?.status === 'running' ? contextRecompressJob.startedAt : undefined
      }
      recompressStreamText={recompressStreamText}
      recompressStreamReasoning={recompressStreamReasoning}
      recompressError={contextRecompressJob?.status === 'error' ? contextRecompressJob.error : null}
      onRecompress={() => {
        const sid = contextDialogState.sessionId ?? sessionId
        if (sid) void runContextRecompress(sid)
      }}
      onRecompressDismissError={dismissContextRecompressError}
    />
  )
})
