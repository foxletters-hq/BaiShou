import i18n from 'i18next'
import { useCallback, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { buildBranchSessionTitle, extractMessagePlainTextSnippet } from '@baishou/shared'
import { useAgentGateInboxStore } from '@baishou/store'
import { useDialog, toast } from '@baishou/ui'
import { getSessionReasoningEffortOverride } from '../reasoning-effort-session'

interface UseMessageActionsOptions {
  t: any
  sessionId: string | undefined
  chat: any
  stream: any
  model: any
  tts: any
  searchMode: boolean
  currentAssistant: any
  sessions: any[]
  loadSessions?: (reset: boolean, assistantId?: string) => void
}

/**
 * 封装 Agent 聊天界面中所有气泡操作的事件回调。
 * 通过 ref 读取最新上下文，保持回调引用在流式 chunk 高频刷新期间完全稳定。
 */
export function useMessageActions(options: UseMessageActionsOptions) {
  const navigate = useNavigate()
  const dialog = useDialog()
  const retryEpochRef = useRef(0)
  const latestRef = useRef({ ...options, navigate, dialog })
  latestRef.current = { ...options, navigate, dialog }

  const bumpRetryEpoch = () => ++retryEpochRef.current

  const confirmMessageRetry = useCallback(async () => {
    const { dialog: dlg, t } = latestRef.current
    return dlg.confirm(
      t(
        'agent.chat.retry_confirm',
        '重新发送将删除此消息之后的对话记录，此操作不可撤销。确定继续吗？'
      ),
      t('agent.chat.retry', '重新发送/生成')
    )
  }, [])

  /** 重新生成：找到 AI 消息对应的上一条用户消息并重发 */
  const handleRegenerate = useCallback(
    async (msg: any) => {
      if (msg.role !== 'assistant' || !latestRef.current.sessionId) return
      const confirmed = await confirmMessageRetry()
      if (!confirmed) return
      const { sessionId, chat, stream, searchMode, model } = latestRef.current
      if (!sessionId) return
      const msgIndex = chat.messages.findIndex((m: any) => m.id === msg.id)
      let userMsgId: string | null = null
      for (let i = msgIndex - 1; i >= 0; i--) {
        if (chat.messages[i].role === 'user') {
          userMsgId = chat.messages[i].id
          break
        }
      }
      if (!userMsgId) return

      const epoch = bumpRetryEpoch()
      chat.truncateMessages(userMsgId)
      chat.setStreamSessionId(sessionId)
      void stream
        .resendChat(sessionId, userMsgId, searchMode, model.currentProviderId, model.currentModelId)
        .catch((e: unknown) => {
          if (epoch !== retryEpochRef.current) return
          console.error('[useMessageActions] regenerate failed:', e)
        })
    },
    [confirmMessageRetry]
  )

  /** 保存编辑（不重发）：调用 IPC 更新消息内容后刷新 */
  const handleSaveEdit = useCallback(async (msg: any, newContent: string) => {
    const { sessionId, model, searchMode, chat } = latestRef.current
    if (!sessionId || !newContent.trim()) return
    if (typeof window !== 'undefined' && window.electron) {
      await window.electron.ipcRenderer.invoke(
        'agent:edit-message',
        sessionId,
        msg.id,
        newContent,
        model.currentProviderId,
        model.currentModelId,
        undefined,
        searchMode,
        getSessionReasoningEffortOverride()
      )
      await chat.refreshMessages()
    }
  }, [])

  /** 编辑后重发：截断消息列表并重新流式生成 */
  const handleResendEdit = useCallback(async (msg: any, newContent: string) => {
    const { sessionId, chat, stream, model, searchMode } = latestRef.current
    if (!sessionId || !newContent.trim()) return
    const epoch = bumpRetryEpoch()
    chat.truncateMessages(msg.id, { content: newContent })
    chat.setStreamSessionId(sessionId)
    try {
      await stream.editChat(
        sessionId,
        msg.id,
        newContent,
        model.currentProviderId,
        model.currentModelId,
        undefined,
        searchMode
      )
    } catch (e) {
      if (epoch !== retryEpochRef.current) return
      console.error('[useMessageActions] resend edit failed:', e)
    }
  }, [])

  /** 重发用户消息（不修改内容） */
  const handleResend = useCallback(
    async (msg: any) => {
      if (msg.role !== 'user' || !latestRef.current.sessionId) return
      const confirmed = await confirmMessageRetry()
      if (!confirmed) return
      const { sessionId, chat, stream, searchMode, model } = latestRef.current
      if (!sessionId) return
      const epoch = bumpRetryEpoch()
      chat.truncateMessages(msg.id)
      chat.setStreamSessionId(sessionId)
      void stream
        .resendChat(sessionId, msg.id, searchMode, model.currentProviderId, model.currentModelId)
        .catch((e: unknown) => {
          if (epoch !== retryEpochRef.current) return
          console.error('[useMessageActions] resend failed:', e)
        })
    },
    [confirmMessageRetry]
  )

  /** 删除消息：二次确认后调用 IPC */
  const handleDelete = useCallback(async (msg: any) => {
    const { dialog: dlg, t } = latestRef.current
    const ok = await dlg.confirm(
      t('agent.chat.delete_msg_confirm', '您确定要删除这条消息历史吗？此操作不可逆。'),
      t('common.confirm_delete', '确认删除')
    )
    if (!ok) return
    const { sessionId, chat } = latestRef.current
    if (sessionId) {
      useAgentGateInboxStore.getState().clearResolvedLiveForSession(sessionId)
    }
    if (typeof window !== 'undefined' && window.electron) {
      window.electron.ipcRenderer
        .invoke('agent:delete-message', sessionId, msg.id)
        .then(() => chat.refreshMessages())
    }
  }, [])

  /** 创建分支会话：复制到当前消息为止的历史，导航到新会话 */
  const handleBranch = useCallback(async (msg: any) => {
    if (typeof window === 'undefined' || !window.electron) return
    const {
      sessions,
      sessionId,
      currentAssistant,
      t,
      loadSessions,
      navigate: nav
    } = latestRef.current
    try {
      const currentSession = sessions.find((s) => s.id === sessionId)
      const branchPointSnippet =
        extractMessagePlainTextSnippet(msg?.parts) ||
        (typeof msg?.content === 'string' ? msg.content : '')
      const title = buildBranchSessionTitle({
        originalTitle: currentSession?.title,
        assistantName: currentAssistant?.name,
        defaultTitle: i18n.t(
          'auto.apps.desktop.src.renderer.src.features.agent.hooks.useMessageActions.L151',
          '对话'
        ),
        branchLabel: t('agent.chat.branch', '分支'),
        branchPointSnippet
      })
      const newSessionId = await window.electron.ipcRenderer.invoke('agent:branch-session', {
        sessionId,
        messageId: msg.id,
        title
      })
      if (newSessionId) {
        toast.showSuccess(t('agent.chat.branch_success', '分支创建成功'))
        if (loadSessions) {
          await loadSessions(true, currentAssistant?.id ? String(currentAssistant.id) : undefined)
        }
        const astId = currentAssistant?.id ? String(currentAssistant.id) : ''
        nav(`/chat/${newSessionId}${astId ? `?assistantId=${astId}` : ''}`)
      }
    } catch (e: any) {
      toast.showError(e?.message || t('agent.chat.branch_failed', '分支创建失败'))
    }
  }, [])

  /** TTS 朗读 */
  const handleReadAloud = useCallback((content: string, msgId: string) => {
    latestRef.current.tts.handleTtsReadAloud(content, msgId)
  }, [])

  return useMemo(
    () => ({
      handleRegenerate,
      handleSaveEdit,
      handleResendEdit,
      handleResend,
      handleDelete,
      handleBranch,
      handleReadAloud
    }),
    [
      handleRegenerate,
      handleSaveEdit,
      handleResendEdit,
      handleResend,
      handleDelete,
      handleBranch,
      handleReadAloud
    ]
  )
}
