import { ipcMain, dialog, BrowserWindow } from 'electron'
import * as fs from 'fs/promises'
import * as path from 'path'
import {
  classifyPromptAttachmentKind,
  extractPromptDocumentText,
  type GlobalModelsConfig,
  isConvertiblePromptDocument,
  logger,
  normalizeFileCiteRefs,
  PROMPT_CONVERTIBLE_DOCUMENT_MAX_BYTES,
  PROMPT_PICKER_EXTENSIONS,
  resolveDialogueModelSelection,
  supportsNativePdf,
  stripAttachmentBinaryForStorage
} from '@baishou/shared'
import { pathService } from './vault.ipc'
import { settingsManager } from './settings.ipc'
import { getAgentManagers, getActiveProvider } from './agent-helpers'
import {
  compressDiaryImageBuffer,
  isCompressibleDiaryImageExt,
  readCompressImagesOnInsertSetting,
  type CompressDiaryImageInput,
  type CompressDiaryImageResult
} from './attachment.ipc'

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

function isEphemeralAttachmentPath(filePath?: string): boolean {
  if (!filePath) return true
  return filePath.startsWith('blob:') || filePath.startsWith('data:')
}

function inferAttachmentExt(att: {
  data?: string
  fileName?: string
  mimeType?: string
  isPdf?: boolean
}): string {
  if (att.isPdf) return '.pdf'
  const fromName = att.fileName ? path.extname(att.fileName) : ''
  if (fromName) return fromName

  const mime = att.mimeType || ''
  const mimeMap: Record<string, string> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/bmp': '.bmp',
    'application/pdf': '.pdf'
  }
  if (mimeMap[mime]) return mimeMap[mime]

  const match = String(att.data || '').match(/^data:([^;]+);base64,/)
  if (match) {
    const subtype = match[1]!.split('/')[1]?.toLowerCase()
    if (subtype === 'jpeg') return '.jpg'
    if (subtype) return `.${subtype}`
  }
  return '.png'
}

function mimeTypeFromExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.png':
      return 'image/png'
    case '.gif':
      return 'image/gif'
    case '.webp':
      return 'image/webp'
    case '.bmp':
      return 'image/bmp'
    case '.svg':
      return 'image/svg+xml'
    case '.pdf':
      return 'application/pdf'
    default:
      return 'image/jpeg'
  }
}

function alignCompressedFileName(
  currentName: string | undefined,
  fallbackBase: string,
  finalExt: string,
  fallbackFull: string
): string {
  if (!currentName) return fallbackFull
  if (path.extname(currentName).toLowerCase() === finalExt.toLowerCase()) {
    return currentName
  }
  return `${path.parse(currentName).name || fallbackBase}${finalExt}`
}

export interface PersistDesktopAgentAttachmentsParams {
  attachments: any[]
  sessionAttachDir: string
  activeModelId: string
  activeProviderType: string
  compressEnabled?: boolean
  compressImage?: (input: CompressDiaryImageInput) => CompressDiaryImageResult
}

