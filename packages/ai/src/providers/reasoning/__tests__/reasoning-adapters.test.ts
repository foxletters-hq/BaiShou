import { beforeEach, describe, expect, it } from 'vitest'
import { resetReasoningCatalogForTests } from '@baishou/shared'
import {
  resolveReasoningApiShape,
  shouldUseOpenAiResponsesLanguageModel
} from '../reasoning-api-shape'
import { listReasoningVariants } from '../reasoning-variants'
import {
  buildReasoningProviderOptions,
  buildReasoningProviderOptionsResult,
  shouldForceChatCompletionsReasoningNone
} from '../reasoning-provider-options'
import { applyOpenAiThinkingBodyInject } from '../openai-thinking-inject'

describe('reasoning adapters', () => {
  beforeEach(() => {
    resetReasoningCatalogForTests()
  })
  it('routes openai reasoning models to responses', () => {
    expect(resolveReasoningApiShape({ modelId: 'gpt-5.6-sol', providerType: 'openai' })).toBe(
      'responses'
    )
    expect(resolveReasoningApiShape({ modelId: 'gpt-6-luna', providerType: 'openai' })).toBe(
      'responses'
    )
    expect(
      resolveReasoningApiShape({
        modelId: 'gpt-6-luna',
        providerType: 'opencodego',
        baseUrl: 'https://opencode.ai/zen/go/v1'
      })
    ).toBe('responses')
    expect(
      resolveReasoningApiShape({
        modelId: 'gpt-6-luna',
        providerType: 'openai',
        baseUrl: 'https://opencode.ai/zen/go/v1'
      })
    ).toBe('responses')
    expect(
      shouldUseOpenAiResponsesLanguageModel({
        modelId: 'gpt-5.6-sol',
        providerType: 'openai'
      })
    ).toBe(true)
    expect(
      shouldUseOpenAiResponsesLanguageModel({
        modelId: 'gpt-6-luna',
        providerType: 'openai'
      })
    ).toBe(true)
  })

  it('keeps siliconflow / deepseek on chat', () => {
    expect(resolveReasoningApiShape({ modelId: 'gpt-5', providerType: 'siliconflow' })).toBe('chat')
    expect(
      resolveReasoningApiShape({
        modelId: 'deepseek-reasoner',
        providerType: 'deepseek',
        baseUrl: 'https://api.deepseek.com'
      })
    ).toBe('none')
  })

  it('builds openai responses options with encrypted include', () => {
    const opts = buildReasoningProviderOptions({
      modelId: 'gpt-5',
      providerType: 'openai',
      effort: 'medium'
    })
    expect(opts?.openai).toMatchObject({
      reasoningEffort: 'medium',
      reasoningSummary: 'auto',
      include: ['reasoning.encrypted_content'],
      store: false
    })
  })

  it('forces none for chat+tools', () => {
    expect(
      shouldForceChatCompletionsReasoningNone({
        modelId: 'gpt-5',
        hasTools: true,
        apiShape: 'chat'
      })
    ).toBe(true)
    expect(
      shouldForceChatCompletionsReasoningNone({
        modelId: 'gpt-6-luna',
        hasTools: true,
        apiShape: 'chat'
      })
    ).toBe(true)
    expect(
      buildReasoningProviderOptionsResult({
        modelId: 'gpt-6-luna',
        providerType: 'openai',
        baseUrl: 'https://relay.example.com/v1',
        effort: 'auto',
        hasTools: true
      }).providerOptions
    ).toEqual({
      openaiCompatible: { reasoningEffort: 'none' }
    })
    expect(
      shouldForceChatCompletionsReasoningNone({
        modelId: 'gpt-5',
        hasTools: true,
        apiShape: 'responses'
      })
    ).toBe(false)
    expect(
      shouldForceChatCompletionsReasoningNone({
        modelId: 'gpt-6-luna',
        hasTools: true,
        apiShape: 'responses'
      })
    ).toBe(false)
  })

  it('lists variants for anthropic, gemini, and vertexai', () => {
    expect(
      listReasoningVariants({ modelId: 'claude-sonnet-4-6', providerType: 'anthropic' }).map(
        (v) => v.id
      )
    ).toEqual(expect.arrayContaining(['low', 'high', 'max']))
    expect(
      listReasoningVariants({ modelId: 'gemini-2.5-flash', providerType: 'gemini' }).map(
        (v) => v.id
      )
    ).toEqual(['high', 'max'])
    expect(
      listReasoningVariants({ modelId: 'gemini-2.5-flash', providerType: 'vertexai' }).map(
        (v) => v.id
      )
    ).toEqual(['high', 'max'])
    expect(resolveReasoningApiShape({ modelId: 'gemini-2.5-pro', providerType: 'vertexai' })).toBe(
      'gemini'
    )
    expect(
      buildReasoningProviderOptions({
        modelId: 'gemini-2.5-flash',
        providerType: 'vertexai',
        effort: 'high'
      })?.google
    ).toMatchObject({
      thinkingConfig: expect.objectContaining({ includeThoughts: true })
    })
  })

  it('builds openrouter reasoning dialect via body inject', () => {
    expect(resolveReasoningApiShape({ modelId: 'gpt-5', providerType: 'openrouter' })).toBe(
      'openrouter'
    )
    const built = buildReasoningProviderOptionsResult({
      modelId: 'gpt-5',
      providerType: 'openrouter',
      effort: 'high'
    })
    expect(built.providerOptions).toBeUndefined()
    expect(built.openAiThinkingInject).toEqual({
      openRouterReasoning: { effort: 'high' }
    })
  })

  it('sends effort on openrouter for gemini 2.5 instead of token budget', () => {
    const built = buildReasoningProviderOptionsResult({
      modelId: 'gemini-2.5-flash',
      providerType: 'openrouter',
      effort: 'max'
    })
    expect(built.providerOptions).toBeUndefined()
    expect(built.openAiThinkingInject).toEqual({
      openRouterReasoning: { effort: 'max' }
    })
  })

  it('builds glm-5.2 chat efforts', () => {
    const variants = listReasoningVariants({
      modelId: 'glm-5.2',
      providerType: 'zhipu'
    })
    expect(variants.map((v) => v.id)).toEqual(expect.arrayContaining(['high', 'max']))
  })

  it('routes kimi / dashscope models to chat inject', () => {
    expect(resolveReasoningApiShape({ modelId: 'kimi-k2.5', providerType: 'opencodego' })).toBe(
      'chat'
    )
    expect(resolveReasoningApiShape({ modelId: 'qwen-plus', providerType: 'dashscope' })).toBe(
      'chat'
    )

    const high = buildReasoningProviderOptionsResult({
      modelId: 'kimi-k2.5',
      providerType: 'opencodego',
      effort: 'high'
    })
    expect(high.providerOptions).toBeUndefined()
    expect(high.openAiThinkingInject).toEqual({
      enableThinking: true,
      reasoningEffort: 'high',
      budgetTokens: 40960
    })

    const max = buildReasoningProviderOptionsResult({
      modelId: 'kimi-k2.5',
      providerType: 'opencodego',
      effort: 'max'
    })
    expect(max.openAiThinkingInject).toEqual({
      enableThinking: true,
      reasoningEffort: 'max',
      budgetTokens: 81920
    })

    const auto = buildReasoningProviderOptionsResult({
      modelId: 'qwen-plus',
      providerType: 'dashscope',
      effort: 'auto'
    })
    // 通义无预算上限：仍注入开启
    expect(auto.openAiThinkingInject).toEqual({ enableThinking: true })

    const kimiAuto = buildReasoningProviderOptionsResult({
      modelId: 'kimi-k2.5',
      providerType: 'opencodego',
      effort: 'auto'
    })
    expect(kimiAuto.openAiThinkingInject).toEqual({
      enableThinking: true,
      reasoningEffort: 'high',
      budgetTokens: 40960
    })

    expect(
      listReasoningVariants({ modelId: 'kimi-k2.5', providerType: 'opencodego' }).map((v) => v.id)
    ).toEqual(['high', 'max'])
  })

  it('maps anthropic / gemini 2.5 budgets from effort tiers', () => {
    const claudeHigh = buildReasoningProviderOptions({
      modelId: 'claude-3-5-sonnet',
      providerType: 'anthropic',
      effort: 'high'
    })
    expect(claudeHigh?.anthropic).toMatchObject({
      thinking: { type: 'enabled', budgetTokens: 16000 },
      effort: 'high'
    })

    const claudeMax = buildReasoningProviderOptions({
      modelId: 'claude-3-5-sonnet',
      providerType: 'anthropic',
      effort: 'max'
    })
    expect(claudeMax?.anthropic).toMatchObject({
      thinking: { type: 'enabled', budgetTokens: 31999 },
      effort: 'max'
    })

    const flashHigh = buildReasoningProviderOptions({
      modelId: 'gemini-2.5-flash',
      providerType: 'gemini',
      effort: 'high'
    })
    expect(flashHigh?.google).toMatchObject({
      thinkingConfig: { includeThoughts: true, thinkingBudget: 12288 }
    })

    const flashMax = buildReasoningProviderOptions({
      modelId: 'gemini-2.5-flash',
      providerType: 'gemini',
      effort: 'max'
    })
    expect(flashMax?.google).toMatchObject({
      thinkingConfig: { includeThoughts: true, thinkingBudget: 24576 }
    })

    const proMax = buildReasoningProviderOptions({
      modelId: 'gemini-2.5-pro',
      providerType: 'gemini',
      effort: 'max'
    })
    expect(proMax?.google).toMatchObject({
      thinkingConfig: { includeThoughts: true, thinkingBudget: 31999 }
    })
  })

  it('keeps claude 4.6 on adaptive effort without integer budget', () => {
    const built = buildReasoningProviderOptions({
      modelId: 'claude-sonnet-4-6',
      providerType: 'anthropic',
      effort: 'high'
    })
    expect(built?.anthropic).toMatchObject({
      thinking: { type: 'adaptive' },
      effort: 'high'
    })
    expect(
      (built?.anthropic as { thinking?: { budgetTokens?: number } } | undefined)?.thinking
        ?.budgetTokens
    ).toBeUndefined()
  })

  it('builds adaptive thinking for claude 5.5 models without budgetTokens', () => {
    for (const modelId of [
      'claude-5-5-sonnet',
      'claude-5.5-sonnet',
      'claude-sonnet-5.5',
      'claude-5.5',
      'claude-5-5-haiku',
      'claude-5-5-opus'
    ]) {
      const built = buildReasoningProviderOptions({
        modelId,
        providerType: 'anthropic',
        effort: 'xhigh'
      })
      expect(built?.anthropic).toMatchObject({
        thinking: { type: 'adaptive', display: 'summarized' },
        effort: 'xhigh'
      })
      expect(
        (built?.anthropic as { thinking?: { budgetTokens?: number } } | undefined)?.thinking
          ?.budgetTokens
      ).toBeUndefined()
    }
  })

  it('passes deepseek-v4 max via openaiCompatible providerOptions', () => {
    expect(
      resolveReasoningApiShape({
        modelId: 'deepseek-v4-flash',
        providerType: 'deepseek',
        baseUrl: 'https://api.deepseek.com'
      })
    ).toBe('chat')

    const built = buildReasoningProviderOptionsResult({
      modelId: 'deepseek-v4-flash',
      providerType: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      effort: 'max'
    })
    expect(built.openAiThinkingInject).toBeUndefined()
    expect(built.providerOptions).toEqual({
      openaiCompatible: { reasoningEffort: 'max' }
    })
  })

  it('passes deepseek-flash high via openaiCompatible providerOptions', () => {
    expect(
      resolveReasoningApiShape({
        modelId: 'deepseek-flash',
        providerType: 'deepseek',
        baseUrl: 'https://api.deepseek.com'
      })
    ).toBe('chat')

    const built = buildReasoningProviderOptionsResult({
      modelId: 'deepseek-flash',
      providerType: 'deepseek',
      effort: 'high'
    })
    expect(built.providerOptions).toEqual({
      openaiCompatible: { reasoningEffort: 'high' }
    })
  })

  it('passes deepseek-v4 high via openaiCompatible providerOptions', () => {
    const built = buildReasoningProviderOptionsResult({
      modelId: 'deepseek-v4-flash',
      providerType: 'deepseek',
      effort: 'high'
    })
    expect(built.openAiThinkingInject).toBeUndefined()
    expect(built.providerOptions).toEqual({
      openaiCompatible: { reasoningEffort: 'high' }
    })
  })

  it('never passes openai.reasoningEffort providerOptions on chat path', () => {
    const built = buildReasoningProviderOptionsResult({
      modelId: 'gpt-5',
      providerType: 'siliconflow',
      effort: 'medium'
    })
    expect(built.providerOptions).toEqual({
      openaiCompatible: { reasoningEffort: 'medium' }
    })
    expect(built.providerOptions?.openai).toBeUndefined()
  })

  it('routes grok-3-mini to openaiCompatible providerOptions', () => {
    expect(resolveReasoningApiShape({ modelId: 'grok-3-mini', providerType: 'grok' })).toBe('chat')
    const built = buildReasoningProviderOptionsResult({
      modelId: 'grok-3-mini',
      providerType: 'grok',
      effort: 'high'
    })
    expect(built.providerOptions).toEqual({
      openaiCompatible: { reasoningEffort: 'high' }
    })
  })

  it('forces chat for openai-style models on non-official base URL unless providerType is openai-responses', () => {
    expect(
      resolveReasoningApiShape({
        modelId: 'gpt-5',
        providerType: 'openai',
        baseUrl: 'https://opencode.example/v1'
      })
    ).toBe('chat')

    expect(
      resolveReasoningApiShape({
        modelId: 'gpt-6-luna',
        providerType: 'openai-responses',
        baseUrl: 'https://relay.example.com/v1'
      })
    ).toBe('responses')

    expect(
      resolveReasoningApiShape({
        modelId: 'gpt-4o',
        providerType: 'openai-responses',
        baseUrl: 'https://relay.example.com/v1'
      })
    ).toBe('none')

    expect(
      resolveReasoningApiShape({
        modelId: 'gpt-6-luna',
        providerType: 'openai-chat',
        baseUrl: 'https://api.openai.com/v1'
      })
    ).toBe('chat')

    const relayResponsesWithTools = buildReasoningProviderOptionsResult({
      modelId: 'gpt-6-luna',
      providerType: 'openai-responses',
      baseUrl: 'https://relay.example.com/v1',
      effort: 'high',
      hasTools: true
    })
    expect(relayResponsesWithTools.providerOptions?.openai).toMatchObject({
      reasoningEffort: 'high',
      reasoningSummary: 'auto',
      include: ['reasoning.encrypted_content'],
      store: false
    })
  })

  it('uses minimax-m3 thinking type inject on chat', () => {
    const built = buildReasoningProviderOptionsResult({
      modelId: 'minimax-m3',
      providerType: 'minimax',
      effort: 'high'
    })
    expect(built.openAiThinkingInject).toEqual({ thinkingType: 'adaptive', reasoningSplit: true })
  })

  it('pairs Volcengine Ark thinking.type with reasoning_effort for Doubao Seed models', () => {
    expect(
      resolveReasoningApiShape({
        modelId: 'doubao-seed-character-260628',
        providerType: 'doubao',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3'
      })
    ).toBe('chat')

    // Default (auto -> medium) 及各开启档位必须显式配对 thinking.type=enabled，防止服务端默认 disabled 报 Invalid combination
    const autoBuilt = buildReasoningProviderOptionsResult({
      modelId: 'doubao-seed-character-260628',
      providerType: 'doubao',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      effort: 'auto'
    })
    expect(autoBuilt.providerOptions).toBeUndefined()
    expect(autoBuilt.openAiThinkingInject).toEqual({
      thinkingType: 'enabled',
      reasoningEffort: 'medium'
    })

    const enabledBody: Record<string, unknown> = { model: 'doubao-seed-character-260628' }
    applyOpenAiThinkingBodyInject(enabledBody, autoBuilt.openAiThinkingInject)
    expect(enabledBody).toEqual({
      model: 'doubao-seed-character-260628',
      thinking: { type: 'enabled' },
      reasoning_effort: 'medium'
    })

    for (const effort of ['low', 'medium', 'high'] as const) {
      const built = buildReasoningProviderOptionsResult({
        modelId: 'doubao-seed-2-1-pro-260915',
        providerType: 'doubao',
        effort
      })
      expect(built.providerOptions).toBeUndefined()
      expect(built.openAiThinkingInject).toEqual({
        thinkingType: 'enabled',
        reasoningEffort: effort
      })
    }

    // minimal / none / small 探活统一发 thinking.type=disabled + reasoning_effort=minimal（避免 none 被拒）
    for (const params of [
      {
        modelId: 'doubao-seed-character-260628',
        providerType: 'doubao',
        effort: 'minimal' as const
      },
      { modelId: 'doubao-seed-character-260628', providerType: 'doubao', effort: 'none' as const },
      { modelId: 'doubao-seed-character-260628', providerType: 'doubao', small: true }
    ]) {
      const built = buildReasoningProviderOptionsResult(params)
      expect(built.providerOptions).toBeUndefined()
      expect(built.openAiThinkingInject).toEqual({
        thinkingType: 'disabled',
        reasoningEffort: 'minimal'
      })
      const body: Record<string, unknown> = { model: params.modelId }
      applyOpenAiThinkingBodyInject(body, built.openAiThinkingInject)
      expect(body).toEqual({
        model: params.modelId,
        thinking: { type: 'disabled' },
        reasoning_effort: 'minimal'
      })
    }

    // 通过自定义中转调用 doubao-seed-* 同样保持成对注入
    const customRelay = buildReasoningProviderOptionsResult({
      modelId: 'doubao-seed-character-260628',
      providerType: 'custom',
      baseUrl: 'https://relay.example.com/v1',
      effort: 'high'
    })
    expect(customRelay.openAiThinkingInject).toEqual({
      thinkingType: 'enabled',
      reasoningEffort: 'high'
    })

    // OpenRouter / Vercel 网关的 seed 模型不误注入火山方舟专有 thinking 字段
    const openRouter = buildReasoningProviderOptionsResult({
      modelId: 'bytedance-seed/seed-2.0-lite',
      providerType: 'openrouter',
      effort: 'medium'
    })
    expect(openRouter.openAiThinkingInject).toEqual({ openRouterReasoning: { effort: 'medium' } })

    const vercel = buildReasoningProviderOptionsResult({
      modelId: 'bytedance/seed-2.1-turbo',
      providerType: 'vercel',
      effort: 'medium'
    })
    expect(vercel.openAiThinkingInject).toBeUndefined()
    expect(vercel.providerOptions).toEqual({ openaiCompatible: { reasoningEffort: 'medium' } })
  })
})
