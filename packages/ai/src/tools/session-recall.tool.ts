import { z } from 'zod'
import {
  isRealLocalCalendarDate,
  isVisionModel,
  resolveSessionAttachmentFileName,
  sanitizeSessionAttachmentFileName,
  TOOL_EXECUTION_FAILED_PREFIX
} from '@baishou/shared'
import {
  AgentTool,
  type AgentToolModelOutput,
  type ToolContext,
  type ToolExecutionOptions,
  type ToolRecalledImageAttachment
} from './agent.tool'
import { MCP_EXTERNAL_SESSION_ID } from './mcp-tool.util'
import {
  normalizeImageForModel,
  type NormalizedImagePayload
} from '../platform/normalize-image-for-model'
import { resolveAttachmentFilePath } from '../platform/resolve-attachment-path'

const ALLOWED_RECALL_IMAGE_EXTS = new Set(
  '.png,.jpg,.jpeg,.webp,.gif,.bmp,.heic,.heif,.avif'.split(',')
)
const PENDING_IMAGE_CACHE_MAX = 16
const PENDING_IMAGE_CACHE_TTL_MS = 60_000

interface CachedRecallImagePayload {
  payload: NormalizedImagePayload
  fileName: string
  createdAtMs: number
}

interface ResolvedRecallImageOk {
  ok: true
  sessionId: string
  fileName: string
  messageId: string
  sentDate: string
  normalized: NormalizedImagePayload
  cacheKey: string
}

type ResolvedRecallImage = ResolvedRecallImageOk | { ok: false; error: string }

const pendingImagePayloads = new Map<string, CachedRecallImagePayload>()

function buildToolCallCacheKey(toolCallId: string): string {
  return `call::${toolCallId.trim()}`
}

function buildPendingCacheKey(
  vaultId: string,
  sessionId: string,
  imageFileName?: string,
  messageId?: string
): string {
  return `${vaultId}::${sessionId}::${(imageFileName ?? '').toLowerCase()}::${messageId ?? ''}`
}

function setPendingImagePayload(
  key: string,
  entry: Omit<CachedRecallImagePayload, 'createdAtMs'>
): void {
  const now = Date.now()
  for (const [k, v] of pendingImagePayloads) {
    if (now - v.createdAtMs > PENDING_IMAGE_CACHE_TTL_MS) pendingImagePayloads.delete(k)
  }
  while (pendingImagePayloads.size >= PENDING_IMAGE_CACHE_MAX) {
    const oldest = pendingImagePayloads.keys().next().value
    if (!oldest) break
    pendingImagePayloads.delete(oldest)
  }
  pendingImagePayloads.set(key, { ...entry, createdAtMs: now })
}

function consumePendingImagePayload(key: string): CachedRecallImagePayload | undefined {
  const entry = pendingImagePayloads.get(key)
  if (!entry) return undefined
  pendingImagePayloads.delete(key)
  return Date.now() - entry.createdAtMs > PENDING_IMAGE_CACHE_TTL_MS ? undefined : entry
}

const err = (error: string): { ok: false; error: string } => ({ ok: false, error })

function hasPathTraversal(raw: string): boolean {
  return /\.\.|\0|^[a-zA-Z]:|^[/\\]/.test(raw)
}

function sanitizeTargetSessionId(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..') return null
  return trimmed.includes('..') || /[/\\:\0]/.test(trimmed) ? null : trimmed
}

function sanitizeImageFileNameInput(
  rawInput: string,
  targetSessionId: string
): { ok: true; baseName: string } | { ok: false; error: string } {
  const trimmed = rawInput.trim()
  if (!trimmed) return err('Error: image_file_name 不能为空。')
  if (hasPathTraversal(trimmed)) {
    return err('Error: 非法图片文件名，已拦截路径穿越或越界路径访问。')
  }

  const parts = trimmed.replace(/\\/g, '/').split('/').filter(Boolean)
  let candidateBase = trimmed
  if (parts.length > 1) {
    const isAttScoped =
      parts.length === 3 &&
      parts[0]!.toLowerCase() === 'attachments' &&
      parts[1] === targetSessionId
    const isSessScoped = parts.length === 2 && parts[0] === targetSessionId
    if (!isAttScoped && !isSessScoped) {
      return err('Error: 非法图片路径，仅允许读取目标会话 Attachments 目录下的本地图片。')
    }
    candidateBase = parts[parts.length - 1]!
  }

  const safeBase = sanitizeSessionAttachmentFileName(candidateBase)
  if (!safeBase) return err('Error: 非法图片文件名，已拦截不安全字符或路径分隔符。')

  const dotIdx = safeBase.lastIndexOf('.')
  const ext = dotIdx > 0 ? safeBase.slice(dotIdx).toLowerCase() : ''
  if (!ext || !ALLOWED_RECALL_IMAGE_EXTS.has(ext)) {
    return err(`Error: 不支持的图片扩展名「${ext || '无'}」，仅允许读取会话图片文件。`)
  }
  return { ok: true, baseName: safeBase }
}

