import { describe, it, expect, vi } from 'vitest'
import { SystemPromptBuilder } from '../agent/system-prompt.builder'
import { formatHostTimezoneOffset, MESSAGE_CONTENT_TAG, MESSAGE_TIME_TAG } from '@baishou/shared'

function sectionOrder(prompt: string, tags: string[]): number[] {
  return tags.map((tag) => prompt.indexOf(`<${tag}>`))
}

describe('SystemPromptBuilder', () => {
  it('emits layered sections with output_protocol and context_encoding', () => {
    const prompt = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: {},
      customPersona: 'You are a test persona.'
    })

    expect(prompt).toContain('<assistant_persona>')
    expect(prompt).toContain('<output_protocol>')
    expect(prompt).toContain('<runtime_context>')
    expect(prompt).toContain('<context_encoding>')
    expect(prompt).not.toContain('[System Current Date / Time]')
    expect(prompt).not.toContain('<system_time>')
    expect(prompt).toContain(`[Host timezone]: ${formatHostTimezoneOffset()}`)
    expect(prompt).toContain(`<${MESSAGE_TIME_TAG}>`)
    expect(prompt).toContain(`<${MESSAGE_CONTENT_TAG}>`)
    expect(prompt).not.toContain('Host metadata. Same order')
    expect(prompt).toContain('[Forbidden in user-visible text]')
    expect(prompt).toContain('<reply>')
    expect(prompt).toContain('<response>')
    expect(prompt).toContain('plain natural language only')
    expect(prompt).not.toContain('<system_context>')

    const order = sectionOrder(prompt, [
      'assistant_persona',
      'output_protocol',
      'context_encoding',
      'assistant_capabilities',
      'available_tools',
      'runtime_context'
    ])
    for (let i = 1; i < order.length; i++) {
      expect(order[i]).toBeGreaterThan(order[i - 1]!)
    }
  })

  it('omits context_encoding and system time when injectCurrentTime is false', () => {
    const prompt = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: {},
      injectCurrentTime: false
    })

    expect(prompt).toContain('<runtime_context>')
    expect(prompt).not.toContain('[System Current Date / Time]')
    expect(prompt).not.toContain('[Host timezone]')
    expect(prompt).not.toContain('<context_encoding>')
    expect(prompt).not.toContain('[Historical messages]')
    expect(prompt).toContain('**current_time** tool')
    expect(prompt).toContain('[Current Vault / Workspace]: Personal')
    expect(prompt).toContain('<output_protocol>')
  })

  it('localizes web-search-disabled copy from locale instead of hardcoding Chinese', () => {
    const zhPrompt = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: { diary_read: { description: 'Read diary' } },
      locale: 'zh'
    })
    expect(zhPrompt).toContain('reply with exactly:')
    expect(zhPrompt).toContain('您还未启用网络搜索，请在工具栏开启后重试。')
    expect(zhPrompt).not.toContain('reply in Chinese')

    const enPrompt = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: { diary_read: { description: 'Read diary' } },
      locale: 'en'
    })
    expect(enPrompt).toContain('Web search not enabled. Please enable it in the toolbar.')
    expect(enPrompt).not.toContain('您还未启用网络搜索')
  })

  it('injects tool usage guidelines when diary tools are available', () => {
    const prompt = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: {
        diary_search: { description: 'Search diary' },
        vector_search: { description: 'Vector search' },
        diary_read: { description: 'Read diary' },
        diary_edit: { description: 'Edit diary' }
      }
    })

    expect(prompt).toContain('<tool_usage_guidelines>')
    expect(prompt).toContain('查事实，禁止装懂')
    expect(prompt).toContain('编辑日记前先读取')
    expect(prompt).not.toContain('会被系统拒绝')
    expect(prompt).not.toContain('All tools are optional')
  })

  it('documents work partner with stable enum and localized label', () => {
    const prompt = SystemPromptBuilder.build({
      vaultName: 'Personal',
      assistantKind: 'work',
      locale: 'en',
      tools: {
        web_search: { description: 'Web search' },
        current_time: { description: 'Current time' }
      }
    })

    expect(prompt).toContain('Partner type: work (Work).')
    expect(prompt).toContain('[Partner type]: work')
    expect(prompt).not.toContain('工作伙伴')
    expect(prompt).not.toContain('<tool_usage_guidelines>')
    expect(prompt).not.toContain('查事实，禁止装懂')
  })

  it('documents companion partner with diary guidelines', () => {
    const prompt = SystemPromptBuilder.build({
      vaultName: 'Personal',
      assistantKind: 'companion',
      locale: 'en',
      tools: {
        diary_search: { description: 'Search diary' },
        diary_read: { description: 'Read diary' }
      }
    })

    expect(prompt).toContain('Partner type: companion (Companion).')
    expect(prompt).toContain('[Partner type]: companion')
    expect(prompt).not.toContain('亲密伙伴')
    expect(prompt).toContain('<tool_usage_guidelines>')
  })

  it('places user_identity after context_encoding and volatile sections at the very end', () => {
    const prompt = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: {},
      userProfileBlock: 'Name: Alice',
      skillsInstruction: {
        catalog: ['- alpha: desc'],
        deltas: ['New skills:', '- beta: desc']
      }
    })

    const order = sectionOrder(prompt, [
      'output_protocol',
      'context_encoding',
      'user_identity',
      'assistant_capabilities',
      'available_tools',
      'runtime_context',
      'skills_catalog',
      'skills_catalog_update'
    ])
    for (let i = 1; i < order.length; i++) {
      expect(order[i]).toBeGreaterThan(order[i - 1]!)
    }
    expect(prompt).toContain('Name: Alice')
  })

  it('keeps top-level system prompt identical across minutes on the same calendar day', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 7, 22, 10, 1, 0))
    const morning = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: {}
    })
    vi.setSystemTime(new Date(2026, 7, 22, 23, 59, 0))
    const evening = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: {}
    })
    vi.useRealTimers()

    expect(morning).toBe(evening)
    expect(morning).toContain('[Host timezone]: UTC')
    expect(morning).not.toContain('[System Current Date / Time]')
    expect(morning).not.toMatch(/\d{2}:\d{2}:\d{2}/)
  })

  it('injects skills_catalog when provided', () => {
    const prompt = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: {},
      skillsCatalog: [{ name: 'summarize', description: 'Summarize text' }]
    })
    expect(prompt).toContain('<skills_catalog>')
    expect(prompt).toContain('summarize: Summarize text')
    expect(prompt).toContain('skill_read')
  })

  it('prefers a frozen skills instruction baseline and appends deltas separately', () => {
    const prompt = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: {},
      skillsInstruction: {
        catalog: ['- alpha: 旧描述'],
        deltas: ['The available skills have changed.', 'New skills:', '- beta: 新技能']
      }
    })
    expect(prompt).toContain('<skills_catalog>')
    expect(prompt).toContain('- alpha: 旧描述')
    expect(prompt).toContain('<skills_catalog_update>')
    expect(prompt).toContain('- beta: 新技能')
  })

  it('does not repeat the enabled tool ID list or mutable tool count in available_tools', () => {
    const promptTwoTools = SystemPromptBuilder.build({
      vaultName: 'Personal',
      assistantKind: 'companion',
      tools: {
        diary_read: { description: 'Very long multi-paragraph diary_read description' },
        mcp_call: { description: 'Invoke a tool on a connected external MCP server.' }
      }
    })
    const promptThreeTools = SystemPromptBuilder.build({
      vaultName: 'Personal',
      assistantKind: 'companion',
      tools: {
        diary_read: { description: 'Very long multi-paragraph diary_read description' },
        mcp_call: { description: 'Invoke a tool on a connected external MCP server.' },
        emoji_send: { description: 'Send a sticker.' }
      }
    })
    expect(promptTwoTools).toContain('<available_tools>')
    expect(promptTwoTools).toContain('Tools are enabled for this session.')
    expect(promptTwoTools).not.toContain('2 tools are enabled for this session')
    expect(promptTwoTools).not.toContain('Enabled Tools: diary_read, mcp_call')
    expect(promptTwoTools).not.toContain('Very long multi-paragraph diary_read description')
    expect(promptTwoTools).toBe(promptThreeTools)
    expect(promptTwoTools).toContain('<tool_usage_guidelines>')
    expect(promptTwoTools).toContain('外部扩展工具（MCP）调用规范')
    expect(promptTwoTools).toContain('mcp_call')
  })

  it('omits skill_read usage guideline when skills_catalog is absent', () => {
    const withoutCatalog = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: {
        skill_read: { description: 'Read skill' }
      }
    })
    expect(withoutCatalog).not.toContain('选用技能时先读正文')

    const withCatalog = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: {
        skill_read: { description: 'Read skill' }
      },
      skillsCatalog: [{ name: 'test-skill', description: 'Test' }]
    })
    expect(withCatalog).toContain('选用技能时先读正文')
  })

  it('filters out built-in placeholder customGuidelines', () => {
    const promptWithPlaceholder = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: {},
      customGuidelines: '可在设置中补充其他行为准则；日记查阅与编辑规范已由系统内置。'
    })
    expect(promptWithPlaceholder).not.toContain('<behavior_guidelines>')

    const promptWithCustom = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: {},
      customGuidelines: '回答尽量精炼。'
    })
    expect(promptWithCustom).toContain('<behavior_guidelines>')
    expect(promptWithCustom).toContain('回答尽量精炼。')
  })
})
