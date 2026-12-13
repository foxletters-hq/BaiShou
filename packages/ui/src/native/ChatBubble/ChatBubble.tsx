import React, { useCallback, useMemo, useState } from 'react'
import { View, Text } from 'react-native'
import { useTranslation } from 'react-i18next'
import { parseRedactedThinking } from '../../shared/chat-bubble/redacted-thinking'
import { NativeCollapsibleUserText } from './NativeCollapsibleUserText'
import { useNativeTheme } from '../../native/theme'
import { NativeChatBubbleInlineEditor } from './NativeChatBubbleInlineEditor'
import { AgentMarkdownRenderer } from '../AgentMarkdown'
import { NativeImagePreviewModal } from '../DiaryEditor/NativeImagePreviewModal'
import { NativeAssistantProcessBlock } from './NativeAssistantProcessBlock'
import {
  composerExtraPlain,
  localizeStreamDisplayError,
  type MockChatAttachment
} from '@baishou/shared'
import { AssistantDisplayTimeline } from '../AssistantDisplayTimeline/AssistantDisplayTimeline'
import type { ChatBubbleProps } from './chat-bubble.types'
import { useNativeAssistantTimeline } from './useNativeAssistantTimeline'
import { chatBubbleStyles as styles } from './chat-bubble.styles'
import { nativeSkillCiteStyles } from './native-skill-cite.styles'
import { NativeChatBubbleAttachments } from './NativeChatBubbleAttachments'
import { NativeSkillCiteChip } from './NativeSkillCiteChip'
import { SkillCitePreviewDialog } from './SkillCitePreviewDialog'
import { useNativeChatBubbleEdit } from './useNativeChatBubbleEdit'
import {
  NativeChatBubbleActionsRow,
  NativeChatBubbleEditActions
} from './NativeChatBubbleActionsRow'
import { ChatBubbleAvatar } from './ChatBubbleAvatar'
import { formatRelativeTime } from '../../shared/chat-bubble/format-relative-time.util'
import {
  getChatBubbleOverBackgroundStyle,
  getChatOverBackgroundMetaTextStyle
} from '../../shared/chat-over-background-meta.style'
import { sharedTokens } from '../../theme/tokens'
import { areChatBubblePropsEqual } from './chat-bubble-memo.util'