export async function persistDesktopAgentAttachments(
  params: PersistDesktopAgentAttachmentsParams
): Promise<any[]> {
  const { attachments, sessionAttachDir, activeModelId, activeProviderType } = params
  if (!attachments.length) return attachments

  await fs.mkdir(sessionAttachDir, { recursive: true })
  const compressImage = params.compressImage ?? compressDiaryImageBuffer
  let cachedCompressEnabled: Promise<boolean> | null =
    typeof params.compressEnabled === 'boolean' ? Promise.resolve(params.compressEnabled) : null
  const getCompressEnabled = (): Promise<boolean> => {
    if (!cachedCompressEnabled) {
      cachedCompressEnabled = readCompressImagesOnInsertSetting()
    }
    return cachedCompressEnabled
  }

  return Promise.all(
    attachments.map(async (att, index) => {
      const uniqueSuffix = attachments.length > 1 ? `${Date.now()}_${index}` : `${Date.now()}`

      if (att.data && isEphemeralAttachmentPath(att.filePath)) {
        const origExt = inferAttachmentExt(att)
        const originalName = path.parse(att.fileName || 'pasted').name || 'pasted'
        const classifyInputName = att.fileName || `${originalName}${origExt}`
        try {
          const rawBuffer = Buffer.from(
            String(att.data).replace(/^data:[^;]+;base64,/, ''),
            'base64'
          )
          const preFlags = classifyPromptAttachmentKind(classifyInputName, att.mimeType)
          const canCompress =
            preFlags.isImage &&
            isCompressibleDiaryImageExt(origExt, att.mimeType) &&
            (await getCompressEnabled())
          if (canCompress) {
            await yieldToEventLoop()
          }
          const processed = canCompress
            ? compressImage({
                buffer: rawBuffer,
                ext: origExt,
                mimeType: att.mimeType,
                compressEnabled: true
              })
            : { buffer: rawBuffer, ext: origExt, compressed: false }

          const finalExt = processed.compressed ? processed.ext : origExt
          const newFileName = `${originalName}_${uniqueSuffix}${finalExt}`
          const destPath = path.join(sessionAttachDir, newFileName)
          await fs.writeFile(destPath, processed.buffer)
          att.url = `file:///${destPath.replace(/\\/g, '/')}`
          att.filePath = destPath
          att.fileName = processed.compressed
            ? alignCompressedFileName(att.fileName, originalName, finalExt, newFileName)
            : att.fileName || newFileName
          att.name = processed.compressed
            ? alignCompressedFileName(att.name, originalName, finalExt, att.fileName)
            : att.name || att.fileName
          if (processed.compressed) {
            att.mimeType = mimeTypeFromExt(finalExt)
          }

          await populateDesktopAttachmentContent({
            att,
            destPath,
            classifyFileName: processed.compressed ? newFileName : classifyInputName,
            activeModelId,
            activeProviderType
          })
          delete att.data
        } catch (e: any) {
          logger.error('Failed to write base64 attachment', e)
        }
      } else if (att.filePath && att.fileName && !isEphemeralAttachmentPath(att.filePath)) {
        const origExt = path.extname(att.filePath) || path.extname(att.fileName)
        const originalName = path.parse(att.fileName).name || 'attachment'
        const classifyInputName = att.fileName || path.basename(att.filePath)

        try {
          const preFlags = classifyPromptAttachmentKind(classifyInputName, att.mimeType)
          const canCompress =
            preFlags.isImage &&
            isCompressibleDiaryImageExt(origExt, att.mimeType) &&
            (await getCompressEnabled())
          let finalExt = origExt
          let compressed = false
          let newFileName = `${originalName}_${uniqueSuffix}${finalExt}`
          let destPath = path.join(sessionAttachDir, newFileName)

          if (canCompress) {
            const sourceBuffer = await fs.readFile(att.filePath)
            await yieldToEventLoop()
            const processed = compressImage({
              buffer: sourceBuffer,
              ext: origExt,
              mimeType: att.mimeType,
              compressEnabled: true
            })
            compressed = processed.compressed
            finalExt = compressed ? processed.ext : origExt
            newFileName = `${originalName}_${uniqueSuffix}${finalExt}`
            destPath = path.join(sessionAttachDir, newFileName)
            await fs.writeFile(destPath, processed.buffer)
          } else {
            await fs.copyFile(att.filePath, destPath)
          }

          att.url = `file:///${destPath.replace(/\\/g, '/')}`
          att.filePath = destPath
          att.fileName = compressed
            ? alignCompressedFileName(att.fileName, originalName, finalExt, newFileName)
            : att.fileName || newFileName
          att.name = compressed
            ? alignCompressedFileName(att.name, originalName, finalExt, att.fileName)
            : att.name || att.fileName
          if (compressed) {
            att.mimeType = mimeTypeFromExt(finalExt)
          }

          await populateDesktopAttachmentContent({
            att,
            destPath,
            classifyFileName: compressed ? newFileName : classifyInputName,
            activeModelId,
            activeProviderType
          })
        } catch (copyErr) {
          logger.error('Failed to copy attachment:', {
            path: att.filePath,
            error: copyErr
          })
          att.url = `file:///${att.filePath.replace(/\\/g, '/')}`
        }
      }
      return stripAttachmentBinaryForStorage(att)
    })
  )
}

