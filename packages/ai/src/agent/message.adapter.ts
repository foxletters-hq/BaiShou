import {
  AgentMessage,
  AgentPart,
  injectModelMetadata,
  injectModelMetadataIntoAssistantParts,
  injectModelMetadataIntoToolResults,
  readAssistantStreamStatus,
  type ToolResultTextOutput
} from '@baishou/shared'
import { type AssistantContent, ModelMessage, type ToolContent, ToolResultPart } from 'ai'
import {
  appendFileAttachmentToContentParts,
  appendImagePartToContentParts,
  finalizeUserContentParts
} from './attachment-content.builder'
import {
  COMPANION_STICKER_TOOL_NAME,
  buildCompanionStickerToolCallId,
  extractCompanionStickerReplayMeta
} from './companion-sticker-replay.util'
import { sanitizeModelMessages } from './message-sequence-sanitizer'

export interface MessageWithParts extends AgentMessage {
  parts: AgentPart[]
}

/**
 * AI SDK 的 tool-result（output.type === 'text'）严格要求 value 为 string；
 * 历史/外部导入工具记录若存储了对象或非字符串结果，统一序列化为字符串避免触发 InvalidPromptError。
 */
function normalizeToolResultText(result: unknown, toolName: string): string {
  if (typeof result === 'string') return result
  if (result == null) return `[工具执行失败: ${toolName}]`
  try {
    return JSON.stringify(result)
  } catch {
    return String(result)
  }
}

