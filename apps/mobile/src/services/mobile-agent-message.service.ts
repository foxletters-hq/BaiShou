import i18n from 'i18next'
import type { SessionManagerService } from '@baishou/core-mobile'
import type { SessionRepository, InsertPartInput } from '@baishou/database'
import type { IFileSystem, IStoragePathService } from '@baishou/core-mobile'
import type { MobileSettingsManagerLike } from '../stores'
import {
  processAgentAttachments,
  stripAttachmentBinaryForStorage,
  type AttachmentInput
} from './mobile-agent-attachment.util'
import { mobileAgentDbRecovery } from './mobile-agent-db-recovery.coordinator'
import { getAgentDbRuntime } from './mobile-agent-db-runtime-ref'

export function generateMobileUserMessageId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

function generateUUID(): string {
  return generateMobileUserMessageId()
}

export type SaveUserMessageResult =
  | { userMessageId: string; attachments?: unknown[] }
  | { error: string }

async function executeSaveUserMessage(
  sessionRepo: SessionRepository,
  sessionManager: SessionManagerService,
  pathService: IStoragePathService | null,
  fileSystem: IFileSystem | null,
  args: {
    sessionId: string
    userMessageId?: string
    text: string
    attachments?: unknown[]
    modelId?: string
    providerType?: string
    displayText?: string
    skillRefs?: Array<{ command: string; content: string }>
    fileRefs?: unknown[]
    settingsManager?: MobileSettingsManagerLike | null
  }
): Promise<SaveUserMessageResult> {
  const existing = await sessionRepo.getSessionById(args.sessionId)
  if (!existing) {
    return { error: `Session ${args.sessionId} not found` }
  }

  let attachments = args.attachments as AttachmentInput[] | undefined
  if (pathService && fileSystem && attachments?.length) {
    let resolvedProviderType = args.providerType || existing.providerId || ''
    const runtime = getAgentDbRuntime()
    const effectiveSettingsManager = args.settingsManager ?? runtime?.settingsManager
    if (effectiveSettingsManager && resolvedProviderType) {
      try {
        const providers =
          (await effectiveSettingsManager.get<Array<{ id: string; type?: string }>>(
            'ai_providers'
          )) || []
        const matched = providers.find((p) => p.id === resolvedProviderType)
        if (matched?.type) {
          resolvedProviderType = matched.type
        }
      } catch {
        // ignore settings lookup failure
      }
    }
    attachments = await processAgentAttachments(
      pathService,
      fileSystem,
      args.sessionId,
      attachments,
      args.modelId || existing.modelId || '',
      resolvedProviderType,
      { settingsManager: effectiveSettingsManager }
    )
  }

  const history = await sessionRepo.getMessagesBySession(args.sessionId, 1)
  const lastMsg = history.length > 0 ? history[0] : undefined
  const lastOrder = lastMsg ? lastMsg.orderIndex : 0
  // 若上一条消息仍是 user（例如上一轮 AI 仍在流式生成尚未落盘），预留 lastOrder + 1 给上一轮 assistant，避免排队消息抢占同一 orderIndex
  const userOrderIndex = lastMsg?.role === 'user' ? lastOrder + 2 : lastOrder + 1
  const userMsgId = args.userMessageId?.trim() || generateUUID()

  const initialParts: Array<{
    id: string
    messageId: string
    sessionId: string
    type: 'text' | 'image' | 'attachment'
    data: unknown
  }> = [
    {
      id: generateUUID(),
      messageId: userMsgId,
      sessionId: args.sessionId,
      type: 'text',
      data: {
        text: args.text,
        ...(args.displayText ? { displayText: args.displayText } : {}),
        ...(args.skillRefs?.length ? { skillRefs: args.skillRefs } : {}),
        ...(args.fileRefs && Array.isArray(args.fileRefs) && args.fileRefs.length
          ? { fileRefs: args.fileRefs }
          : {})
      }
    }
  ]

  if (attachments && attachments.length > 0) {
    for (const att of attachments) {
      initialParts.push({
        id: generateUUID(),
        messageId: userMsgId,
        sessionId: args.sessionId,
        type: att.isImage ? 'image' : 'attachment',
        data: stripAttachmentBinaryForStorage(att)
      })
    }
  }

  await sessionManager.insertMessageWithParts(
    { id: userMsgId, sessionId: args.sessionId, role: 'user', orderIndex: userOrderIndex },
    initialParts as InsertPartInput[]
  )

  return { userMessageId: userMsgId, attachments }
}

/**
 * 将用户消息写入 SQLite（对齐桌面 agent:save-user-message）。
 */
export async function saveUserMessage(
  sessionRepo: SessionRepository,
  sessionManager: SessionManagerService,
  pathService: IStoragePathService | null,
  fileSystem: IFileSystem | null,
  args: {
    sessionId: string
    userMessageId?: string
    text: string
    attachments?: unknown[]
    modelId?: string
    providerType?: string
    displayText?: string
    skillRefs?: Array<{ command: string; content: string }>
    fileRefs?: unknown[]
    settingsManager?: MobileSettingsManagerLike | null
  }
): Promise<SaveUserMessageResult> {
  try {
    return await mobileAgentDbRecovery.runWithRecovery(
      () => executeSaveUserMessage(sessionRepo, sessionManager, pathService, fileSystem, args),
      `saveUserMessage(${args.sessionId})`,
      () => {
        const runtime = getAgentDbRuntime()
        if (!runtime) {
          return Promise.resolve({
            error: i18n.t(
              'auto.apps.mobile.src.services.mobile.agent.message.service.L118',
              'Agent DB 未就绪'
            )
          })
        }
        return executeSaveUserMessage(
          runtime.sessionRepo,
          runtime.sessionManager,
          pathService,
          fileSystem,
          args
        )
      }
    )
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    return { error: msg || 'Save failed' }
  }
}
