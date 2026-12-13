import { generateText } from 'ai'
import { IAIProvider } from '../providers/provider.interface'
import { SessionRepository } from '@baishou/database'
import {
  deriveSessionTitleFromUserText,
  createAbortTimeoutSignal,
  AI_FIRST_OUTPUT_TIMEOUT_MS,
  logger,
  normalizeReasoningEffortSetting,
  resolveTemperatureForModel,
  type ReasoningEffortSetting
} from '@baishou/shared'
import { wrapLanguageModelWithMiddlewares } from '../middleware/middleware-factory'
import { buildDefaultReasoningOptions } from '../providers/reasoning'
import {
  encodeOpenAiThinkingInjectHeaders,
  runWithOpenAiThinkingInjectAsync
} from '../providers/reasoning/openai-thinking-inject'

export function cleanGeneratedTitle(rawText: string, maxLength = 15): string {
  if (!rawText) return ''
  let title = rawText.trim()
  // 仅取首行
  title = title.split(/\r?\n/)[0]?.trim() || ''

  // 去除常见前置说明/标签词
  title = title
    .replace(
      /^(?:对话名称|会话名称|对话主题|会话主题|主题名称|标题名称|标题|主题|名称|Title|Topic)[：:\s\-—]+/i,
      ''
    )
    .trim()

  // 循环剥除首尾包裹符号（引号、markdown 符号、标点符号等）
  let prev = ''
  while (prev !== title && title.length > 0) {
    prev = title
    title = title.replace(/^["'“”‘’《「『【(\[*`#]+|["'“”‘’》」』】)\]*`#]+$/g, '').trim()
    title = title.replace(/[。，！？!?.,;；~～]+$/, '').trim()
  }

  if (!title) return ''
  return title.slice(0, maxLength).trim()
}

const DIARY_TITLE_MAX_OUTPUT_CHARS = 24
const DIARY_INLINE_IMAGE_RE = /!\[[^\]]*\]\([^)]*\)/g

