import React from 'react'
import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ProviderType, type AIProviderConfig } from '@baishou/shared'

let capturedSessionMenuProviders: Array<{
  id: string
  name: string
  type: string
  models: string[]
  enabledModels: string[]
}> = []

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useOutletContext: () => ({ onAssistantSwitched: vi.fn() })
}))

vi.mock('@baishou/ui', () => ({
  AssistantPickerSheet: () => null,
  ShortcutManagerDialog: () => null,
  RecallDialog: () => null,
  AgentToolsDialog: () => null,
  toast: { showSuccess: vi.fn(), showError: vi.fn() },
  SessionModelMenu: (props: { providers: typeof capturedSessionMenuProviders }) => {
    capturedSessionMenuProviders = props.providers
    return <div data-testid="session-model-menu" />
  }
}))

vi.mock('../AssistantCreateModal', () => ({
  AssistantCreateModal: () => null
}))

vi.mock('../../../../hooks/useSharedMemoryCopyPreview', () => ({
  useSharedMemoryCopyPreview: () => ({ preview: null, loading: false })
}))

vi.mock('../../../../hooks/usePersistedSharedMemoryCopyPrefix', () => ({
  usePersistedSharedMemoryCopyPrefix: () => ({ copyPrefix: '', setCopyPrefix: vi.fn() })
}))

import { AgentDialogs } from '../AgentDialogs'

function mkProvider(
  partial: Partial<AIProviderConfig> & Pick<AIProviderConfig, 'id'>
): AIProviderConfig {
  return {
    name: partial.id,
    type: ProviderType.OpenAI,
    apiKey: 'sk-test',
    baseUrl: '',
    models: [],
    enabledModels: [],
    defaultDialogueModel: '',
    defaultNamingModel: '',
    isEnabled: true,
    isSystem: false,
    sortOrder: 0,
    ...partial
  }
}

function buildBaseProps(providers: AIProviderConfig[]) {
  return {
    t: (_k: string, fallback?: string) => fallback ?? '',
    i18n: { language: 'zh' },
    showAssistantPicker: false,
    setShowAssistantPicker: vi.fn(),
    showShortcutManager: false,
    setShowShortcutManager: vi.fn(),
    showRecallSheet: false,
    setShowRecallSheet: vi.fn(),
    showModelSwitcher: true,
    setShowModelSwitcher: vi.fn(),
    showToolManager: false,
    setShowToolManager: vi.fn(),
    recallLookbackMonths: 3,
    setRecallLookbackMonths: vi.fn(),
    model: {
      currentProviderId: 'openai',
      currentModelId: 'gpt-4o',
      setCurrentProviderId: vi.fn(),
      setCurrentModelId: vi.fn(),
      selectDialogueModel: vi.fn(async () => undefined),
      userManuallySetModelRef: { current: false }
    },
    assistants: [],
    fetchAssistants: vi.fn(async () => undefined),
    shortcuts: [],
    addShortcut: vi.fn(async () => undefined),
    updateShortcut: vi.fn(async () => undefined),
    removeShortcut: vi.fn(async () => undefined),
    recall: {
      recallItems: [],
      isSearchingRecall: false,
      handleRecallSearch: vi.fn(),
      recallSearchMode: 'semantic' as const,
      toggleRecallSearchMode: vi.fn()
    },
    toolConfig: {},
    currentAssistant: { id: 'latte' },
    providers,
    inputBarRef: { current: null },
    reasoningEffort: 'auto' as const,
    onReasoningEffortChange: vi.fn()
  }
}

describe('AgentDialogs dialogue model switcher provider filtering', () => {
  it('hides disabled providers (e.g. turned off on mobile and synced via Official Cloud) and empty-enabledModels providers', () => {
    capturedSessionMenuProviders = []
    const initialProviders = [
      mkProvider({
        id: 'openai',
        name: 'OpenAI',
        isEnabled: true,
        models: ['gpt-4o', 'text-embedding-3-small', 'tts-1'],
        enabledModels: ['gpt-4o', 'text-embedding-3-small', 'tts-1']
      }),
      mkProvider({
        id: 'deepseek',
        name: 'DeepSeek',
        isEnabled: false,
        models: ['deepseek-chat', 'deepseek-reasoner'],
        enabledModels: ['deepseek-chat']
      }),
      mkProvider({
        id: 'anthropic',
        name: 'Anthropic',
        isEnabled: true,
        models: ['claude-sonnet-4'],
        enabledModels: []
      })
    ]

    const { rerender } = render(<AgentDialogs {...buildBaseProps(initialProviders)} />)

    expect(capturedSessionMenuProviders).toEqual([
      {
        id: 'openai',
        name: 'OpenAI',
        type: ProviderType.OpenAI,
        models: ['gpt-4o'],
        enabledModels: ['gpt-4o']
      }
    ])

    // 模拟移动端关闭 openai 并走官方云同步刷新后，会话模型菜单立刻隐藏该供应商
    const afterSyncProviders = initialProviders.map((p) =>
      p.id === 'openai' ? { ...p, isEnabled: false } : p
    )
    rerender(<AgentDialogs {...buildBaseProps(afterSyncProviders)} />)

    expect(capturedSessionMenuProviders).toEqual([])
  })
})
