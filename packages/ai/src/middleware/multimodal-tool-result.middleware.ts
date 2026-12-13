import type {
  LanguageModelV3CallOptions,
  LanguageModelV3DataContent,
  LanguageModelV3FilePart,
  LanguageModelV3Message,
  LanguageModelV3Middleware,
  LanguageModelV3Prompt,
  LanguageModelV3ToolResultPart,
  LanguageModelV4FilePart,
  SharedV4FileData
} from '@ai-sdk/provider'

export type MultimodalTargetSpecVersion = 'v3' | 'v4'

export interface MultimodalToolResultMiddlewareOptions {
  /** 底层模型接口版本（由 wrapLanguageModelWithMiddlewares 从原始 model 透传） */
  modelSpecificationVersion?: string
  /** 可选 Provider 类型提示，未透传版本时用于兜底判断 V3/V4 */
  providerType?: string
}

type ExtractedImagePayload =
  | {
      kind: 'data'
      data: string | Uint8Array
      mediaType: string
      filename?: string
    }
  | {
      kind: 'url'
      url: URL
      mediaType: string
      filename?: string
    }

interface CollectedToolImage {
  toolName: string
  image: ExtractedImagePayload
}

const KNOWN_V3_MODEL_PROVIDERS = new Set([
  'openai.chat',
  'openai.responses',
  'anthropic.messages',
  'google.generative-ai',
  'google.vertex.chat',
  'google.vertex'
])

const KNOWN_V3_PROVIDER_TYPES = new Set(['openai', 'anthropic', 'gemini', 'vertexai'])

const BRIDGED_TOOL_RESULT_NOTICE =
  '（历史图片画面已随附在紧接其后的视觉消息中，请直接观察画面内容作答。）'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isImageMediaType(value: unknown): value is string {
  return typeof value === 'string' && value.trim().toLowerCase().startsWith('image/')
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function toSafeUrl(value: unknown): URL | null {
  if (value instanceof URL) return value
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  try {
    return new URL(trimmed)
  } catch {
    return null
  }
}

function parseDataUrl(rawUrl: string): { mediaType: string; data: string } | null {
  const match = rawUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i)
  if (!match?.[1] || !match?.[2]) return null
  return { mediaType: match[1].toLowerCase(), data: match[2] }
}

function resolveTargetSpecVersion(
  options: MultimodalToolResultMiddlewareOptions | undefined,
  modelProvider: string | undefined
): MultimodalTargetSpecVersion {
  if (options?.modelSpecificationVersion === 'v3') return 'v3'

  // 先识别已知 V3 Provider（例如 Gemini/VertexAI 先经 wrapGoogleLanguageModelWithSafetySettings 包装后外层 specificationVersion 已变为 'v4'）
  const normalizedProvider = modelProvider?.trim().toLowerCase()
  if (normalizedProvider && KNOWN_V3_MODEL_PROVIDERS.has(normalizedProvider)) {
    return 'v3'
  }

  // 避免自定义 baseUrl 走 createOpenAICompatible（providerType='openai'）时落入 KNOWN_V3_PROVIDER_TYPES
  if (options?.modelSpecificationVersion === 'v4') return 'v4'

  const normalizedType = options?.providerType?.trim().toLowerCase()
  if (normalizedType && KNOWN_V3_PROVIDER_TYPES.has(normalizedType)) {
    return 'v3'
  }

  return 'v4'
}

function extractImageFromFileItem(item: Record<string, unknown>): ExtractedImagePayload | null {
  if (!isImageMediaType(item.mediaType)) return null
  const mediaType = item.mediaType.trim()
  const filename = optionalString(item.filename)
  const rawData = item.data

  if (typeof rawData === 'string' || rawData instanceof Uint8Array) {
    return { kind: 'data', data: rawData, mediaType, filename }
  }
  if (rawData instanceof URL) {
    return { kind: 'url', url: rawData, mediaType, filename }
  }
  if (isRecord(rawData)) {
    if (
      rawData.type === 'data' &&
      (typeof rawData.data === 'string' || rawData.data instanceof Uint8Array)
    ) {
      return { kind: 'data', data: rawData.data, mediaType, filename }
    }
    if (rawData.type === 'url') {
      const parsed = toSafeUrl(rawData.url)
      if (parsed) return { kind: 'url', url: parsed, mediaType, filename }
    }
  }
  return null
}

