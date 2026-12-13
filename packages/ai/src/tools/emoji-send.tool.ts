import { z } from 'zod'
import { tool } from 'ai'
import {
  matchStickerCandidate,
  normalizeEmojiSendFrequency,
  stripStickerFileExtension,
  type EmojiItem,
  type EmojiSendFrequency
} from '@baishou/shared'
import { AgentTool, type ToolContext } from './agent.tool'

interface RuntimeStickerToolConfig {
  enabled?: boolean
  frequency?: EmojiSendFrequency
  emojis?: EmojiItem[]
}

const STICKER_FREQUENCY_HINTS: Record<EmojiSendFrequency, string> = {
  low: 'Frequency preference: RARELY. Include a sticker only at moments of strong emotional resonance; omit stickers on most turns.',
  normal:
    'Frequency preference: BALANCED. Attach a sticker when it genuinely enriches the tone of the conversation; skip it for routine turns.',
  high: 'Frequency preference: OFTEN. Attach a fitting sticker on most conversational replies where warmth or expressiveness fits.',
  always:
    'Frequency preference: EVERY REPLY. Attach one fitting sticker in every reply that matches the conversational mood.'
}

const stickerDispatchSchema = z.object({
  emoji_id: z
    .string()
    .describe(
      'Identifier or display label of the sticker to attach (accepts bare stem, filename, or sticker label).'
    ),
  reason: z
    .string()
    .optional()
    .describe('Optional concise note explaining why this sticker fits the reply mood.')
})

type StickerDispatchInput = z.infer<typeof stickerDispatchSchema>

function readRuntimeStickerConfig(context: ToolContext): RuntimeStickerToolConfig | undefined {
  const raw = context.userConfig?.['emojiConfig']
  if (!raw || typeof raw !== 'object') return undefined
  return raw as RuntimeStickerToolConfig
}

function formatStickerCatalogBlock(stickers: readonly EmojiItem[]): string {
  if (stickers.length === 0) return '(none)'
  return stickers.map((item) => `- ${stripStickerFileExtension(item.id)}: ${item.name}`).join('\n')
}

/**
 * 白守原生伙伴贴纸回复工具（协议工具名保持 `emoji_send` 以兼容历史会话与持久层）
 */
export class EmojiSendTool extends AgentTool<typeof stickerDispatchSchema> {
  readonly name = 'emoji_send'

  readonly description =
    'Attach an expressive companion sticker image alongside your reply. ' +
    'Pick a sticker from the catalog below whose tone fits the moment, invoke emoji_send at most once per turn, ' +
    'and continue writing your natural reply text without narrating or repeating the tool output.'

  readonly parameters = stickerDispatchSchema

  get category(): string {
    return 'general'
  }

  get icon(): string {
    return 'Smile'
  }

  get canBeDisabled(): boolean {
    return true
  }

  get showInSettings(): boolean {
    return false
  }

  override toVercelTool(context: ToolContext) {
    const config = readRuntimeStickerConfig(context)
    const catalog = Array.isArray(config?.emojis) ? config.emojis : []
    const frequency = normalizeEmojiSendFrequency(config?.frequency)

    const fullPromptDescription = [
      this.description,
      STICKER_FREQUENCY_HINTS[frequency],
      `Available stickers:\n${formatStickerCatalogBlock(catalog)}`,
      'Pass the chosen ID or display label via emoji_id, and send at most one sticker per reply.'
    ].join('\n\n')

    return tool({
      description: fullPromptDescription,
      inputSchema: this.parameters,
      execute: async (input: StickerDispatchInput) => {
        try {
          return await this.execute(input, context)
        } catch (err: unknown) {
          const detail = err instanceof Error ? err.message : String(err)
          return `工具执行失败 (${this.name}): ${detail}`
        }
      }
    })
  }

  async execute(input: StickerDispatchInput, context: ToolContext): Promise<string> {
    const config = readRuntimeStickerConfig(context)
    const catalog = Array.isArray(config?.emojis) ? config.emojis : []
    if (catalog.length === 0) {
      return 'No companion stickers are currently configured.'
    }

    const matched = matchStickerCandidate(input.emoji_id, catalog)
    if (!matched) {
      const validIds = catalog.map((item) => stripStickerFileExtension(item.id)).join(', ')
      return `Sticker "${input.emoji_id}" was not found. Available IDs: ${validIds}`
    }

    const noteSuffix = input.reason ? ` (${input.reason})` : ''
    return `Sticker attached: ${matched.name}${noteSuffix}`
  }
}