const ChatBubbleInner: React.FC<ChatBubbleProps> = ({
  message,
  userProfile,
  aiProfile,
  onRegenerate,
  onResend,
  onCopy,
  onDelete,
  onBranch,
  onSaveEdit,
  onResendEdit,
  onShowContext,
  onReadAloud,
  isTtsPlaying,
  onEditingChange,
  invertMetaOverBackground = false,
  hasChatBackground = false,
  retryDisabled = false,
  showReasoning = true,
  liveStream,
  deferAssistantChrome = false,
  error = null
}) => {
  const { t } = useTranslation()
  const { colors, tokens, isDark } = useNativeTheme()
  const hasBackground = Boolean(hasChatBackground || invertMetaOverBackground)
  const metaTone = invertMetaOverBackground || (hasBackground ? 'dark' : false)
  const metaStyle = getChatOverBackgroundMetaTextStyle(metaTone)
  const displayError = error ?? liveStream?.error ?? null
  const [previewImageUri, setPreviewImageUri] = useState<string | null>(null)
  const handleImagePress = useCallback((_src: string, resolvedUri: string) => {
    setPreviewImageUri(resolvedUri)
  }, [])
  const [previewSkill, setPreviewSkill] = useState<{ command: string; content: string } | null>(
    null
  )
  const isUser = message.role === 'user'
  const isAssistant = message.role === 'assistant'
  const sourceContent = liveStream?.content ?? message.content ?? ''
  const sourceReasoning = liveStream?.reasoning ?? message.reasoning ?? ''
  const liveTimeline = useMemo(() => liveStream?.timeline ?? [], [liveStream?.timeline])
  const liveGateParts = useMemo(() => liveStream?.gateParts ?? [], [liveStream?.gateParts])
  /** live 行流式覆盖：重生成时消息已落库，仍须走 stream 态（转圈 / 工具 / 正文） */
  const liveStreamOverlay = Boolean(
    liveStream &&
    (liveStream.isThinkLoading ||
      liveStream.isThinkStreaming ||
      liveStream.isTextStreaming ||
      liveStream.activeToolName ||
      (liveStream.completedTools?.length ?? 0) > 0 ||
      liveTimeline.length > 0)
  )
  const parseContent = liveStreamOverlay ? sourceContent : (message.content ?? '')
  const parseReasoning = liveStreamOverlay ? sourceReasoning : (message.reasoning ?? '')
  const { cleanContent, cleanReasoning } = useMemo(
    () => parseRedactedThinking(parseContent, parseReasoning),
    [parseContent, parseReasoning]
  )
  const markdownStreaming = Boolean(liveStream?.isTextStreaming)
  const thinkLoading = Boolean(liveStream?.isThinkLoading)
  const showThinkSection = isAssistant && showReasoning && (cleanReasoning || thinkLoading)
  const userCompanionText = useMemo(
    () =>
      isAssistant
        ? ''
        : composerExtraPlain(
            message.content || '',
            message.skillRefs ?? [],
            message.fileRefs ?? []
          ),
    [isAssistant, message.content, message.fileRefs, message.skillRefs]
  )
  const editableContent = isAssistant
    ? cleanContent || message.content || ''
    : message.content || ''
  const edit = useNativeChatBubbleEdit(
    editableContent,
    message.id,
    onSaveEdit,
    onResendEdit,
    onEditingChange
  )
  const displayName = isUser
    ? userProfile?.nickname?.trim() || ''
    : aiProfile?.name || t('agent.chat.ai_label', 'AI')
  const toolInvocations = useMemo(
    () =>
      (message.toolInvocations || []) as Array<{
        toolCallId: string
        toolName: string
        result: unknown
      }>,
    [message.toolInvocations]
  )
  const { items: timelineItems, useTimeline: hasTimelineItems } = useNativeAssistantTimeline({
    liveTimeline,
    gateParts: liveGateParts,
    parts: message.parts,
    preferLive: liveStreamOverlay
  })
  const useTimeline = isAssistant && hasTimelineItems && !edit.isEditing
  const attachments = useMemo(() => {
    const persisted = (message.attachments || []) as MockChatAttachment[]
    if (persisted.length > 0) return persisted
    return (liveStream?.attachments || []) as MockChatAttachment[]
  }, [message.attachments, liveStream?.attachments])

  const streamingCompletedTools = useMemo(
    () => (liveStream?.completedTools ?? []).filter((tool) => tool.name !== 'emoji_send'),
    [liveStream?.completedTools]
  )
  const streamingActiveToolName =
    liveStream?.activeToolName === 'emoji_send' ? null : (liveStream?.activeToolName ?? null)
  const visibleToolInvocations = useMemo(
    () => toolInvocations.filter((inv) => inv.toolName !== 'emoji_send'),
    [toolInvocations]
  )
  const showStreamingTools = Boolean(
    isAssistant &&
    liveStream &&
    (streamingCompletedTools.length > 0 || Boolean(streamingActiveToolName))
  )
  const showPersistedTools = isAssistant && !showStreamingTools && visibleToolInvocations.length > 0
  const hasVisibleAssistantText = cleanContent.trim().length > 0
  const hasAssistantCardContent =
    useTimeline ||
    Boolean(showThinkSection || showStreamingTools || showPersistedTools) ||
    hasVisibleAssistantText
  const userImageAttachments = useMemo(
    () => (!isAssistant ? attachments.filter((att) => att.isImage) : []),
    [attachments, isAssistant]
  )
  const userDocAttachments = useMemo(
    () => (!isAssistant ? attachments.filter((att) => !att.isImage) : []),
    [attachments, isAssistant]
  )
  const hasUserCardContent =
    !isAssistant &&
    Boolean(
      userCompanionText.trim() ||
      message.skillRefs?.length ||
      message.fileRefs?.length ||
      userDocAttachments.length > 0
    )
  const shouldRenderBubbleCard =
    edit.isEditing || (isAssistant ? hasAssistantCardContent : hasUserCardContent)
  // 与 StreamingBubble 一致：助手气泡始终占满 maxWidth，避免流式→落盘时宽度跳变
  const useFullWidthAssistantBubble = isAssistant

  const nameLabelStyle = [
    styles.nameLabel,
    { color: colors.textSecondary },
    isUser ? styles.nameLabelUser : styles.nameLabelAssistant,
    metaStyle
  ]

  const timeLabelStyle = [styles.timeLabel, { color: colors.textTertiary }, metaStyle]

  const assistantHeaderNode = useTimeline ? (
    <AssistantDisplayTimeline
      items={timelineItems}
      isStreaming={liveStreamOverlay && !displayError}
      isThinkLoading={thinkLoading && !displayError}
      isThinkStreaming={Boolean(liveStream?.isThinkStreaming) && !displayError}
      isTextStreaming={markdownStreaming && !displayError}
      error={displayError}
      onImagePress={handleImagePress}
    />
  ) : showThinkSection || showStreamingTools || showPersistedTools ? (
    <NativeAssistantProcessBlock
      showThinkSection={Boolean(showThinkSection)}
      cleanReasoning={cleanReasoning}
      thinkLoading={thinkLoading}
      isThinkStreaming={Boolean(liveStream?.isThinkStreaming)}
      showStreamingTools={showStreamingTools}
      streamingCompletedTools={streamingCompletedTools}
      streamingActiveToolName={streamingActiveToolName}
      showPersistedTools={showPersistedTools}
      visibleToolInvocations={visibleToolInvocations}
      isStreaming={Boolean(liveStreamOverlay && !displayError)}
      hasVisibleAssistantText={hasVisibleAssistantText}
      spacingSm={tokens.spacing.sm}
    />
  ) : null

  return (
    <View style={[styles.container, isUser ? styles.containerUser : styles.containerAssistant]}>
      {isAssistant && aiProfile ? (
        <ChatBubbleAvatar
          variant="assistant"
          emoji={aiProfile.emoji}
          avatarPath={aiProfile.avatarPath}
          resolvedAvatarUri={aiProfile.resolvedAvatarUri}
          style={{ marginRight: sharedTokens.spacing.sm }}
        />
      ) : null}

      <View
        style={[
          styles.bubbleWrapper,
          isUser ? styles.bubbleWrapperUser : styles.bubbleWrapperAssistant,
          useFullWidthAssistantBubble ? styles.bubbleWrapperEditing : null
        ]}
      >
        {message.timestamp || displayName ? (
          <View
            collapsable={false}
            style={[
              styles.nameTimeRow,
              isUser ? styles.nameTimeRowUser : styles.nameTimeRowAssistant
            ]}
          >
            {isUser ? (
              <>
                {message.timestamp ? (
                  <Text style={timeLabelStyle}>{formatRelativeTime(message.timestamp, t)}</Text>
                ) : null}
                {displayName ? <Text style={nameLabelStyle}>{displayName}</Text> : null}
              </>
            ) : (
              <>
                {displayName ? <Text style={nameLabelStyle}>{displayName}</Text> : null}
                {message.timestamp ? (
                  <Text style={timeLabelStyle}>{formatRelativeTime(message.timestamp, t)}</Text>
                ) : null}
              </>
            )}
          </View>
        ) : null}

        {userImageAttachments.length > 0 ? (
          <View
            style={[
              styles.userImagesOutside,
              edit.isEditing || shouldRenderBubbleCard ? styles.userImagesAboveBubble : null
            ]}
          >
            <NativeChatBubbleAttachments
              attachments={userImageAttachments}
              isUserBubble
              display={userImageAttachments.length === 1 ? 'userCardSingle' : 'userCardGrid'}
              standalone
              onImagePress={(uri) => setPreviewImageUri(uri)}
            />
          </View>
        ) : null}

        {edit.isEditing ? (
          <View
            collapsable={false}
            style={[
              styles.bubble,
              styles.bubbleEditing,
              getChatBubbleOverBackgroundStyle(hasBackground, isDark, colors),
              isUser
                ? { borderBottomRightRadius: sharedTokens.radius.xs }
                : { borderBottomLeftRadius: sharedTokens.radius.xs }
            ]}
          >
            {assistantHeaderNode}
            <View style={styles.editInputWrap}>
              <NativeChatBubbleInlineEditor
                inputRef={edit.editInputRef}
                value={edit.editContent}
                onChangeText={edit.setEditContent}
              />
            </View>
          </View>
        ) : shouldRenderBubbleCard ? (
          <View
            collapsable={false}
            style={[
              styles.bubble,
              isAssistant ? styles.bubbleEditing : null,
              isUser ? styles.bubbleUser : null,
              getChatBubbleOverBackgroundStyle(hasBackground, isDark, colors),
              isUser
                ? { borderBottomRightRadius: sharedTokens.radius.xs }
                : { borderBottomLeftRadius: sharedTokens.radius.xs }
            ]}
          >
            {assistantHeaderNode}
            <View style={styles.bubblePressable}>
              {!isAssistant && userDocAttachments.length > 0 ? (
                <NativeChatBubbleAttachments
                  attachments={userDocAttachments}
                  isUserBubble
                  standalone={
                    !userCompanionText.trim() &&
                    !message.skillRefs?.length &&
                    !message.fileRefs?.length
                  }
                />
              ) : null}
              {isAssistant && hasVisibleAssistantText && !useTimeline ? (
                <View style={styles.markdownSlot}>
                  <AgentMarkdownRenderer
                    content={cleanContent}
                    variant="chat"
                    isStreaming={markdownStreaming}
                    onImagePress={handleImagePress}
                  />
                </View>
              ) : !isAssistant &&
                (message.content || message.skillRefs?.length || message.fileRefs?.length) ? (
                <View>
                  {message.skillRefs?.length ? (
                    <View style={nativeSkillCiteStyles.row}>
                      {message.skillRefs.map((ref) => (
                        <NativeSkillCiteChip
                          key={ref.command}
                          command={ref.command}
                          onPress={() => setPreviewSkill(ref)}
                        />
                      ))}
                    </View>
                  ) : null}
                  {message.fileRefs?.length ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        gap: sharedTokens.spacing.xsPlus,
                        marginBottom: sharedTokens.spacing.xsPlus
                      }}
                    >
                      {message.fileRefs.map((ref) => (
                        <Text key={ref.relativePath} style={{ color: colors.textSecondary }}>
                          @{ref.relativePath}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                  {userCompanionText ? (
                    <NativeCollapsibleUserText
                      messageKey={message.id ?? '__user_msg__'}
                      text={userCompanionText}
                      textColor={colors.textPrimary}
                      toggleIconColor={colors.textSecondary}
                    />
                  ) : null}
                </View>
              ) : null}
            </View>
          </View>
        ) : null}
        {!edit.isEditing && isAssistant && attachments.length > 0 && !markdownStreaming ? (
          <View style={styles.stickerRowOutside}>
            <NativeChatBubbleAttachments
              attachments={attachments}
              display="sticker"
              placement="after"
              standalone={!hasAssistantCardContent}
              onImagePress={(uri) => setPreviewImageUri(uri)}
            />
          </View>
        ) : null}
        {isAssistant && displayError ? (
          <View
            style={[
              styles.assistantErrorBox,
              { backgroundColor: colors.errorContainer, borderColor: colors.error }
            ]}
          >
            <Text style={{ color: colors.error }}>
              ⚠ {localizeStreamDisplayError(displayError, t)}
            </Text>
          </View>
        ) : null}

        {edit.isEditing ? (
          <NativeChatBubbleEditActions
            colors={colors}
            isUser={isUser}
            isAssistant={isAssistant}
            onCancel={edit.handleCancelEdit}
            onResendEdit={onResendEdit ? edit.handleResendEdit : undefined}
            onSaveEdit={onSaveEdit ? edit.handleSaveEdit : undefined}
          />
        ) : (
          <View
            collapsable={false}
            pointerEvents={isAssistant && deferAssistantChrome ? 'none' : 'auto'}
            style={isAssistant && deferAssistantChrome ? styles.deferredChromeHidden : null}
          >
            <NativeChatBubbleActionsRow
              colors={colors}
              isUser={isUser}
              isAssistant={isAssistant}
              message={message}
              isTtsPlaying={Boolean(isTtsPlaying)}
              onCopy={onCopy ?? (() => {})}
              onStartEdit={edit.handleStartEdit}
              onResend={onResend}
              onReadAloud={onReadAloud}
              onShowContext={onShowContext}
              onRegenerate={onRegenerate}
              onBranch={onBranch}
              onSaveEdit={onSaveEdit}
              onDelete={onDelete}
              invertMetaOverBackground={metaTone}
              retryDisabled={retryDisabled}
            />
          </View>
        )}
      </View>

      {isUser ? (
        <ChatBubbleAvatar
          variant="user"
          nickname={userProfile?.nickname}
          avatarPath={userProfile?.avatarPath}
          resolvedAvatarUri={userProfile?.resolvedAvatarUri}
          style={{ marginLeft: sharedTokens.spacing.sm }}
        />
      ) : null}

      {previewImageUri ? (
        <NativeImagePreviewModal uri={previewImageUri} onClose={() => setPreviewImageUri(null)} />
      ) : null}
      {previewSkill ? (
        <SkillCitePreviewDialog
          visible
          command={previewSkill.command}
          content={previewSkill.content}
          onClose={() => setPreviewSkill(null)}
        />
      ) : null}
    </View>
  )
}

export const ChatBubble = React.memo(ChatBubbleInner, areChatBubblePropsEqual)