function extractImageFromContentItem(item: unknown): ExtractedImagePayload | null {
  if (!isRecord(item)) return null
  const itemType = typeof item.type === 'string' ? item.type : ''

  if (itemType === 'file') {
    return extractImageFromFileItem(item)
  }

  if (
    (itemType === 'image-data' || itemType === 'media') &&
    (typeof item.data === 'string' || item.data instanceof Uint8Array)
  ) {
    return {
      kind: 'data',
      data: item.data,
      mediaType: isImageMediaType(item.mediaType) ? item.mediaType.trim() : 'image/png',
      filename: optionalString(item.filename)
    }
  }

  if (itemType === 'image-url') {
    if (typeof item.url === 'string') {
      const parsedData = parseDataUrl(item.url.trim())
      if (parsedData) {
        return {
          kind: 'data',
          data: parsedData.data,
          mediaType: parsedData.mediaType,
          filename: optionalString(item.filename)
        }
      }
    }
    const parsed = toSafeUrl(item.url)
    if (parsed) {
      return {
        kind: 'url',
        url: parsed,
        mediaType: isImageMediaType(item.mediaType) ? item.mediaType.trim() : 'image/*',
        filename: optionalString(item.filename)
      }
    }
  }

  return null
}

function rewriteToolResultPartIfMultimodal(part: LanguageModelV3ToolResultPart): {
  rewritten: LanguageModelV3ToolResultPart
  images: CollectedToolImage[]
} {
  const output = part.output as unknown
  if (!isRecord(output) || output.type !== 'content' || !Array.isArray(output.value)) {
    return { rewritten: part, images: [] }
  }

  const textSegments: string[] = []
  const images: CollectedToolImage[] = []

  for (const item of output.value) {
    const extracted = extractImageFromContentItem(item)
    if (extracted) {
      images.push({ toolName: part.toolName, image: extracted })
      continue
    }
    if (isRecord(item) && item.type === 'text' && typeof item.text === 'string') {
      const trimmed = item.text.trim()
      if (trimmed) textSegments.push(trimmed)
    } else if (isRecord(item)) {
      const fallbackName = optionalString(item.filename)
      if (fallbackName) textSegments.push(`[附件: ${fallbackName}]`)
    }
  }

  if (images.length === 0) {
    return { rewritten: part, images: [] }
  }

  const summary =
    textSegments.length > 0
      ? `${textSegments.join('\n')}\n${BRIDGED_TOOL_RESULT_NOTICE}`
      : '历史图片画面已随附在紧接其后的视觉消息中，请直接观察画面内容作答。'

  return {
    rewritten: {
      ...part,
      output: { type: 'text', value: summary }
    },
    images
  }
}

function buildVisualGuidanceText(images: CollectedToolImage[]): string {
  const uniqueTools = [...new Set(images.map((item) => item.toolName).filter(Boolean))]
  const toolLabel = uniqueTools.length > 0 ? uniqueTools.join('、') : 'session_recall'

  if (images.length === 1) {
    const fileLabel = images[0]!.image.filename ? `（${images[0]!.image.filename}）` : ''
    return `以下是刚才工具 ${toolLabel} 取回的历史图片附件${fileLabel}，请直接观察画面内容并继续回答用户，不要提及本提示。`
  }

  const orderedLabels = images
    .map((item, idx) => item.image.filename || `第 ${idx + 1} 张图片`)
    .join('、')
  return `以下是刚才工具 ${toolLabel} 取回的历史图片附件（共 ${images.length} 张，按顺序分别为：${orderedLabels}），请直接观察每张画面内容并继续回答用户，不要提及本提示。`
}

function buildUserFilePart(
  image: ExtractedImagePayload,
  specVersion: MultimodalTargetSpecVersion
): LanguageModelV3FilePart {
  if (specVersion === 'v3') {
    const v3Data: LanguageModelV3DataContent = image.kind === 'url' ? image.url : image.data
    return {
      type: 'file',
      data: v3Data,
      mediaType: image.mediaType,
      ...(image.filename ? { filename: image.filename } : {})
    }
  }

  const v4Data: SharedV4FileData =
    image.kind === 'url' ? { type: 'url', url: image.url } : { type: 'data', data: image.data }
  const v4Part: LanguageModelV4FilePart = {
    type: 'file',
    data: v4Data,
    mediaType: image.mediaType,
    ...(image.filename ? { filename: image.filename } : {})
  }
  // ai@7.0.68 运行时使用 V4 Prompt 结构传给 @ai-sdk/openai-compatible，通过 unknown 桥接避免使用 any
  return v4Part as unknown as LanguageModelV3FilePart
}

function buildVisualUserMessage(
  images: CollectedToolImage[],
  specVersion: MultimodalTargetSpecVersion
): LanguageModelV3Message {
  return {
    role: 'user',
    content: [
      { type: 'text', text: buildVisualGuidanceText(images) },
      ...images.map((item) => buildUserFilePart(item.image, specVersion))
    ]
  }
}