/** 发送日记全文，仅移除 Markdown 图片标记并压缩多余空行，不做长度截断 */
export function prepareDiaryContentForTitle(rawContent: string): string {
  return rawContent
    .replace(DIARY_INLINE_IMAGE_RE, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 利用命名模型（或回退模型）为单篇日记总结一个简短标题。
 * 由用户主动点击按钮触发，调用失败时向上抛错以便界面提示。
 */
export async function generateDiaryTitle(params: {
  provider: IAIProvider
  modelId: string
  content: string
  dateStr?: string
  reasoningEffort?: ReasoningEffortSetting
}): Promise<string> {
  const { provider, modelId, content, reasoningEffort } = params
  const snippet = prepareDiaryContentForTitle(content)
  if (!snippet) return ''

  const baseModel = provider.getLanguageModel(modelId)
  const model = wrapLanguageModelWithMiddlewares(baseModel, {
    providerType: provider.config?.type || 'openai',
    providerId: provider.config?.id,
    modelId,
    baseUrl: provider.config?.baseUrl
  })

  const builtReasoning = buildDefaultReasoningOptions({
    modelId,
    providerType: provider.config?.type || 'openai',
    baseUrl: provider.config?.baseUrl,
    effort: normalizeReasoningEffortSetting(reasoningEffort)
  })

  const injectHeaders = encodeOpenAiThinkingInjectHeaders(builtReasoning.openAiThinkingInject)
  const { text } = await runWithOpenAiThinkingInjectAsync(
    builtReasoning.openAiThinkingInject,
    async () =>
      generateText({
        model,
        abortSignal: createAbortTimeoutSignal(AI_FIRST_OUTPUT_TIMEOUT_MS),
        experimental_telemetry: { isEnabled: false },
        prompt:
          `请为下面这篇日记总结一个简短、自然、贴合内容的标题。\n` +
          `要求：\n` +
          `1. 使用与日记正文相同的语言\n` +
          `2. 简洁凝练（中文建议 4-16 个字，英文建议 3-8 个词，总长度不超过 ${DIARY_TITLE_MAX_OUTPUT_CHARS} 个字符）\n` +
          `3. 不要包含日期，不要加引号、书名号、标点符号或“标题：”等任何前缀说明，直接输出标题文本\n\n` +
          `日记正文：\n"""\n${snippet}\n"""\n请直接输出标题：`,
        temperature: resolveTemperatureForModel(modelId, 0.2),
        ...(injectHeaders ? { headers: injectHeaders } : {}),
        ...(builtReasoning.providerOptions
          ? { providerOptions: builtReasoning.providerOptions as never }
          : {})
      })
  )

  return cleanGeneratedTitle(text, DIARY_TITLE_MAX_OUTPUT_CHARS)
}

export class TitleGeneratorService {
  static onTitleUpdated?: (sessionId: string, newTitle: string) => Promise<void> | void

  private static async commitSessionTitle(
    sessionRepo: SessionRepository,
    sessionId: string,
    cleanTitle: string
  ): Promise<void> {
    const currentSession = await sessionRepo.getSessionById(sessionId)
    if (!currentSession) return

    await sessionRepo.upsertSession({
      id: sessionId,
      title: cleanTitle,
      vaultId: currentSession.vaultId,
      assistantId: currentSession.assistantId || undefined,
      providerId: currentSession.providerId,
      modelId: currentSession.modelId
    })
    logger.info(`[AutoTitler] -> Session(${sessionId}) title updated to: ${cleanTitle}`)
    if (TitleGeneratorService.onTitleUpdated) {
      try {
        await TitleGeneratorService.onTitleUpdated(sessionId, cleanTitle)
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e)
        logger.warn('[AutoTitler] onTitleUpdated callback failed:', msg)
      }
    }
  }

  /** 未配置命名模型时：直接截取用户首条消息作为标题 */
  static async applyTitleFromUserText(
    sessionRepo: SessionRepository,
    sessionId: string,
    userText: string
  ): Promise<void> {
    const cleanTitle = deriveSessionTitleFromUserText(userText)
    if (!cleanTitle) return

    try {
      await TitleGeneratorService.commitSessionTitle(sessionRepo, sessionId, cleanTitle)
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      logger.warn('[AutoTitler] Failed to apply user-text title silently.', msg)
    }
  }

  /**
   * 利用命名模型通过生成 API 生成简短标题。
   * 完全脱机，不阻塞主会话流返回值。
   */
  static async autoTitle(
    provider: IAIProvider,
    modelId: string,
    sessionRepo: SessionRepository,
    sessionId: string,
    userTrivialText: string,
    reasoningEffort?: ReasoningEffortSetting
  ): Promise<void> {
    try {
      const baseModel = provider.getLanguageModel(modelId, { sessionId })
      const model = wrapLanguageModelWithMiddlewares(baseModel, {
        providerType: provider.config?.type || 'openai',
        providerId: provider.config?.id,
        modelId,
        sessionId,
        baseUrl: provider.config?.baseUrl
      })

      const builtReasoning = buildDefaultReasoningOptions({
        modelId,
        providerType: provider.config?.type || 'openai',
        baseUrl: provider.config?.baseUrl,
        effort: normalizeReasoningEffortSetting(reasoningEffort)
      })

      const injectHeaders = encodeOpenAiThinkingInjectHeaders(builtReasoning.openAiThinkingInject)
      const { text } = await runWithOpenAiThinkingInjectAsync(
        builtReasoning.openAiThinkingInject,
        async () =>
          generateText({
            model,
            abortSignal: createAbortTimeoutSignal(AI_FIRST_OUTPUT_TIMEOUT_MS),
            experimental_telemetry: { isEnabled: false },
            prompt: `请根据用户的这句话，为这段对话起一个极为简短、直指主题的名称。\n要求：\n1. 不能超过 15 个字符\n2. 不能使用类似“对话名称：”这样的前置说明，直接输出最终的名字字符串\n用户的首句话为：\n"""\n${userTrivialText}\n"""\n请输出标题：`,
            temperature: resolveTemperatureForModel(modelId, 0.1), // 主打严谨摘要而不是创造力
            ...(injectHeaders ? { headers: injectHeaders } : {}),
            ...(builtReasoning.providerOptions
              ? { providerOptions: builtReasoning.providerOptions as never }
              : {})
          })
      )

      const cleanTitle = cleanGeneratedTitle(text)
      if (!cleanTitle) return

      await TitleGeneratorService.commitSessionTitle(sessionRepo, sessionId, cleanTitle)
    } catch (e: unknown) {
      if (e instanceof Error && e.name === 'AbortError') {
        return
      }
      const msg = e instanceof Error ? e.message : String(e)
      logger.warn('[AutoTitler] Failed to generate title silently.', msg)
    }
  }

  static async maybeUpdateSessionTitle(params: {
    sessionRepo: SessionRepository
    sessionId: string
    userText: string
    namingModelConfigured?: boolean
    namingProvider?: IAIProvider
    namingModelId?: string
    namingReasoningEffort?: ReasoningEffortSetting
  }): Promise<void> {
    const {
      sessionRepo,
      sessionId,
      userText,
      namingModelConfigured,
      namingProvider,
      namingModelId,
      namingReasoningEffort
    } = params

    if (namingModelConfigured && namingProvider && namingModelId) {
      await TitleGeneratorService.autoTitle(
        namingProvider,
        namingModelId,
        sessionRepo,
        sessionId,
        userText,
        namingReasoningEffort
      )
      return
    }

    await TitleGeneratorService.applyTitleFromUserText(sessionRepo, sessionId, userText)
  }
}
