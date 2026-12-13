import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as os from 'node:os'
import { deriveLegacyVaultId } from '@baishou/shared'
import { SessionRecallTool } from '../session-recall.tool'
import type { ToolContext, ToolMessageSearcher } from '../agent.tool'

// Minimal valid 1x1 PNG bytes
const ONE_PIXEL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

describe('SessionRecallTool', () => {
  const tool = new SessionRecallTool()
  const vaultId = deriveLegacyVaultId('CompanionVault')
  let tempDir: string
  let sessionAttachDir: string
  let sampleImagePath: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'session-recall-tool-'))
    sessionAttachDir = path.join(tempDir, 'Attachments', 'sess-1')
    await fs.mkdir(sessionAttachDir, { recursive: true })
    sampleImagePath = path.join(sessionAttachDir, 'sunset_1760000123.png')
    await fs.writeFile(sampleImagePath, Buffer.from(ONE_PIXEL_PNG_BASE64, 'base64'))
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  })

  describe('mode="messages" (uncompressed original dialogue & context)', () => {
    it('defaults session_id to current session and returns >160 char text without snippet truncation plus image markers', async () => {
      const longOriginalQuote =
        '那天傍晚我们在江边散步时聊到的原话：' + '无论走多远都要记得彼此的约定，'.repeat(60)
      expect(longOriginalQuote.length).toBeGreaterThan(800)

      const recallSessionMessages = vi.fn().mockResolvedValue({
        session: {
          sessionId: 'sess-1',
          sessionTitle: '江边散步长聊',
          providerId: 'openai',
          modelId: 'gpt-4o'
        },
        messages: [
          {
            messageId: 'msg-10',
            sessionId: 'sess-1',
            sessionTitle: '江边散步长聊',
            orderIndex: 10,
            role: 'user',
            date: '2026-06-15 19:20',
            content: longOriginalQuote,
            truncated: false,
            originalLength: longOriginalQuote.length,
            imageAttachments: [
              {
                partId: 'part-img-10',
                messageId: 'msg-10',
                sessionId: 'sess-1',
                fileName: 'sunset_1760000123.png',
                displayName: 'sunset.png',
                filePath: sampleImagePath
              }
            ]
          },
          {
            messageId: 'msg-11',
            sessionId: 'sess-1',
            sessionTitle: '江边散步长聊',
            orderIndex: 11,
            role: 'assistant',
            date: '2026-06-15 19:21',
            content: '我都好好记在心里啦，这张江边落日照片也特别美。',
            truncated: false,
            originalLength: 23,
            imageAttachments: []
          }
        ]
      })

      const context: ToolContext = {
        sessionId: 'sess-1',
        vaultId,
        vaultName: 'CompanionVault',
        messageSearcher: {
          searchMessages: vi.fn(),
          recallSessionMessages
        }
      }

      const output = await tool.execute(
        { mode: 'messages', around_message_id: 'msg-10', context_turns: 2 },
        context
      )

      expect(recallSessionMessages).toHaveBeenCalledWith(vaultId, 'sess-1', {
        keyword: undefined,
        aroundMessageId: 'msg-10',
        aroundOrderIndex: undefined,
        contextTurns: 2,
        startTime: undefined,
        endTime: undefined,
        limit: undefined
      })
      expect(output).toContain('[msg-10 | #10 | 2026-06-15 19:20 | user]')
      expect(output).toContain(longOriginalQuote)
      expect(output).toContain('[附带图片: fileName="sunset_1760000123.png", messageId="msg-10"]')
      expect(output).toContain('[msg-11 | #11 | 2026-06-15 19:21 | assistant]')
    })

    it('supports keyword search and time range validation, and fails closed without vaultId', async () => {
      const recallSessionMessages = vi.fn().mockResolvedValue({
        session: {
          sessionId: 'sess-cross',
          sessionTitle: '跨会话回忆',
          providerId: 'openai',
          modelId: 'gpt-4o'
        },
        messages: [
          {
            messageId: 'msg-3',
            sessionId: 'sess-cross',
            sessionTitle: '跨会话回忆',
            orderIndex: 3,
            role: 'user',
            date: '2026-05-01 10:00',
            content: '埃塞俄比亚手冲豆子参数记录：92度水温，1:15粉水比。',
            truncated: false,
            originalLength: 26,
            imageAttachments: []
          }
        ]
      })

      const searcher: ToolMessageSearcher = {
        searchMessages: vi.fn(),
        recallSessionMessages
      }

      // Fail-closed without vaultId
      const missingVaultOut = await tool.execute(
        { mode: 'messages', keyword: '埃塞俄比亚' },
        { sessionId: 'sess-1', vaultId: '', vaultName: 'x', messageSearcher: searcher }
      )
      expect(missingVaultOut).toContain('缺少工作空间')
      expect(recallSessionMessages).not.toHaveBeenCalled()

      // Reject inverted time range
      const invertedOut = await tool.execute(
        { mode: 'messages', start_time: '2026-05-05 12:00', end_time: '2026-05-01 12:00' },
        { sessionId: 'sess-1', vaultId, vaultName: 'x', messageSearcher: searcher }
      )
      expect(invertedOut).toContain('不能晚于')

      // Valid cross-session keyword recall
      const validOut = await tool.execute(
        {
          mode: 'messages',
          session_id: 'sess-cross',
          keyword: '埃塞俄比亚',
          start_time: '2026-05-01 08:00',
          end_time: '2026-05-01 22:00'
        },
        { sessionId: 'sess-1', vaultId, vaultName: 'x', messageSearcher: searcher }
      )
      expect(validOut).toContain('埃塞俄比亚手冲豆子参数记录')
      expect(validOut).toContain('sessionId=sess-cross')
    })
  })

  describe('mode="image" (multimodal historical image inspection & security)', () => {
    it('returns lightweight summary in execute() without base64, and emits multimodal content in toModelOutput() for vision models', async () => {
      const resolveSessionImageAttachment = vi.fn().mockResolvedValue({
        session: {
          sessionId: 'sess-1',
          sessionTitle: '江边散步长聊',
          providerId: 'openai',
          modelId: 'gpt-4o'
        },
        attachment: {
          partId: 'part-img-10',
          messageId: 'msg-10',
          sessionId: 'sess-1',
          fileName: 'sunset_1760000123.png',
          displayName: 'sunset.png',
          filePath: sampleImagePath,
          mimeType: 'image/png'
        },
        sentDate: '2026-06-15 19:20'
      })
      const getSessionModelInfo = vi
        .fn()
        .mockResolvedValue({ providerId: 'openai', modelId: 'gpt-4o' })

      const context: ToolContext = {
        sessionId: 'sess-1',
        vaultId,
        vaultName: 'CompanionVault',
        messageSearcher: {
          searchMessages: vi.fn(),
          resolveSessionImageAttachment,
          getSessionModelInfo
        }
      }

      const vercelTool = tool.toVercelTool(context)
      const input = { mode: 'image' as const, image_file_name: 'sunset_1760000123.png' }
      const persistedOutput: string = await vercelTool.execute(input, {
        toolCallId: 'call-vision-1',
        messages: []
      })

      // Persisted string in SQLite / JSON must stay tiny and never embed image base64
      expect(persistedOutput).toContain('已重新查看历史图片: sunset_1760000123.png')
      expect(persistedOutput).toContain('messageId="msg-10"')
      expect(persistedOutput).not.toContain(ONE_PIXEL_PNG_BASE64)
      expect(persistedOutput.length).toBeLessThan(200)

      const modelOutput = await vercelTool.toModelOutput({
        toolCallId: 'call-vision-1',
        input,
        output: persistedOutput
      })

      expect(modelOutput.type).toBe('content')
      if (modelOutput.type === 'content') {
        expect(modelOutput.value).toHaveLength(2)
        expect(modelOutput.value[0]).toEqual({ type: 'text', text: persistedOutput })
        expect(modelOutput.value[1]).toEqual({
          type: 'file',
          data: { type: 'data', data: ONE_PIXEL_PNG_BASE64 },
          mediaType: 'image/png',
          filename: 'sunset_1760000123.png'
        })
      }
    })

    it('resolves image by message_id and degrades gracefully to plain text when current model does not support vision', async () => {
      const resolveSessionImageAttachment = vi.fn().mockResolvedValue({
        session: {
          sessionId: 'sess-1',
          sessionTitle: '纯文本模型会话',
          providerId: 'deepseek',
          modelId: 'deepseek-chat'
        },
        attachment: {
          partId: 'part-img-10',
          messageId: 'msg-10',
          sessionId: 'sess-1',
          fileName: 'sunset_1760000123.png',
          displayName: 'sunset.png',
          filePath: sampleImagePath,
          mimeType: 'image/png'
        },
        sentDate: '2026-06-15 19:20'
      })
      const getSessionModelInfo = vi
        .fn()
        .mockResolvedValue({ providerId: 'deepseek', modelId: 'deepseek-chat' })

      const context: ToolContext = {
        sessionId: 'sess-1',
        vaultId,
        vaultName: 'CompanionVault',
        messageSearcher: {
          searchMessages: vi.fn(),
          resolveSessionImageAttachment,
          getSessionModelInfo
        }
      }

      const vercelTool = tool.toVercelTool(context)
      const input = { mode: 'image' as const, message_id: 'msg-10' }
      const persistedOutput: string = await vercelTool.execute(input, {
        toolCallId: 'call-non-vision-1',
        messages: []
      })

      const modelOutput = await vercelTool.toModelOutput({
        toolCallId: 'call-non-vision-1',
        input,
        output: persistedOutput
      })

      expect(modelOutput.type).toBe('text')
      if (modelOutput.type === 'text') {
        expect(modelOutput.value).toContain('不支持视觉输入')
        expect(modelOutput.value).not.toContain(ONE_PIXEL_PNG_BASE64)
      }
    })

    it('strictly blocks ../ path traversal, cross-session paths, non-image extensions, and tampered DB paths outside Attachments/<sessionId>', async () => {
      const resolveSessionImageAttachment = vi.fn()
      const context: ToolContext = {
        sessionId: 'sess-1',
        vaultId,
        vaultName: 'CompanionVault',
        messageSearcher: {
          searchMessages: vi.fn(),
          resolveSessionImageAttachment
        }
      }

      for (const unsafeInput of [
        '../secret.png',
        '..\\secret.png',
        'sess-1/../../secret.png',
        '/etc/passwd.png',
        'C:\\Windows\\System32\\cmd.png',
        'Attachments/other-session/sunset.png',
        'diary.md'
      ]) {
        const res = await tool.execute({ mode: 'image', image_file_name: unsafeInput }, context)
        expect(res.startsWith('Error:'), `expected rejection for ${unsafeInput}: ${res}`).toBe(true)
      }
      expect(resolveSessionImageAttachment).not.toHaveBeenCalled()

      // Even if DB row has an external filePath outside /sess-1/, containment guard blocks it
      const outsidePath = path.join(tempDir, 'outside.png')
      await fs.writeFile(outsidePath, Buffer.from(ONE_PIXEL_PNG_BASE64, 'base64'))
      resolveSessionImageAttachment.mockResolvedValueOnce({
        session: {
          sessionId: 'sess-1',
          sessionTitle: '测试',
          providerId: 'openai',
          modelId: 'gpt-4o'
        },
        attachment: {
          partId: 'p-bad',
          messageId: 'msg-bad',
          sessionId: 'sess-1',
          fileName: 'outside.png',
          displayName: 'outside.png',
          filePath: outsidePath,
          mimeType: 'image/png'
        }
      })

      const blockedOut = await tool.execute({ mode: 'image', message_id: 'msg-bad' }, context)
      expect(blockedOut).toContain('Error:')
      expect(blockedOut).toContain('拒绝读取')
    })

    it('recognizes deepseek-v4.1-flash directly from context.modelId and isolates concurrent multi-image calls', async () => {
      const jpgPath = path.join(sessionAttachDir, '05_09.jpg')
      const pngPath = path.join(sessionAttachDir, '12_01.png')
      // Use valid minimal PNG bytes for both files so sharp/normalizeImageForModel decodes both cleanly
      const pngBytes = Buffer.from(ONE_PIXEL_PNG_BASE64, 'base64')
      await fs.writeFile(jpgPath, pngBytes)
      await fs.writeFile(pngPath, pngBytes)

      const resolveSessionImageAttachment = vi.fn().mockImplementation(async (_v, _s, query) => {
        if (query.messageId === 'msg-0509') {
          return {
            session: {
              sessionId: 'sess-1',
              sessionTitle: '测试',
              providerId: 'deepseek',
              modelId: 'deepseek-v4.1-flash'
            },
            attachment: {
              partId: 'p-1',
              messageId: 'msg-0509',
              sessionId: 'sess-1',
              fileName: '05_09.jpg',
              displayName: '05_09.jpg',
              filePath: jpgPath,
              mimeType: 'image/jpeg'
            },
            sentDate: '2026-11-14 05:09'
          }
        }
        return {
          session: {
            sessionId: 'sess-1',
            sessionTitle: '测试',
            providerId: 'deepseek',
            modelId: 'deepseek-v4.1-flash'
          },
          attachment: {
            partId: 'p-2',
            messageId: 'msg-1201',
            sessionId: 'sess-1',
            fileName: '12_01.png',
            displayName: '12_01.png',
            filePath: pngPath,
            mimeType: 'image/png'
          },
          sentDate: '2026-11-14 12:01'
        }
      })

      const context: ToolContext = {
        sessionId: 'sess-1',
        vaultId,
        vaultName: 'CompanionVault',
        modelId: 'deepseek-v4.1-flash',
        providerId: 'deepseek',
        messageSearcher: {
          searchMessages: vi.fn(),
          resolveSessionImageAttachment
        }
      }

      const vercelTool = tool.toVercelTool(context)
      const [out1, out2, out3] = await Promise.all([
        vercelTool.execute(
          { mode: 'image', message_id: 'msg-0509' },
          { toolCallId: 'call-1', messages: [] }
        ),
        vercelTool.execute(
          { mode: 'image', message_id: 'msg-1201' },
          { toolCallId: 'call-2', messages: [] }
        ),
        vercelTool.execute(
          { mode: 'image', message_id: 'msg-0509' },
          { toolCallId: 'call-3', messages: [] }
        )
      ])

      const [modelOut1, modelOut2, modelOut3] = await Promise.all([
        vercelTool.toModelOutput({
          toolCallId: 'call-1',
          input: { mode: 'image', message_id: 'msg-0509' },
          output: out1
        }),
        vercelTool.toModelOutput({
          toolCallId: 'call-2',
          input: { mode: 'image', message_id: 'msg-1201' },
          output: out2
        }),
        vercelTool.toModelOutput({
          toolCallId: 'call-3',
          input: { mode: 'image', message_id: 'msg-0509' },
          output: out3
        })
      ])

      expect(modelOut1.type).toBe('content')
      expect(modelOut2.type).toBe('content')
      expect(modelOut3.type).toBe('content')
      if (
        modelOut1.type === 'content' &&
        modelOut2.type === 'content' &&
        modelOut3.type === 'content'
      ) {
        expect(modelOut1.value[1]?.type).toBe('file')
        expect(modelOut2.value[1]?.type).toBe('file')
        expect(modelOut3.value[1]?.type).toBe('file')
        if (
          modelOut1.value[1]?.type === 'file' &&
          modelOut2.value[1]?.type === 'file' &&
          modelOut3.value[1]?.type === 'file'
        ) {
          expect(modelOut1.value[1].filename).toBe('05_09.jpg')
          expect(modelOut2.value[1].filename).toBe('12_01.png')
          expect(modelOut3.value[1].filename).toBe('05_09.jpg')
        }
      }
      // Every concurrent call consumed its own toolCallId cache without hitting fallback disk lookup twice
      expect(resolveSessionImageAttachment).toHaveBeenCalledTimes(3)
    })
  })
})
