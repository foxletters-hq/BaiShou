import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProviderType, type AIProviderConfig } from '@baishou/shared'

const hookSlots: unknown[] = []
let slotCursor = 0
const pendingEffects: Array<{ deps?: readonly unknown[]; fn: () => void | (() => void) }> = []

function depsChanged(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined) {
  if (!prev || !next || prev.length !== next.length) return true
  return next.some((item, i) => !Object.is(item, prev[i]))
}

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useRef: (initial: unknown) => {
      const idx = slotCursor++
      if (!(idx in hookSlots)) {
        hookSlots[idx] = { current: initial }
      }
      return hookSlots[idx]
    },
    useState: (initial: unknown) => {
      const idx = slotCursor++
      if (!(idx in hookSlots)) {
        hookSlots[idx] = typeof initial === 'function' ? (initial as () => unknown)() : initial
      }
      const setState = (next: unknown) => {
        hookSlots[idx] =
          typeof next === 'function' ? (next as (prev: unknown) => unknown)(hookSlots[idx]) : next
      }
      return [hookSlots[idx], setState]
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useMemo: <T>(factory: () => T) => factory(),
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = slotCursor++
      const prevDeps = hookSlots[idx] as readonly unknown[] | undefined
      if (!(idx in hookSlots) || depsChanged(prevDeps, deps)) {
        hookSlots[idx] = deps
        pendingEffects.push({ deps, fn })
      }
    }
  }
})

const {
  dismissKeyboardMock,
  showSuccessMock,
  showErrorMock,
  showWarningMock,
  chooseDialogMock,
  testConnectionMock,
  settingsStore,
  settingsSetMock,
  settingsGetMock,
  settingsGetGlobalMock
} = vi.hoisted(() => {
  const store = new Map<string, unknown>()
  const setMock = vi.fn(async (key: string, val: unknown) => {
    store.set(key, val)
  })
  const getMock = vi.fn(async (key: string): Promise<unknown> => store.get(key) ?? null)
  const getGlobalMock = vi.fn(async (key: string): Promise<unknown> => store.get(key) ?? null)
  return {
    dismissKeyboardMock: vi.fn(),
    showSuccessMock: vi.fn(),
    showErrorMock: vi.fn(),
    showWarningMock: vi.fn(),
    chooseDialogMock: vi.fn(),
    testConnectionMock: vi.fn(),
    settingsStore: store,
    settingsSetMock: setMock,
    settingsGetMock: getMock,
    settingsGetGlobalMock: getGlobalMock
  }
})

vi.mock('react-native', () => ({
  Keyboard: {
    dismiss: dismissKeyboardMock,
    addListener: () => ({ remove: () => undefined })
  }
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, fallbackOrOpts?: string | Record<string, unknown>) => {
        if (typeof fallbackOrOpts === 'string') return fallbackOrOpts
        if (fallbackOrOpts && typeof fallbackOrOpts === 'object' && 'e' in fallbackOrOpts) {
          return `${key}:${String(fallbackOrOpts.e)}`
        }
        return key
      }
    })
  }
})

vi.mock('@baishou/ui/native', () => ({
  useNativeToast: () => ({
    showSuccess: showSuccessMock,
    showError: showErrorMock,
    showWarning: showWarningMock,
    showInfo: vi.fn(),
    showToast: vi.fn()
  }),
  useDialog: () => ({
    choose: chooseDialogMock,
    confirm: vi.fn(),
    prompt: vi.fn(),
    alert: vi.fn(),
    closeAll: vi.fn()
  }),
  ProviderBrandIcon: () => null
}))

vi.mock('../../../../providers/BaishouProvider', () => ({
  useBaishou: () => ({
    dbReady: true,
    services: {
      settingsManager: {
        get: settingsGetMock,
        getGlobal: settingsGetGlobalMock,
        set: settingsSetMock,
        pruneInvalidVaultModelOverrides: vi.fn(async () => false)
      }
    }
  })
}))