async function populateDesktopAttachmentContent(params: {
  att: Record<string, any>
  destPath: string
  classifyFileName: string
  activeModelId: string
  activeProviderType: string
}): Promise<void> {
  const { att, destPath, classifyFileName, activeModelId, activeProviderType } = params
  const flags = classifyPromptAttachmentKind(classifyFileName, att.mimeType)
  const isConvertible = isConvertiblePromptDocument(classifyFileName, att.mimeType)
  const isImage = flags.isImage
  const isText = flags.isText
  const isPdf = flags.isPdf

  att.isImage = isImage
  att.isText = isText || isConvertible
  att.isPdf = isPdf

  if (isImage) {
    att.type = 'image'
    att.mimeType = mimeTypeFromExt(path.extname(classifyFileName))
    return
  }

  if (isPdf) {
    att.type = 'file'
    att.mimeType = 'application/pdf'
    const nativePdfSupported = supportsNativePdf(activeModelId, activeProviderType)
    if (!nativePdfSupported) {
      try {
        const { readPdfTextFromPath } = await import('@baishou/ai')
        att.textContent = (await readPdfTextFromPath(destPath)) || ''
        att.isText = true
      } catch (pdfErr) {
        logger.error('Failed to parse PDF file:', {
          error: pdfErr as any
        })
      }
    }
    return
  }

  if (isConvertible) {
    att.type = 'file'
    try {
      const stats = await fs.stat(destPath)
      if (stats.size <= PROMPT_CONVERTIBLE_DOCUMENT_MAX_BYTES) {
        const rawBuf = await fs.readFile(destPath)
        att.textContent = extractPromptDocumentText(
          classifyFileName,
          new Uint8Array(rawBuf),
          att.mimeType
        )
        att.isText = true
      }
    } catch (docErr) {
      logger.error('Failed to extract convertible document content:', {
        fileName: classifyFileName,
        error: docErr as any
      })
    }
    return
  }

  if (isText) {
    att.type = 'text'
    try {
      const stats = await fs.stat(destPath)
      const MAX_SIZE = 512 * 1024 // 512 KB
      if (stats.size > MAX_SIZE) {
        const fd = await fs.open(destPath, 'r')
        try {
          const buffer = Buffer.alloc(MAX_SIZE)
          await fd.read(buffer, 0, MAX_SIZE, 0)
          att.textContent = buffer.toString('utf8') + '\n\n[Content truncated due to size limit]'
        } finally {
          await fd.close()
        }
      } else {
        att.textContent = await fs.readFile(destPath, 'utf8')
      }
      att.isText = true
    } catch (readErr) {
      logger.error('Failed to read text file content:', {
        error: readErr as any
      })
    }
  }
}

