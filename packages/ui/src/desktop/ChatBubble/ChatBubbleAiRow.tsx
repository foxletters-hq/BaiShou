import React, { useMemo } from 'react'
import {
  buildAssistantDisplayTimelineFromParts,
  localizeStreamDisplayError,
  type AgentGateSurface,
  type MockChatMessage
} from '@baishou/shared'
import { MessageActionBar } from '../MessageActionBar'
import { AgentMarkdownRenderer, AgentThinkSection } from '../AgentMarkdown'
import { AgentProcessSection } from '../AgentProcessSection'
import { AssistantDisplayTimeline } from '../AssistantDisplayTimeline/AssistantDisplayTimeline'
import { ToolResultGroup } from '../ToolResultGroupCard'
import { resolveDesktopAssistantAvatarSrc } from '../assistant-avatar.util'
import { ChatBubbleAttachments } from './ChatBubbleAttachments'
import { ChatBubbleInlineEditor } from './ChatBubbleInlineEditor'
import { ChatBubbleTokenRow } from './ChatBubbleTokenRow'
import { formatRelativeTime } from './chat-bubble.utils'
import styles from './ChatBubble.module.css'

interface ChatBubbleAiRowProps {
  message: MockChatMessage
  aiProfile: { name: string; avatarPath?: string | null; emoji?: string | null }
  aiName: string
  cleanContent: string
  cleanReasoning: string
  isEditing: boolean
  editedContent: string
  setEditedContent: (v: string) => void
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  onEditorKeyDown: (e: React.KeyboardEvent) => void
  onCancelEdit: () => void
  onSaveEdit: () => void
  onCopy: (e?: React.MouseEvent) => void
  onStartEdit?: () => void
  onRegenerate?: () => void
  onDelete?: () => void
  onBranch?: () => void
  onShowContext?: (msg: MockChatMessage) => void
  onReadAloud?: (content: string) => void
  isTtsPlaying: boolean
  error?: string | null
  gateSurface?: AgentGateSurface
  t: (key: string, fallback: string) => string
}

export const ChatBubbleAiRow: React.FC<ChatBubbleAiRowProps> = (props) => {
  const timelineItems = useMemo(
    () =>
      buildAssistantDisplayTimelineFromParts(props.message.parts, {
        gateSurface: props.gateSurface ?? 'companion'
      }),
    [props.gateSurface, props.message.parts]
  )
  return <ChatBubbleAiRowInner {...props} timelineItems={timelineItems} />
}

const ChatBubbleAiRowInner: React.FC<
  ChatBubbleAiRowProps & {
    timelineItems: ReturnType<typeof buildAssistantDisplayTimelineFromParts>
  }
> = ({
  message,
  aiProfile,
  aiName,
  cleanContent,
  cleanReasoning,
  isEditing,
  editedContent,
  setEditedContent,
  textareaRef,
  onEditorKeyDown,
  onCancelEdit,
  onSaveEdit,
  onCopy,
  onStartEdit,
  onRegenerate,
  onDelete,
  onBranch,
  onShowContext,
  onReadAloud,
  isTtsPlaying,
  error,
  t,
  timelineItems
}) => {
  const visibleToolInvocations = useMemo(
    () => (message.toolInvocations ?? []).filter((inv) => inv.toolName !== 'emoji_send'),
    [message.toolInvocations]
  )
  const hasVisibleText = cleanContent.trim().length > 0
  const hasCardContent =
    timelineItems.length > 0 ||
    cleanReasoning.trim().length > 0 ||
    visibleToolInvocations.length > 0 ||
    hasVisibleText

  return (
    <div className={`${styles.bubbleRow} ${styles.aiRow}`}>
      <div className={styles.avatarWrap}>
        <img
          key={aiProfile.avatarPath ?? 'default'}
          src={resolveDesktopAssistantAvatarSrc(aiProfile.avatarPath)}
          alt="avatar"
          className={styles.avatarImg}
        />
      </div>

      <div className={styles.messageCol}>
        <div className={`${styles.nameTimeRow} ${styles.justifyStart}`}>
          <span className={styles.nameLabel}>{aiName}</span>
          <span className={styles.timeLabel} title={message.timestamp.toLocaleString()}>
            {formatRelativeTime(message.timestamp, t)}
          </span>
        </div>

        {isEditing ? (
          <div className={`${styles.aiBubbleCard} ${styles.editingBubbleCard}`}>
            <ChatBubbleInlineEditor
              isUser={false}
              editedContent={editedContent}
              onChange={setEditedContent}
              onKeyDown={onEditorKeyDown}
              onCancel={onCancelEdit}
              onSave={onSaveEdit}
              textareaRef={textareaRef}
            />
          </div>
        ) : (
          <>
            {hasCardContent ? (
              <div className={styles.aiBubbleCard}>
                {timelineItems.length > 0 ? (
                  <AssistantDisplayTimeline items={timelineItems} />
                ) : (
                  <>
                    {(cleanReasoning || visibleToolInvocations.length > 0) && (
                      <AgentProcessSection
                        reasoningContent={cleanReasoning || undefined}
                        invocations={visibleToolInvocations}
                        hasAnswerText={hasVisibleText}
                      >
                        {cleanReasoning && <AgentThinkSection content={cleanReasoning} />}
                        {visibleToolInvocations.length > 0 && (
                          <ToolResultGroup invocations={visibleToolInvocations} />
                        )}
                      </AgentProcessSection>
                    )}
                    {hasVisibleText && <AgentMarkdownRenderer content={cleanContent} />}
                  </>
                )}
              </div>
            ) : null}
            {message.attachments && message.attachments.length > 0 && (
              <ChatBubbleAttachments
                attachments={message.attachments}
                display="sticker"
                placement="after"
                standalone={!hasCardContent}
              />
            )}
            {error ? (
              <div className={styles.errorBox} role="alert">
                <span className={styles.errorText}>⚠ {localizeStreamDisplayError(error, t)}</span>
              </div>
            ) : null}

            <div className={styles.aiFooterRow}>
              <MessageActionBar
                isAI
                onCopy={onCopy}
                onRetry={onRegenerate}
                onEdit={onStartEdit}
                onDelete={onDelete}
                onBranch={onBranch}
                onReadAloud={onReadAloud ? () => onReadAloud(message.content || '') : undefined}
                isTtsPlaying={isTtsPlaying}
                onShowContext={onShowContext ? () => onShowContext(message) : undefined}
              />
              <ChatBubbleTokenRow
                usage={{
                  inputTokens: message.inputTokens,
                  outputTokens: message.outputTokens,
                  cacheReadInputTokens: message.cacheReadInputTokens,
                  cacheWriteInputTokens: message.cacheWriteInputTokens,
                  costMicros: message.costMicros
                }}
              />
            </div>
          </>
        )}
      </div>
    </div>
  )
}
