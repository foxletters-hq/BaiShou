import React, { useMemo } from 'react'
import { mapAttachmentsFromParts } from '@baishou/shared'
import { ChatBubble, CompressionActivityBar, CompressionDivider } from '@baishou/ui'
import type { useMessageActions } from '../hooks/useMessageActions'
import styles from '../AgentScreen.module.css'

export interface PersistedCompactionRecord {
  streamTranscript?: string
  streamReasoning?: string
  phase?: 'auto' | 'manual'
  status?: 'completed' | 'failed'
  thoughtDurationMs?: number
  summaryDurationMs?: number
}

export function renderPersistedCompactionBar(
  record: PersistedCompactionRecord,
  phase: 'auto' | 'manual' = 'auto'
) {
  return (
    <>
      <CompressionActivityBar
        phase={record.phase ?? phase}
        summary={record.streamTranscript ?? ''}
        reasoning={record.streamReasoning ?? ''}
        isActive={false}
        thoughtDurationMs={record.thoughtDurationMs}
        summaryDurationMs={record.summaryDurationMs}
      />
      {record.status !== 'failed' && <CompressionDivider />}
    </>
  )
}

const NOOP = () => {}

export const PersistedMessageRow = React.memo(function PersistedMessageRow(props: {
  msg: any
  buildBubbleMessage: (msg: any, attachments: any) => any
  bubbleUserProfile: { nickname: string; avatarPath?: string }
  bubbleAiProfile: { name: string; avatarPath?: string; emoji?: string }
  isTtsPlaying: boolean
  persistedError: string | null | undefined
  persistedCompaction: PersistedCompactionRecord | null
  isLiveCompressionAnchor: boolean
  liveCompressionPhase: 'auto' | 'manual'
  liveCompressionText: string
  liveCompressionReasoning: string
  actions: ReturnType<typeof useMessageActions>
  onShowContext: (bubbleMessage: any, sourceMsg: any) => void
}) {
  const {
    msg,
    buildBubbleMessage,
    bubbleUserProfile,
    bubbleAiProfile,
    isTtsPlaying,
    persistedError,
    persistedCompaction,
    isLiveCompressionAnchor,
    liveCompressionPhase,
    liveCompressionText,
    liveCompressionReasoning,
    actions,
    onShowContext
  } = props

  const bubbleAttachments = useMemo(
    () => msg.attachments ?? mapAttachmentsFromParts(msg.parts),
    [msg.attachments, msg.parts]
  )

  const bubbleMessage = useMemo(
    () => buildBubbleMessage(msg, bubbleAttachments),
    [buildBubbleMessage, msg, bubbleAttachments]
  )

  const hasPersistedCompressionContent = Boolean(
    persistedCompaction &&
    persistedCompaction.status !== 'failed' &&
    (Boolean(persistedCompaction.streamTranscript?.trim()) ||
      Boolean(persistedCompaction.streamReasoning?.trim()))
  )

  const compactionSummary = isLiveCompressionAnchor
    ? liveCompressionText
    : (persistedCompaction?.streamTranscript ?? '')
  const compactionReasoning = isLiveCompressionAnchor
    ? liveCompressionReasoning
    : (persistedCompaction?.streamReasoning ?? '')
  const compactionPhase = isLiveCompressionAnchor
    ? liveCompressionPhase
    : (persistedCompaction?.phase ?? 'auto')

  return (
    <>
      <ChatBubble
        message={bubbleMessage}
        userProfile={bubbleUserProfile}
        aiProfile={bubbleAiProfile}
        onShowContext={
          msg.role === 'user' || msg.role === 'assistant' ? (m) => onShowContext(m, msg) : undefined
        }
        onReadAloud={
          msg.role === 'assistant'
            ? (content) => actions.handleReadAloud(content, msg.id)
            : undefined
        }
        isTtsPlaying={isTtsPlaying}
        onRegenerate={msg.role === 'assistant' ? () => actions.handleRegenerate(msg) : undefined}
        onEdit={NOOP}
        onSaveEdit={(newContent) => actions.handleSaveEdit(msg, newContent)}
        onResendEdit={(newContent) => actions.handleResendEdit(msg, newContent)}
        onResend={msg.role === 'user' ? () => actions.handleResend(msg) : undefined}
        onDelete={() => actions.handleDelete(msg)}
        onBranch={msg.role === 'assistant' ? () => actions.handleBranch(msg) : undefined}
        error={persistedError}
      />
      {(isLiveCompressionAnchor || hasPersistedCompressionContent) && (
        <div className={styles.compressionAnchor}>
          {isLiveCompressionAnchor ? (
            <CompressionActivityBar
              phase={compactionPhase}
              summary={compactionSummary}
              reasoning={compactionReasoning}
              isActive
            />
          ) : (
            renderPersistedCompactionBar(persistedCompaction!, persistedCompaction?.phase ?? 'auto')
          )}
        </div>
      )}
    </>
  )
})
