import { z } from 'zod'
import { AgentTool } from './agent.tool'
import type { ToolContext } from './agent.tool'

const diarySaveChatImageParams = z.object({
  date: z.string().describe('目标日记日期 YYYY-MM-DD'),
  imageFileName: z
    .string()
    .describe('用户在会话中发送的图片文件名（取自 [附带会话图片: fileName="..."]）'),
  alt: z.string().optional().describe('图片简短描述')
})

export async function runDiarySaveChatImage(
  args: z.infer<typeof diarySaveChatImageParams>,
  context: ToolContext
): Promise<string> {
  const date = args.date.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return 'Error: Invalid date format. Expected YYYY-MM-DD.'
  }

  const imageFileName = args.imageFileName.trim()
  if (!imageFileName) {
    return 'Error: imageFileName is required.'
  }

  const saveFn = context.diarySearcher?.saveChatImageToDiary
  if (!saveFn) {
    return 'Error: Diary chat image saver is not available in the current environment.'
  }

  const result = await saveFn({
    sessionId: context.sessionId,
    date,
    imageFileName,
    alt: args.alt
  })

  if (!result.ok) {
    return result.message
  }

  return [
    `Saved chat image to diary attachments for ${date}.`,
    `fileName: ${result.fileName}`,
    `relativeMediaPath: ${result.relativeMediaPath}`,
    `markdown: ${result.markdown}`,
    'Now include the exact markdown snippet above inside diary_write or diary_edit content.'
  ].join('\n')
}

export class DiarySaveChatImageTool extends AgentTool<typeof diarySaveChatImageParams> {
  readonly name = 'diary_save_chat_image'

  readonly description =
    'Save an image sent by the user in chat into the attachment folder of a target diary date (Journals/{YYYY}/{MM}/attachment/) and return its ![alt](attachment/xxx) Markdown snippet. ' +
    'When the user sends an image in chat (marked with [附带会话图片: fileName="..."]) and asks to put/record it into a diary (or record an event with the photo), call diary_save_chat_image FIRST to copy the image and obtain the ![alt](attachment/xxx) Markdown snippet, then include that exact Markdown snippet in diary_write or diary_edit.'

  readonly parameters = diarySaveChatImageParams

  async execute(
    args: z.infer<typeof diarySaveChatImageParams>,
    context: ToolContext
  ): Promise<string> {
    return runDiarySaveChatImage(args, context)
  }
}
