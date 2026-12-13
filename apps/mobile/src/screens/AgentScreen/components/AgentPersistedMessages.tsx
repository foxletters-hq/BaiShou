import React from 'react'
import { View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { AgentMessageRow, type AgentMessageRowProps } from '../../../components/AgentMessageRow'
import { agentScreenStyles as styles } from '../agent-screen.styles'

export interface SplitAgentChatRowsResult {
  staticMessageItems: AgentMessageRowProps['item'][]
  trailingAssistantMessage: AgentMessageRowProps['item'] | null
  hasStreamTailRow: boolean
}

/**
 * 将聊天气泡行拆分为静态历史消息前缀与尾部实时助手槽位：
 * - 普通新回复流式期间：所有历史消息（含刚发送的用户消息）留在 staticMessageItems，
 *   配合 React.memo 跳过每帧重排与闭包重建；
 * - 助手消息落库/重生成期间：仅最后一条助手消息脱离静态前缀，与 stream-tail 复用同一 key 无缝交接。
 */
export function splitAgentChatRows(
  chatRows: Array<
    { kind: 'message'; item: AgentMessageRowProps['item'] } | { kind: 'stream-tail' }
  >,
  lastMessageId?: string | null
): SplitAgentChatRowsResult {
  const hasStreamTailRow = chatRows[chatRows.length - 1]?.kind === 'stream-tail'
  const messageItems: AgentMessageRowProps['item'][] = []
  for (const row of chatRows) {
    if (row.kind === 'message') {
      messageItems.push(row.item)
    }
  }
  const last = messageItems[messageItems.length - 1]
  if (last && last.role === 'assistant' && last.id === lastMessageId) {
    return {
      staticMessageItems: messageItems.slice(0, -1),
      trailingAssistantMessage: last,
      hasStreamTailRow
    }
  }
  return {
    staticMessageItems: messageItems,
    trailingAssistantMessage: null,
    hasStreamTailRow
  }
}

export interface AgentPersistedMessagesProps {
  messages: AgentMessageRowProps['item'][]
  chatUserProfile: AgentMessageRowProps['chatUserProfile']
  chatAiProfile: AgentMessageRowProps['chatAiProfile']
  isCompressing: boolean
  compressionPhase: string
  compressionTriggerMessageId: string | null | undefined
  compressionText: string
  compressionReasoning: string
  IDLE_LIVE_COMPRESSION: AgentMessageRowProps['liveCompression']
  editingMessageId: string | null
  editingRowRef: React.RefObject<View | null>
  ttsPlayingMsgId: string | null
  chatBackgroundMetaTone: 'light' | 'dark' | boolean
  hasChatBackground: boolean
  handleRegenerate: (id: string) => void
  handleResend: (id: string) => Promise<void> | void
  handleEditMessage: (id: string, content: string) => void
  handleSaveAssistantEdit: (id: string, content: string) => void
  handleDeleteMessage: (id: string) => void
  handleTtsReadAloud: (content: string, id: string) => void
  handleShowContext: (message: AgentMessageRowProps['item']) => void
  handleBranch: (id: string) => void
  handleBubbleEditingChange: (editing: boolean, messageId?: string) => void
}

/**
 * 独立记忆化的历史消息列表：不接收任何实时流式正文/思考/时间线 props，
 * 避免高速流式输出（200+ tok/s）在每帧重渲染整个长会话的历史消息数组与回调闭包。
 */
export const AgentPersistedMessages = React.memo(function AgentPersistedMessages(
  p: AgentPersistedMessagesProps
) {
  return (
    <>
      {p.messages.map((item) => {
        const isLiveCompressionAnchor =
          (p.compressionPhase === 'auto' || p.compressionPhase === 'manual') &&
          p.compressionTriggerMessageId === item.id &&
          p.isCompressing
        const liveCompression: AgentMessageRowProps['liveCompression'] = isLiveCompressionAnchor
          ? {
              phase: p.compressionPhase === 'manual' ? 'manual' : 'auto',
              summary: p.compressionText,
              reasoning: p.compressionReasoning,
              isActive: p.isCompressing
            }
          : p.IDLE_LIVE_COMPRESSION

        return (
          <View
            key={item.id}
            ref={item.id === p.editingMessageId ? p.editingRowRef : undefined}
            collapsable={item.id === p.editingMessageId ? false : undefined}
            style={styles.bubble}
          >
            <AgentMessageRow
              item={item}
              chatUserProfile={p.chatUserProfile}
              chatAiProfile={p.chatAiProfile}
              isLiveCompressionAnchor={isLiveCompressionAnchor}
              liveCompression={liveCompression}
              onRegenerate={() => p.handleRegenerate(item.id)}
              onResend={item.role === 'user' ? () => void p.handleResend(item.id) : undefined}
              onResendEdit={
                item.role === 'user'
                  ? (content) => p.handleEditMessage(item.id, content)
                  : undefined
              }
              onSaveEdit={
                item.role === 'assistant'
                  ? (content) => p.handleSaveAssistantEdit(item.id, content)
                  : undefined
              }
              onCopy={() => Clipboard.setStringAsync(item.content)}
              onDelete={() => p.handleDeleteMessage(item.id)}
              onReadAloud={
                item.role === 'assistant'
                  ? () => p.handleTtsReadAloud(item.content, item.id)
                  : undefined
              }
              isTtsPlaying={p.ttsPlayingMsgId === item.id}
              onShowContext={() => p.handleShowContext(item)}
              onBranch={item.role === 'assistant' ? () => p.handleBranch(item.id) : undefined}
              onBubbleEditingChange={p.handleBubbleEditingChange}
              invertMetaOverBackground={p.chatBackgroundMetaTone}
              hasChatBackground={p.hasChatBackground}
              retryDisabled={false}
              error={null}
            />
          </View>
        )
      })}
    </>
  )
})