export function registerAttachmentIPC() {
  // ==========================================
  // API: 保存用户消息及其附件并处理文本提取
  // ==========================================
  ipcMain.handle(
    'agent:save-user-message',
    async (
      _,
      args: {
        sessionId: string
        text: string
        providerId?: string
        modelId?: string
        attachments?: any[]
        displayText?: string
        skillRefs?: Array<{ command: string; content: string }>
        fileRefs?: Array<{
          relativePath?: string
          selection?: { startLine?: number; endLine?: number }
          comment?: string
          origin?: string
        }>
      }
    ) => {
      try {
        const managers = getAgentManagers()
        const existingSession = await managers.realSessionRepo.getSessionById(args.sessionId)
        if (!existingSession) {
          throw new Error(
            `[CRITICAL BUG] 试图保存消息时，在数据库中找不到 sessionId=${args.sessionId}！`
          )
        }
        const globalModels = await settingsManager.get<GlobalModelsConfig>('global_models')
        const resolvedDialogue = resolveDialogueModelSelection({
          requestedProviderId: args.providerId ?? existingSession.providerId,
          requestedModelId: args.modelId ?? existingSession.modelId,
          globalDialogueProviderId: globalModels?.globalDialogueProviderId,
          globalDialogueModelId: globalModels?.globalDialogueModelId
        })
        const activeModelId = resolvedDialogue.modelId || ''
        const activeProviderId = resolvedDialogue.providerId || ''
        let activeProviderType = ''
        if (activeProviderId) {
          try {
            const providerInstance = await getActiveProvider(activeProviderId)
            activeProviderType = providerInstance.config.type || ''
          } catch (provErr) {
            logger.warn('Failed to resolve provider type for session', { error: provErr as any })
          }
        }

        let finalAttachments = args.attachments
        if (finalAttachments && finalAttachments.length > 0) {
          try {
            const attachBase = await pathService.getAttachmentsBaseDirectory()
            const safeSessionId = args.sessionId.replace(/[\\/]/g, '')
            const sessionAttachDir = path.join(attachBase, safeSessionId)

            finalAttachments = await persistDesktopAgentAttachments({
              attachments: finalAttachments,
              sessionAttachDir,
              activeModelId,
              activeProviderType
            })
          } catch (e: any) {
            logger.error('Attachments processing failed:', e)
          }
        }

        const history = await managers.realSessionRepo.getMessagesBySession(args.sessionId, 1)
        const lastMsg = history.length > 0 ? history[0] : undefined
        const lastOrder = lastMsg ? lastMsg.orderIndex : 0
        // 若上一条消息仍是 user（例如上一轮 AI 仍在流式生成尚未落盘），预留 lastOrder + 1 给上一轮 assistant，避免排队消息抢占同一 orderIndex
        const userOrderIndex = lastMsg?.role === 'user' ? lastOrder + 2 : lastOrder + 1
        const userMsgId = crypto.randomUUID()

        const skillRefs = Array.isArray(args.skillRefs)
          ? args.skillRefs
              .map((ref) => ({
                command: String(ref?.command ?? '')
                  .trim()
                  .replace(/^\//, ''),
                content: typeof ref?.content === 'string' ? ref.content : ''
              }))
              .filter((ref) => Boolean(ref.command))
          : []
        const fileRefs = normalizeFileCiteRefs(args.fileRefs)
        const rawDisplay =
          typeof args.displayText === 'string' && args.displayText.trim()
            ? args.displayText
            : undefined
        const displayText =
          rawDisplay &&
          (skillRefs.length > 0 ||
            fileRefs.length > 0 ||
            rawDisplay.trim() !== String(args.text ?? '').trim())
            ? rawDisplay
            : undefined

        const initialParts: any[] = [
          {
            id: crypto.randomUUID(),
            messageId: userMsgId,
            sessionId: args.sessionId,
            type: 'text',
            data: {
              text: args.text,
              ...(displayText ? { displayText } : {}),
              ...(skillRefs.length > 0 ? { skillRefs } : {}),
              ...(fileRefs.length > 0 ? { fileRefs } : {})
            }
          }
        ]

        if (finalAttachments && finalAttachments.length > 0) {
          for (const att of finalAttachments) {
            initialParts.push({
              id: crypto.randomUUID(),
              messageId: userMsgId,
              sessionId: args.sessionId,
              // 图片单独封装为 image part（多模态 user message）
              type: att.isImage ? 'image' : 'attachment',
              data: stripAttachmentBinaryForStorage(att)
            })
          }
        }

        await managers.sessionManager.insertMessageWithParts(
          { id: userMsgId, sessionId: args.sessionId, role: 'user', orderIndex: userOrderIndex },
          initialParts
        )
        logger.info(`[Agent:save-user-message] 用户消息已落盘: ${userMsgId}`)

        return { userMessageId: userMsgId, attachments: finalAttachments }
      } catch (e: any) {
        logger.error('[Agent:save-user-message] 保存失败:', e)
        console.error('------- SAVE MSG ERROR DETAILS -------')
        console.error(e)
        if (e.cause) console.error('CAUSE:', e.cause)
        console.error('--------------------------------------')
        return { error: e.message || 'Save failed' }
      }
    }
  )

  // ==========================================
  // API: 系统文件选择器
  // ==========================================
  ipcMain.handle('system:pick-files', async (event, options?: Electron.OpenDialogOptions) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return []

    const defaultOptions: Electron.OpenDialogOptions = {
      title: 'Select Input Attachments',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Documents, Code & Images',
          extensions: PROMPT_PICKER_EXTENSIONS
        },
        { name: 'All Files', extensions: ['*'] }
      ]
    }

    try {
      const result = await dialog.showOpenDialog(window, { ...defaultOptions, ...options })
      if (result.canceled) return []

      const filePromises = result.filePaths.map(async (filePath) => {
        const fileName = filePath.split(/[/\\]/).pop() || 'Unknown'
        const flags = classifyPromptAttachmentKind(fileName)
        const isImage = flags.isImage
        const isPdf = flags.isPdf
        const isText = flags.isText || isConvertiblePromptDocument(fileName)

        let fileSize = 0
        try {
          const stats = await fs.stat(filePath)
          fileSize = stats.size
        } catch (e) {
          logger.error('Failed to get file size:', { error: e as any })
        }

        return {
          id: Math.random().toString(36).substring(7),
          fileName,
          filePath,
          isImage,
          isPdf,
          isText,
          fileSize
        }
      })
      return Promise.all(filePromises)
    } catch (err: any) {
      logger.error('File Picker Error:', err)
      return []
    }
  })
}