function normalizeExistingFilePartForSpec(
  part: unknown,
  specVersion: MultimodalTargetSpecVersion
): unknown {
  if (!isRecord(part) || part.type !== 'file') return part
  const rawData = part.data

  if (specVersion === 'v3') {
    if (isRecord(rawData)) {
      if (
        rawData.type === 'data' &&
        (typeof rawData.data === 'string' || rawData.data instanceof Uint8Array)
      ) {
        return { ...part, data: rawData.data }
      }
      if (rawData.type === 'url') {
        const parsed = toSafeUrl(rawData.url)
        if (parsed) return { ...part, data: parsed }
      }
    }
    return part
  }

  // specVersion === 'v4'
  if (typeof rawData === 'string' || rawData instanceof Uint8Array) {
    return { ...part, data: { type: 'data', data: rawData } }
  }
  if (rawData instanceof URL) {
    return { ...part, data: { type: 'url', url: rawData } }
  }
  return part
}

function normalizeMessageFilePartsForSpec(
  message: LanguageModelV3Message,
  specVersion: MultimodalTargetSpecVersion
): LanguageModelV3Message {
  if (
    (message.role !== 'user' && message.role !== 'assistant') ||
    !Array.isArray(message.content)
  ) {
    return message
  }

  let contentChanged = false
  const nextContent = message.content.map((part) => {
    const normalized = normalizeExistingFilePartForSpec(part, specVersion)
    if (normalized !== part) contentChanged = true
    return normalized as (typeof message.content)[number]
  })

  if (!contentChanged) return message
  return { ...message, content: nextContent } as LanguageModelV3Message
}

export function transformMultimodalToolPrompt(
  prompt: LanguageModelV3Prompt,
  specVersion: MultimodalTargetSpecVersion
): { prompt: LanguageModelV3Prompt; changed: boolean } {
  if (!Array.isArray(prompt) || prompt.length === 0) {
    return { prompt, changed: false }
  }

  let changed = false
  const nextPrompt: LanguageModelV3Message[] = []

  for (let i = 0; i < prompt.length; i++) {
    const message = prompt[i]!
    if (message.role !== 'tool' || !Array.isArray(message.content)) {
      const normalizedMsg = normalizeMessageFilePartsForSpec(message, specVersion)
      if (normalizedMsg !== message) {
        changed = true
      }
      nextPrompt.push(normalizedMsg)
      continue
    }

    let toolMessageChanged = false
    const bridgedImages: CollectedToolImage[] = []
    const nextContent = message.content.map((part) => {
      if (part.type !== 'tool-result') return part
      const { rewritten, images } = rewriteToolResultPartIfMultimodal(part)
      if (images.length > 0) {
        toolMessageChanged = true
        changed = true
        bridgedImages.push(...images)
      }
      return rewritten
    })

    if (!toolMessageChanged) {
      nextPrompt.push(message)
      continue
    }

    nextPrompt.push({ ...message, content: nextContent })
    const visualUserMsg = buildVisualUserMessage(bridgedImages, specVersion)
    const followingMsg = prompt[i + 1]
    if (
      visualUserMsg.role === 'user' &&
      Array.isArray(visualUserMsg.content) &&
      followingMsg &&
      followingMsg.role === 'user' &&
      Array.isArray(followingMsg.content)
    ) {
      const normalizedFollowing = normalizeMessageFilePartsForSpec(followingMsg, specVersion)
      const followingContent =
        normalizedFollowing.role === 'user' && Array.isArray(normalizedFollowing.content)
          ? normalizedFollowing.content
          : followingMsg.content
      nextPrompt.push({
        ...followingMsg,
        content: [...visualUserMsg.content, ...followingContent]
      })
      i += 1
    } else {
      nextPrompt.push(visualUserMsg)
    }
  }

  return changed ? { prompt: nextPrompt, changed: true } : { prompt, changed: false }
}

/**
 * 将 tool-result 中的多模态图片剥离为纯文本结果，并紧随其后附带标准 user 视觉消息。
 * 解决 OpenAI / DeepSeek / OpenAI-Compatible 将 role:"tool" content JSON.stringify 为纯文本、
 * 以及 Anthropic / Google / OpenAI Responses 在 tool-result 中丢弃 V4 file part 的协议断层。
 */
export function createMultimodalToolResultMiddleware(
  options?: MultimodalToolResultMiddlewareOptions
): LanguageModelV3Middleware {
  return {
    specificationVersion: 'v3' as const,
    async transformParams({ params, model }): Promise<LanguageModelV3CallOptions> {
      const specVersion = resolveTargetSpecVersion(options, model?.provider)
      const transformed = transformMultimodalToolPrompt(params.prompt, specVersion)
      if (!transformed.changed) return params
      return {
        ...params,
        prompt: transformed.prompt
      }
    }
  }
}