function validateStoredAttachmentContainment(
  targetSessionId: string,
  attachment: ToolRecalledImageAttachment
): { ok: true } | { ok: false; error: string } {
  const rawDiskRef = (attachment.filePath || attachment.url || '').trim()
  if (!rawDiskRef || rawDiskRef.startsWith('data:')) return { ok: true }

  const scopedFileName =
    resolveSessionAttachmentFileName(targetSessionId, attachment.filePath) ??
    resolveSessionAttachmentFileName(targetSessionId, attachment.url)
  if (!scopedFileName) return err('Error: 拒绝读取非当前会话附件目录之外的图片文件。')

  const resolvedPath = resolveAttachmentFilePath({
    filePath: attachment.filePath,
    url: attachment.url
  })
  if (resolvedPath) {
    if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(resolvedPath) || resolvedPath.includes('\0')) {
      return err('Error: 附件解析路径存在越界片段，已拒绝读取。')
    }
    if (!resolvedPath.replace(/\\/g, '/').endsWith(`/${targetSessionId}/${scopedFileName}`)) {
      return err('Error: 附件本地路径不在目标会话 Attachments 目录内，已拒绝读取。')
    }
  }
  return { ok: true }
}

function parseRecallTimeParam(
  raw: string | undefined,
  bound: 'start' | 'end'
): Date | 'invalid' | null {
  const trimmed = raw?.trim()
  if (!trimmed) return null
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?$/)
  if (!m || !isRealLocalCalendarDate(`${m[1]}-${m[2]}-${m[3]}`)) return 'invalid'
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (m[4] === undefined) {
    return bound === 'start'
      ? new Date(y, mo - 1, d, 0, 0, 0, 0)
      : new Date(y, mo - 1, d, 23, 59, 59, 999)
  }
  const [hh, mm] = [Number(m[4]), Number(m[5])]
  const ss = m[6] !== undefined ? Number(m[6]) : bound === 'start' ? 0 : 59
  if (hh > 23 || mm > 59 || ss > 59) return 'invalid'
  return new Date(y, mo - 1, d, hh, mm, ss, bound === 'start' ? 0 : 999)
}