export class MessageAdapter {
  /**
   * 将白守数据库结构的 Message 列表转换为 Vercel AI SDK (ModelMessage[]) 所能理解的格式。
   * 它将正确还原 Assistant 发出的工具调用（ToolCall）以及对应的结果回填（ToolResult）。
   */
  static async toVercelMessages(
    dbMessages: MessageWithParts[],
    activeModelId?: string,
    activeProviderType?: string,
    options?: { wrapMessageTime?: boolean }
  ): Promise<ModelMessage[]> {
    const metadataOptions = { wrapMessageTime: options?.wrapMessageTime === true }
    const vercelMessages: ModelMessage[] = []
    const emittedToolResultIds = new Set<string>()
    let processedImageParts = 0
    const yieldBetweenImages = (): Promise<void> =>
      new Promise((resolve) => {
        if (typeof setImmediate === 'function') setImmediate(resolve)
        else setTimeout(resolve, 0)
      })

    for (const msg of dbMessages) {
      if (!msg.parts || msg.parts.length === 0) continue

      if (msg.role === 'system' || msg.role === 'user') {
        const contentParts: any[] = []

        for (const p of msg.parts) {
          if (p.type === 'text') {
            const data = p.data as any
            if (data?.text) {
              contentParts.push({ type: 'text', text: data.text })
            }
          } else if (p.type === 'context_snapshot') {
            const snaps = (p.data as any).snapshots
            if (Array.isArray(snaps) && snaps.length > 0) {
              let refBlock = '\n\n[Reference Contexts]\n'
              for (const s of snaps) {
                refBlock += `--- ${s.title || 'Context'} ---\n${s.content}\n\n`
              }
              contentParts.push({ type: 'text', text: refBlock })
            }
          } else if (p.type === 'image') {
            if (processedImageParts > 0) {
              await yieldBetweenImages()
            }
            processedImageParts += 1
            await appendImagePartToContentParts(contentParts, p.data as any, {
              modelId: activeModelId,
              providerKey: activeProviderType
            })
          } else if (p.type === 'attachment') {
            await appendFileAttachmentToContentParts(contentParts, p.data as any, {
              modelId: activeModelId,
              providerType: activeProviderType,
              providerKey: activeProviderType
            })
          }
        }

        const finalContent = injectModelMetadata(
          finalizeUserContentParts(contentParts),
          msg.role,
          msg.createdAt,
          metadataOptions
        )

        vercelMessages.push({
          role: msg.role as 'system' | 'user',
          content: finalContent
        } as ModelMessage)
      } else if (msg.role === 'assistant') {
        const isInterruptedInProgress = readAssistantStreamStatus(msg.parts) === 'in_progress'
        const contentParts: any[] = []
        const toolResultParts: ToolResultPart[] = []
        let hasVisibleText = false
        let emittedEmojiToolCalls = 0

        for (let partIndex = 0; partIndex < msg.parts.length; partIndex++) {
          const p = msg.parts[partIndex]!
          if (p.type === 'text') {
            const data = p.data as any
            if (data.text) {
              if (data.isReasoning) {
                contentParts.push({ type: 'reasoning', text: data.text })
              } else {
                hasVisibleText = true
                contentParts.push({ type: 'text', text: data.text })
              }
            }
          } else if (p.type === 'tool') {
            const data = p.data as any
            if (data.callId && data.name && !emittedToolResultIds.has(data.callId)) {
              emittedToolResultIds.add(data.callId)
              if (data.name === COMPANION_STICKER_TOOL_NAME) {
                emittedEmojiToolCalls += 1
              }
              let parsedArgs: Record<string, unknown> = {}
              if (data.arguments) {
                try {
                  parsedArgs =
                    typeof data.arguments === 'string'
                      ? JSON.parse(data.arguments)
                      : data.arguments || {}
                } catch {
                  parsedArgs = {}
                }
              }

              contentParts.push({
                type: 'tool-call',
                toolCallId: data.callId,
                toolName: data.name,
                args: parsedArgs,
                input: parsedArgs
              })

              toolResultParts.push({
                type: 'tool-result',
                toolCallId: data.callId,
                toolName: data.name,
                output: {
                  type: 'text',
                  value: normalizeToolResultText(data.result, data.name)
                }
              })
            }
          } else if (p.type === 'image') {
            const stickerMeta = extractCompanionStickerReplayMeta(p.data)
            if (stickerMeta) {
              if (emittedEmojiToolCalls > 0) {
                emittedEmojiToolCalls -= 1
                continue
              }
              const syntheticCallId = buildCompanionStickerToolCallId(
                p.id,
                msg.id,
                partIndex,
                emittedToolResultIds
              )
              emittedToolResultIds.add(syntheticCallId)
              const stickerArgs = { emoji_id: stickerMeta.emojiId }

              contentParts.push({
                type: 'tool-call',
                toolCallId: syntheticCallId,
                toolName: COMPANION_STICKER_TOOL_NAME,
                args: stickerArgs,
                input: stickerArgs
              })

              toolResultParts.push({
                type: 'tool-result',
                toolCallId: syntheticCallId,
                toolName: COMPANION_STICKER_TOOL_NAME,
                output: {
                  type: 'text',
                  value: `Sticker attached: ${stickerMeta.label}`
                }
              })
            }
          }
        }

        // 异常中断遗留的半截 in_progress 检查点：若既无可见正文也无工具调用（仅残留空白或半截未签名思考），跳过避免污染后续轮次
        if (isInterruptedInProgress && !hasVisibleText && toolResultParts.length === 0) {
          continue
        }

        if (contentParts.length > 0) {
          vercelMessages.push({
            role: 'assistant',
            content: injectModelMetadataIntoAssistantParts(
              contentParts,
              msg.createdAt,
              metadataOptions
            ) as AssistantContent
          })

          if (toolResultParts.length > 0) {
            vercelMessages.push({
              role: 'tool',
              content: injectModelMetadataIntoToolResults(
                toolResultParts as ToolResultTextOutput[],
                msg.createdAt,
                metadataOptions
              ) as ToolContent
            })
          }
        }
      } else if (msg.role === 'tool') {
        const resultParts: ToolResultPart[] = []

        for (const p of msg.parts) {
          if (p.type === 'tool') {
            const data = p.data as any
            if (
              data.callId &&
              data.name &&
              typeof data.result !== 'undefined' &&
              !emittedToolResultIds.has(data.callId)
            ) {
              emittedToolResultIds.add(data.callId)
              resultParts.push({
                type: 'tool-result',
                toolCallId: data.callId,
                toolName: data.name,
                output: { type: 'text', value: normalizeToolResultText(data.result, data.name) }
              })
            }
          } else if (p.type === 'text') {
            const data = p.data as any
            if (data.toolCallId && data.toolName && !emittedToolResultIds.has(data.toolCallId)) {
              emittedToolResultIds.add(data.toolCallId)
              resultParts.push({
                type: 'tool-result',
                toolCallId: data.toolCallId,
                toolName: data.toolName,
                output: { type: 'text', value: data.text }
              })
            }
          }
        }

        if (resultParts.length > 0) {
          vercelMessages.push({
            role: 'tool',
            content: injectModelMetadataIntoToolResults(
              resultParts as ToolResultTextOutput[],
              msg.createdAt,
              metadataOptions
            ) as ToolContent
          })
        }
      }
    }

    return sanitizeModelMessages(vercelMessages)
  }
}
