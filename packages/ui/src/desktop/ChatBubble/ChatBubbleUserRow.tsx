import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import type { MockChatMessage } from '@baishou/shared'
import {
  DESKTOP_USER_MESSAGE_COLLAPSE_TRIGGER_HEIGHT_PX,
  shouldCollapseUserMessage
} from '../../shared/chat-bubble/user-message-collapse.util'
import { MessageActionBar } from '../MessageActionBar'
import { ChatBubbleAttachments } from './ChatBubbleAttachments'
import { ChatBubbleInlineEditor } from './ChatBubbleInlineEditor'
import { UserMessageSkillContent } from './UserMessageSkillContent'
import { formatRelativeTime } from './chat-bubble.utils'
import styles from './ChatBubble.module.css'
import userAttStyles from './ChatBubbleUserAttachments.module.css'
import { resolveDesktopUserAvatarSrc } from '../user-avatar.util'

interface ChatBubbleUserRowProps {
  message: MockChatMessage
  userProfile: { nickname: string; avatarPath?: string | null }
  isEditing: boolean
  editedContent: string
  setEditedContent: (v: string) => void
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  onEditorKeyDown: (e: React.KeyboardEvent) => void
  onCancelEdit: () => void
  onSaveEdit: () => void
  onResendEdit?: () => void
  hasResendEdit: boolean
  onCopy: (e?: React.MouseEvent) => void
  onStartEdit?: () => void
  onResend?: () => void
  onDelete?: () => void
  onShowContext?: (msg: MockChatMessage) => void
  t: (key: string, fallback: string) => string
}

export const ChatBubbleUserRow: React.FC<ChatBubbleUserRowProps> = ({
  message,
  userProfile,
  isEditing,
  editedContent,
  setEditedContent,
  textareaRef,
  onEditorKeyDown,
  onCancelEdit,
  onSaveEdit,
  onResendEdit,
  hasResendEdit,
  onCopy,
  onStartEdit,
  onResend,
  onDelete,
  onShowContext,
  t
}) => {
  const allAttachments = message.attachments ?? []
  const imageAttachments = allAttachments.filter((att) => att.isImage)
  const fileAttachments = allAttachments.filter((att) => !att.isImage)
  const hasTextOrRefs = Boolean(
    message.content?.trim() || message.skillRefs?.length || message.fileRefs?.length
  )
  const shouldRenderUserBubbleCard = hasTextOrRefs || fileAttachments.length > 0

  const userContentRef = useRef<HTMLDivElement | null>(null)
  const [expandedForId, setExpandedForId] = useState<string | null>(null)
  const isExpanded = expandedForId === message.id
  const heuristicCollapsible = useMemo(
    () => shouldCollapseUserMessage(message.content || '', 'desktop'),
    [message.content]
  )
  const [measuredCollapsible, setMeasuredCollapsible] = useState<boolean | null>(null)

  useLayoutEffect(() => {
    const el = userContentRef.current
    if (!el || isEditing || !hasTextOrRefs) {
      setMeasuredCollapsible(null)
      return
    }
    const checkOverflow = () => {
      setMeasuredCollapsible(el.scrollHeight > DESKTOP_USER_MESSAGE_COLLAPSE_TRIGGER_HEIGHT_PX)
    }
    checkOverflow()
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(checkOverflow)
      ro.observe(el)
      return () => ro.disconnect()
    }
    return undefined
  }, [message.id, message.content, message.skillRefs, message.fileRefs, isEditing, hasTextOrRefs])

  const canCollapse = hasTextOrRefs && (measuredCollapsible ?? heuristicCollapsible)
  const isCollapsed = canCollapse && !isExpanded

  return (
    <div className={`${styles.bubbleRow} ${styles.userRow}`}>
      <div className={styles.messageCol}>
        <div className={`${styles.nameTimeRow} ${styles.justifyEnd}`}>
          <span className={styles.timeLabel} title={message.timestamp.toLocaleString()}>
            {formatRelativeTime(message.timestamp, t)}
          </span>
          <span className={styles.nameLabel}>{userProfile.nickname}</span>
        </div>

        {imageAttachments.length > 0 && (
          <div
            className={`${userAttStyles.userStandaloneImagesRow}${
              isEditing || shouldRenderUserBubbleCard
                ? ` ${userAttStyles.userStandaloneImagesAboveBubble}`
                : ''
            }`}
          >
            <ChatBubbleAttachments
              attachments={imageAttachments}
              display={imageAttachments.length === 1 ? 'userCardSingle' : 'userCardGrid'}
              standalone
              alignEnd
            />
          </div>
        )}

        {isEditing ? (
          <div className={`${styles.userBubbleCard} ${styles.editingBubbleCard}`}>
            <ChatBubbleInlineEditor
              isUser
              editedContent={editedContent}
              onChange={setEditedContent}
              onKeyDown={onEditorKeyDown}
              onCancel={onCancelEdit}
              onSave={onSaveEdit}
              onResend={hasResendEdit ? onResendEdit : undefined}
              textareaRef={textareaRef}
            />
          </div>
        ) : (
          <>
            {shouldRenderUserBubbleCard && (
              <div
                className={`${styles.userBubbleCard}${
                  canCollapse ? ` ${styles.userBubbleCardCollapsible}` : ''
                }`}
              >
                {fileAttachments.length > 0 && (
                  <ChatBubbleAttachments
                    attachments={fileAttachments}
                    standalone={!hasTextOrRefs}
                  />
                )}
                {hasTextOrRefs && (
                  <div
                    ref={userContentRef}
                    className={`${styles.userTextCollapsibleWrap}${
                      isCollapsed ? ` ${styles.userTextCollapsed}` : ''
                    }`}
                  >
                    <UserMessageSkillContent
                      className={styles.textContentUser}
                      text={message.content || ''}
                      skillRefs={message.skillRefs}
                      fileRefs={message.fileRefs}
                    />
                  </div>
                )}
                {canCollapse && (
                  <button
                    type="button"
                    className={
                      isCollapsed ? styles.userCollapseTapZone : styles.userCollapseTapZoneExpanded
                    }
                    aria-expanded={isExpanded}
                    aria-label={
                      isExpanded ? t('common.collapse', '收起') : t('common.expand', '展开')
                    }
                    title={isExpanded ? t('common.collapse', '收起') : t('common.expand', '展开')}
                    onClick={() =>
                      setExpandedForId((prev) => (prev === message.id ? null : message.id))
                    }
                  >
                    {isExpanded ? (
                      <ChevronUp size={16} strokeWidth={2.4} />
                    ) : (
                      <ChevronDown size={16} strokeWidth={2.4} />
                    )}
                  </button>
                )}
              </div>
            )}
            <div className={styles.userFooterRow}>
              <MessageActionBar
                isAI={false}
                onCopy={onCopy}
                onRetry={onResend}
                onEdit={onStartEdit}
                onDelete={onDelete}
                onShowContext={onShowContext ? () => onShowContext(message) : undefined}
              />
            </div>
          </>
        )}
      </div>

      <div className={styles.avatarWrap}>
        <img
          src={resolveDesktopUserAvatarSrc(userProfile.avatarPath)}
          alt="avatar"
          className={styles.avatarImg}
        />
      </div>
    </div>
  )
}