export const sessionRecallParams = z.object({
  mode: z
    .enum(['messages', 'image'])
    .default('messages')
    .describe('Recall mode: "messages" for full quotes & context; "image" to re-view chat image.'),
  session_id: z
    .string()
    .optional()
    .describe('Target session id; defaults to current conversation session_id.'),
  keyword: z
    .string()
    .optional()
    .describe('Keyword filter inside target session (mode="messages").'),
  around_message_id: z
    .string()
    .optional()
    .describe('Target messageId to expand adjacent turns around (mode="messages").'),
  around_order_index: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Target #orderIndex to expand adjacent turns around (mode="messages").'),
  context_turns: z
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe('Adjacent messages before & after anchor to expand (default 3, max 10).'),
  start_time: z
    .string()
    .optional()
    .describe('Local start time filter: YYYY-MM-DD or YYYY-MM-DD HH:mm.'),
  end_time: z
    .string()
    .optional()
    .describe('Local end time filter: YYYY-MM-DD or YYYY-MM-DD HH:mm.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(30)
    .optional()
    .describe('Max messages to return (default 10, max 30).'),
  image_file_name: z
    .string()
    .optional()
    .describe('Historical chat image fileName to re-view (mode="image").'),
  message_id: z
    .string()
    .optional()
    .describe('Message id carrying the chat image attachment (mode="image").')
})

export type SessionRecallArgs = z.infer<typeof sessionRecallParams>

async function isCurrentDialogueVisionCapable(context: ToolContext): Promise<boolean> {
  const explicit = context.userConfig?.['currentModelSupportsVision']
  if (typeof explicit === 'boolean') return explicit

  const cfgModelId = context.modelId || String(context.userConfig?.['modelId'] ?? '').trim()
  const cfgProviderId =
    context.providerId || (context.userConfig?.['providerId'] as string | undefined)
  if (cfgModelId) return isVisionModel(cfgModelId, cfgProviderId)

  const vaultId = String(context.vaultId ?? '').trim()
  const activeSessionId = String(context.sessionId ?? '').trim()
  if (
    vaultId &&
    activeSessionId &&
    activeSessionId !== MCP_EXTERNAL_SESSION_ID &&
    context.messageSearcher?.getSessionModelInfo
  ) {
    const info = await context.messageSearcher.getSessionModelInfo(vaultId, activeSessionId)
    if (info?.modelId) return isVisionModel(info.modelId, info.providerId)
  }
  return false
}

export class SessionRecallTool extends AgentTool<typeof sessionRecallParams> {
  readonly name = 'session_recall'
  readonly description =
    'Recall full pre-compression verbatim conversation messages or multimodally re-view historical chat images. ' +
    'Use mode="messages" (default) when earlier turns were compressed into <partner-session-memory> or when message_search returned a hit and you need exact original quotes and surrounding context (up to 4000 chars per message, with [附带图片: fileName="...", messageId="..."] markers). ' +
    'session_id defaults to the current conversation, or pass a cross-session id from message_search/session_list. ' +
    'Use mode="image" with image_file_name or message_id to re-open a local photo sent earlier in chat so you can visually inspect it again without polluting stored history.'
  readonly parameters = sessionRecallParams

  override get category(): string {
    return 'memory'
  }

  private resolveTargetSession(
    args: SessionRecallArgs,
    context: ToolContext
  ): { ok: true; sessionId: string } | { ok: false; error: string } {
    const raw = args.session_id?.trim() || context.sessionId?.trim() || ''
    if (!raw || raw === MCP_EXTERNAL_SESSION_ID) {
      return { ok: false, error: 'Error: 请提供要回溯的目标 session_id。' }
    }
    const safe = sanitizeTargetSessionId(raw)
    return safe
      ? { ok: true, sessionId: safe }
      : { ok: false, error: 'Error: 非法 session_id，包含不安全路径字符。' }
  }

  private async resolveImageForRecall(
    args: SessionRecallArgs,
    context: ToolContext
  ): Promise<ResolvedRecallImage> {
    const vaultId = String(context.vaultId ?? '').trim()
    if (!vaultId) return { ok: false, error: 'Error: 缺少工作空间上下文，无法回溯会话图片。' }

    const sessionRes = this.resolveTargetSession(args, context)
    if (!sessionRes.ok) return sessionRes
    const targetSessionId = sessionRes.sessionId

    const rawImageName = args.image_file_name?.trim()
    const rawMessageId = args.message_id?.trim()
    if (!rawImageName && !rawMessageId) {
      return { ok: false, error: 'Error: mode="image" 时必须提供 image_file_name 或 message_id。' }
    }

    let safeBaseName: string | undefined
    if (rawImageName) {
      const sanitized = sanitizeImageFileNameInput(rawImageName, targetSessionId)
      if (!sanitized.ok) return sanitized
      safeBaseName = sanitized.baseName
    }
    if (rawMessageId && /[/\\:\0]|\.\./.test(rawMessageId)) {
      return { ok: false, error: 'Error: 非法 message_id。' }
    }

    const resolver = context.messageSearcher?.resolveSessionImageAttachment
    if (!resolver) return { ok: false, error: 'Error: 会话图片回溯服务未配置。' }

    const lookup = await resolver.call(context.messageSearcher, vaultId, targetSessionId, {
      imageFileName: safeBaseName,
      messageId: rawMessageId
    })
    if (!lookup.session) {
      return { ok: false, error: `Error: 未找到会话「${targetSessionId}」或无权访问。` }
    }
    if (!lookup.attachment) {
      const targetDesc = safeBaseName || rawMessageId || '指定图片'
      return {
        ok: false,
        error: `Error: 在会话「${lookup.session.sessionTitle}」中未找到图片附件「${targetDesc}」。`
      }
    }

    const containment = validateStoredAttachmentContainment(targetSessionId, lookup.attachment)
    if (!containment.ok) return containment

    const normalized = await normalizeImageForModel({
      name: lookup.attachment.displayName,
      fileName: lookup.attachment.fileName,
      filePath: lookup.attachment.filePath,
      url: lookup.attachment.url,
      relativePath: lookup.attachment.relativePath,
      mimeType: lookup.attachment.mimeType,
      data: lookup.attachment.data,
      isImage: true
    })
    if (!normalized) {
      return {
        ok: false,
        error: `Error: 历史图片文件「${lookup.attachment.fileName}」在本地不存在或无法读取。`
      }
    }

    return {
      ok: true,
      sessionId: targetSessionId,
      fileName: lookup.attachment.fileName,
      messageId: lookup.attachment.messageId,
      sentDate: lookup.sentDate || '未知时间',
      normalized,
      cacheKey: buildPendingCacheKey(vaultId, targetSessionId, safeBaseName, rawMessageId)
    }
  }

  async execute(
    args: SessionRecallArgs,
    context: ToolContext,
    options?: ToolExecutionOptions
  ): Promise<string> {
    if ((args.mode ?? 'messages') === 'image') {
      const resolved = await this.resolveImageForRecall(args, context)
      if (!resolved.ok) return resolved.error
      const cacheKey = options?.toolCallId?.trim()
        ? buildToolCallCacheKey(options.toolCallId)
        : resolved.cacheKey
      setPendingImagePayload(cacheKey, {
        payload: resolved.normalized,
        fileName: resolved.fileName
      })
      return `[已重新查看历史图片: ${resolved.fileName}（sessionId="${resolved.sessionId}", messageId="${resolved.messageId}", 发送于 ${resolved.sentDate}）]`
    }

    const vaultId = String(context.vaultId ?? '').trim()
    if (!vaultId) return 'Error: 缺少工作空间上下文，无法回溯会话消息。'

    const sessionRes = this.resolveTargetSession(args, context)
    if (!sessionRes.ok) return sessionRes.error

    const startParsed = parseRecallTimeParam(args.start_time, 'start')
    if (startParsed === 'invalid') {
      return 'Error: start_time 格式无效，请使用 YYYY-MM-DD 或 YYYY-MM-DD HH:mm。'
    }
    const endParsed = parseRecallTimeParam(args.end_time, 'end')
    if (endParsed === 'invalid') {
      return 'Error: end_time 格式无效，请使用 YYYY-MM-DD 或 YYYY-MM-DD HH:mm。'
    }
    if (startParsed && endParsed && startParsed.getTime() > endParsed.getTime()) {
      return 'Error: start_time 不能晚于 end_time。'
    }

    const recallFn = context.messageSearcher?.recallSessionMessages
    if (!recallFn) return 'Error: 会话消息回溯服务未配置。'

    const result = await recallFn.call(context.messageSearcher, vaultId, sessionRes.sessionId, {
      keyword: args.keyword,
      aroundMessageId: args.around_message_id,
      aroundOrderIndex: args.around_order_index,
      contextTurns: args.context_turns,
      startTime: args.start_time,
      endTime: args.end_time,
      limit: args.limit
    })

    if (!result.session) return `未找到会话「${sessionRes.sessionId}」或无权访问。`
    if (result.anchorNotFound) {
      const anchorLabel = args.around_message_id ?? `#${args.around_order_index}`
      return `在会话「${result.session.sessionTitle}」中未找到目标消息（${anchorLabel}）。`
    }
    if (result.messages.length === 0) {
      return `在会话「${result.session.sessionTitle}」中未找到符合条件的原始消息。`
    }

    const lines: string[] = [
      `会话「${result.session.sessionTitle}」(sessionId=${result.session.sessionId}) 回溯到 ${result.messages.length} 条未压缩原始消息：\n`
    ]
    for (const msg of result.messages) {
      lines.push(`[${msg.messageId} | #${msg.orderIndex} | ${msg.date} | ${msg.role}]`)
      if (msg.content) lines.push(msg.content)
      for (const img of msg.imageAttachments) {
        lines.push(`[附带图片: fileName="${img.fileName}", messageId="${msg.messageId}"]`)
      }
      lines.push('')
    }
    return lines.join('\n').trimEnd()
  }

  override async toModelOutput(
    options: { toolCallId: string; input: SessionRecallArgs; output: string },
    context: ToolContext
  ): Promise<AgentToolModelOutput> {
    if (
      (options.input?.mode ?? 'messages') !== 'image' ||
      options.output.startsWith('Error:') ||
      options.output.startsWith(TOOL_EXECUTION_FAILED_PREFIX)
    ) {
      return { type: 'text', value: options.output }
    }

    const callId = options.toolCallId?.trim()
    let cached = callId ? consumePendingImagePayload(buildToolCallCacheKey(callId)) : undefined
    if (!cached) {
      const vaultId = String(context.vaultId ?? '').trim()
      const sess = this.resolveTargetSession(options.input, context)
      const rawName = options.input.image_file_name?.trim()
      const safe = rawName && sess.ok ? sanitizeImageFileNameInput(rawName, sess.sessionId) : null
      if (vaultId && sess.ok) {
        const msgId = options.input.message_id?.trim()
        const key = buildPendingCacheKey(
          vaultId,
          sess.sessionId,
          safe?.ok ? safe.baseName : undefined,
          msgId
        )
        cached = consumePendingImagePayload(key)
      }
    }
    if (!cached) {
      const res = await this.resolveImageForRecall(options.input, context)
      if (!res.ok) return { type: 'text', value: options.output }
      cached = { payload: res.normalized, fileName: res.fileName, createdAtMs: Date.now() }
    }

    if (!(await isCurrentDialogueVisionCapable(context))) {
      return {
        type: 'text',
        value: `${options.output}\n（提示：当前对话模型不支持视觉输入，已自动退回纯文本提示；若需查看图片画面细节，请提示用户切换支持视觉的模型。）`
      }
    }

    return {
      type: 'content',
      value: [
        { type: 'text', text: options.output },
        {
          type: 'file',
          data: { type: 'data', data: cached.payload.base64 },
          mediaType: cached.payload.mimeType,
          filename: cached.fileName
        }
      ]
    }
  }
}