vi.mock('../../utils/provider-settings', async () => {
  const actual = await vi.importActual<typeof import('../../utils/provider-settings')>(
    '../../utils/provider-settings'
  )
  return {
    ...actual,
    testProviderConnectionViaRegistry: testConnectionMock
  }
})

import { useAIProviderConfigForm } from '../useAIProviderConfigForm'

function RenderFormHook(input: Parameters<typeof useAIProviderConfigForm>[0]) {
  return useAIProviderConfigForm(input)
}

function renderFormHook(input: Parameters<typeof useAIProviderConfigForm>[0]) {
  slotCursor = 0
  const out = RenderFormHook(input)
  while (pendingEffects.length > 0) {
    pendingEffects.shift()!.fn()
  }
  return out
}

const here = dirname(fileURLToPath(import.meta.url))
const mobileRoot = join(here, '..', '..', '..', '..', '..')

describe('useAIProviderConfigForm first-tap connection test & global.css Toast source', () => {
  beforeEach(() => {
    hookSlots.length = 0
    pendingEffects.length = 0
    slotCursor = 0
    settingsStore.clear()
    vi.clearAllMocks()
  })

  it('scans workspace root heroui-native/lib in global.css so Android Toast InsetsContainer keeps inset-0', () => {
    const globalCss = readFileSync(join(mobileRoot, 'global.css'), 'utf8')
    expect(globalCss).toContain("@source '../../node_modules/heroui-native/lib';")
  })

  it('dismisses keyboard, normalizes unblurred baseUrl, persists latest draft, and shows toast on the very first test tap', async () => {
    testConnectionMock.mockResolvedValueOnce(undefined)

    let latestSaved: AIProviderConfig[] = [
      {
        id: 'gemini',
        name: 'Gemini',
        type: ProviderType.Gemini,
        apiKey: '',
        baseUrl: '',
        models: ['gemini-2.5-flash'],
        enabledModels: ['gemini-2.5-flash'],
        defaultDialogueModel: 'gemini-2.5-flash',
        defaultNamingModel: '',
        isEnabled: true,
        isSystem: true,
        sortOrder: 0
      }
    ]
    settingsStore.set('ai_providers', latestSaved)

    const render = () =>
      renderFormHook({
        providerId: 'gemini',
        savedProviders: latestSaved,
        onProvidersChange: (next) => {
          latestSaved = next
        }
      })

    let form = render()
    // 同步首轮 useEffect 设置的初始本地草稿
    form = render()

    // 模拟用户在输入框刚填完 API 地址与 API Key，尚未触发 blur / 收起软键盘即直接点击「测试连接」
    form.setLocalBaseUrl('https://generativelanguage.googleapis.com/')
    form.setLocalApiKey('sk-test-placeholder-key')
    form = render()

    await form.handleTestConnection()
    form = render()

    expect(dismissKeyboardMock).toHaveBeenCalledTimes(1)
    expect(testConnectionMock).toHaveBeenCalledTimes(1)
    expect(testConnectionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'gemini',
        apiKey: 'sk-test-placeholder-key',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta'
      }),
      'sk-test-placeholder-key',
      'https://generativelanguage.googleapis.com/v1beta',
      'gemini-2.5-flash'
    )
    expect(showSuccessMock).toHaveBeenCalledTimes(1)
    expect(showSuccessMock).toHaveBeenCalledWith('ai_config.test_connection_success')
    expect(form.isTesting).toBe(false)
  })

  it('surfaces error toast on the first test tap when multiple models require dialog.choose', async () => {
    chooseDialogMock.mockResolvedValueOnce('gpt-4o-mini')
    testConnectionMock.mockRejectedValueOnce(new Error('HTTP 401 Unauthorized'))

    const savedProviders: AIProviderConfig[] = [
      {
        id: 'openai',
        name: 'OpenAI',
        type: ProviderType.OpenAI,
        apiKey: '',
        baseUrl: 'https://api.example.com/v1',
        models: ['gpt-4o', 'gpt-4o-mini'],
        enabledModels: ['gpt-4o', 'gpt-4o-mini'],
        defaultDialogueModel: 'gpt-4o',
        defaultNamingModel: '',
        isEnabled: true,
        isSystem: true,
        sortOrder: 0
      }
    ]
    settingsStore.set('ai_providers', savedProviders)

    const render = () =>
      renderFormHook({
        providerId: 'openai',
        savedProviders,
        onProvidersChange: vi.fn()
      })

    let form = render()
    form = render()

    form.setLocalApiKey('sk-invalid-placeholder')
    form = render()

    await form.handleTestConnection()
    form = render()

    expect(dismissKeyboardMock).toHaveBeenCalled()
    expect(chooseDialogMock).toHaveBeenCalledTimes(1)
    expect(testConnectionMock).toHaveBeenCalledTimes(1)
    expect(showErrorMock).toHaveBeenCalledTimes(1)
    expect(showErrorMock).toHaveBeenCalledWith(
      'ai_config.test_connection_failed:HTTP 401 Unauthorized'
    )
    expect(form.isTesting).toBe(false)
  })

  it('resets models, enabled state, and prunes global models when resetting config then saving', async () => {
    let latestSaved: AIProviderConfig[] = [
      {
        id: 'openai',
        name: 'OpenAI',
        type: ProviderType.OpenAI,
        apiKey: 'sk-test-placeholder',
        baseUrl: 'https://proxy.example.com/v1',
        models: ['gpt-4o', 'gpt-4o-mini'],
        enabledModels: ['gpt-4o'],
        defaultDialogueModel: 'gpt-4o',
        defaultNamingModel: 'gpt-4o-mini',
        isEnabled: true,
        isSystem: true,
        sortOrder: 0
      }
    ]
    settingsStore.set('ai_providers', latestSaved)

    settingsGetGlobalMock.mockResolvedValueOnce({
      globalDialogueProviderId: 'openai',
      globalDialogueModelId: 'gpt-4o',
      globalNamingProviderId: 'openai',
      globalNamingModelId: 'gpt-4o-mini',
      globalSummaryProviderId: '',
      globalSummaryModelId: '',
      globalEmbeddingProviderId: '',
      globalEmbeddingModelId: ''
    })

    const render = () =>
      renderFormHook({
        providerId: 'openai',
        providerMeta: {
          id: 'openai',
          name: 'OpenAI',
          defaultBase: 'https://api.openai.com/v1',
          isSystem: true,
          sortOrder: 0,
          isEnabled: true
        },
        savedProviders: latestSaved,
        onProvidersChange: (next) => {
          latestSaved = next
        }
      })

    let form = render()
    form = render()
    expect(form.localApiKey).toBe('sk-test-placeholder')

    form.handleResetConfig()
    form = render()
    expect(form.localApiKey).toBe('')
    expect(form.localBaseUrl).toBe('https://api.openai.com/v1')

    await form.handleSaveConfig()
    form = render()

    expect(latestSaved[0]).toMatchObject({
      id: 'openai',
      apiKey: '',
      baseUrl: 'https://api.openai.com/v1',
      isEnabled: false,
      models: [],
      enabledModels: [],
      defaultDialogueModel: '',
      defaultNamingModel: ''
    })
    expect(settingsSetMock).toHaveBeenCalledWith(
      'global_models',
      expect.objectContaining({
        globalDialogueProviderId: '',
        globalDialogueModelId: '',
        globalNamingProviderId: '',
        globalNamingModelId: ''
      })
    )
  })

  it('disables cloud provider when manually clearing apiKey without wiping models, and clears pendingReset when typing non-empty key', async () => {
    let latestSaved: AIProviderConfig[] = [
      {
        id: 'openai',
        name: 'OpenAI',
        type: ProviderType.OpenAI,
        apiKey: 'sk-test-placeholder',
        baseUrl: 'https://api.openai.com/v1',
        models: ['gpt-4o'],
        enabledModels: ['gpt-4o'],
        defaultDialogueModel: 'gpt-4o',
        defaultNamingModel: '',
        isEnabled: true,
        isSystem: true,
        sortOrder: 0
      }
    ]
    settingsStore.set('ai_providers', latestSaved)

    const render = () =>
      renderFormHook({
        providerId: 'openai',
        savedProviders: latestSaved,
        onProvidersChange: (next) => {
          latestSaved = next
        }
      })

    let form = render()
    form = render()

    // 点击恢复默认后又手动输入新密钥，应取消待重置标记，保留原有模型列表
    form.handleResetConfig()
    form = render()
    form.setLocalApiKey('sk-replaced-placeholder')
    form = render()

    await form.handleSaveConfig()
    form = render()
    expect(latestSaved[0]).toMatchObject({
      apiKey: 'sk-replaced-placeholder',
      isEnabled: true,
      models: ['gpt-4o'],
      enabledModels: ['gpt-4o']
    })

    // 仅手动清空密钥并保存：关闭启用态、清空密钥，但不清空已拉取的模型列表
    form.setLocalApiKey('   ')
    form = render()

    await form.handleSaveConfig()
    form = render()
    expect(latestSaved[0]).toMatchObject({
      apiKey: '',
      isEnabled: false,
      models: ['gpt-4o'],
      enabledModels: ['gpt-4o']
    })
  })

  it('keeps sortedDisplayModels order stable when toggling a model switch until provider switches', async () => {
    let latestSaved: AIProviderConfig[] = [
      {
        id: 'openai',
        name: 'OpenAI',
        type: ProviderType.OpenAI,
        apiKey: 'sk-test-placeholder',
        baseUrl: 'https://api.openai.com/v1',
        models: ['alpha-model', 'beta-model', 'zeta-model'],
        enabledModels: ['beta-model'],
        defaultDialogueModel: 'beta-model',
        defaultNamingModel: '',
        isEnabled: true,
        isSystem: true,
        sortOrder: 0
      },
      {
        id: 'deepseek',
        name: 'DeepSeek',
        type: ProviderType.DeepSeek,
        apiKey: 'sk-ds-placeholder',
        baseUrl: 'https://api.deepseek.com',
        models: ['deepseek-chat'],
        enabledModels: ['deepseek-chat'],
        defaultDialogueModel: 'deepseek-chat',
        defaultNamingModel: '',
        isEnabled: true,
        isSystem: true,
        sortOrder: 1
      }
    ]
    settingsStore.set('ai_providers', latestSaved)

    let currentProviderId = 'openai'
    const render = () =>
      renderFormHook({
        providerId: currentProviderId,
        savedProviders: latestSaved,
        onProvidersChange: (next) => {
          latestSaved = next
        }
      })

    let form = render()
    expect(form.sortedDisplayModels).toEqual(['beta-model', 'alpha-model', 'zeta-model'])

    await form.toggleModelEnabled('zeta-model', true)
    form = render()

    // 启用态已立即持久化，但当前列表顺序保持原位不跳到最上方
    expect(form.activeConfig.enabledModels).toEqual(['beta-model', 'zeta-model'])
    expect(form.sortedDisplayModels).toEqual(['beta-model', 'alpha-model', 'zeta-model'])

    // 切换到其它供应商再切回后，新启用模型按规则排在前面
    currentProviderId = 'deepseek'
    form = render()
    currentProviderId = 'openai'
    form = render()
    expect(form.sortedDisplayModels).toEqual(['beta-model', 'zeta-model', 'alpha-model'])

    await form.handleToggleResponsesProtocol(false)
    form = render()
    expect(form.activeConfig.type).toBe(ProviderType.OpenAIChat)

    await form.handleToggleResponsesProtocol(true)
    form = render()
    expect(form.activeConfig.type).toBe(ProviderType.OpenAIResponses)
  })
})
