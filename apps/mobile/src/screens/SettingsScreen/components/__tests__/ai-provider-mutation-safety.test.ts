import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProviderType, type AIProviderConfig } from '@baishou/shared'

const hookSlots: unknown[] = []
let slotCursor = 0
const pendingEffects: Array<{ fn: () => void | (() => void) }> = []
const activeCleanups: Array<() => void> = []

function depsChanged(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined) {
  if (!prev || !next || prev.length !== next.length) return true
  return next.some((item, i) => !Object.is(item, prev[i]))
}

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    default: actual,
    useRef: (initial: unknown) => {
      const idx = slotCursor++
      if (!(idx in hookSlots)) hookSlots[idx] = { current: initial }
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
        pendingEffects.push({ fn })
      }
    }
  }
})

const {
  busListeners,
  routerPushMock,
  toastErrorMock,
  toastWarningMock,
  toastSuccessMock,
  confirmDialogMock,
  settingsStore,
  settingsGetMock,
  settingsGetGlobalMock,
  settingsSetMock,
  settingsSetWithoutFlushMock,
  scheduleFlushToDiskMock,
  pruneOverridesMock
} = vi.hoisted(() => {
  const listeners = new Set<
    (event: { domain: string; action: string; meta?: { key?: string } }) => void
  >()
  const store = new Map<string, unknown>()
  const emit = (event: { domain: string; action: string; meta?: { key?: string } }) => {
    for (const listener of listeners) listener(event)
  }
  return {
    busListeners: listeners,
    routerPushMock: vi.fn(),
    toastErrorMock: vi.fn(),
    toastWarningMock: vi.fn(),
    toastSuccessMock: vi.fn(),
    confirmDialogMock: vi.fn(async () => true),
    settingsStore: store,
    settingsGetMock: vi.fn(async (key: string) => {
      const val = store.get(key)
      return val === undefined ? null : structuredClone(val)
    }),
    settingsGetGlobalMock: vi.fn(async (key: string) => {
      const val = store.get(key)
      return val === undefined ? null : structuredClone(val)
    }),
    settingsSetMock: vi.fn(async (key: string, val: unknown) => {
      store.set(key, structuredClone(val))
      emit({ domain: 'settings', action: 'update', meta: { key } })
    }),
    settingsSetWithoutFlushMock: vi.fn(async (key: string, val: unknown) => {
      store.set(key, structuredClone(val))
    }),
    scheduleFlushToDiskMock: vi.fn(),
    pruneOverridesMock: vi.fn(async () => false)
  }
})

vi.mock('@baishou/core-mobile', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@baishou/core-mobile')>()
  return {
    ...actual,
    domainMutationBus: {
      subscribe: (
        listener: (event: { domain: string; action: string; meta?: { key?: string } }) => void
      ) => {
        busListeners.add(listener)
        return () => busListeners.delete(listener)
      }
    }
  }
})

vi.mock('expo-router', () => ({
  useRouter: () => ({ push: routerPushMock, back: vi.fn() }),
  useFocusEffect: (cb: () => void | (() => void)) => {
    const idx = slotCursor++
    if (!(idx in hookSlots)) {
      hookSlots[idx] = true
      pendingEffects.push({ fn: cb })
    }
  }
}))

vi.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  ScrollView: 'ScrollView',
  ActivityIndicator: 'ActivityIndicator',
  Keyboard: { dismiss: vi.fn() },
  StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 1 }
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, fallback?: string) => (typeof fallback === 'string' ? fallback : key)
    })
  }
})

vi.mock('@baishou/ui/native', () => ({
  useNativeTheme: () => ({
    colors: { primary: '#000', textSecondary: '#666', bgSurface: '#fff', borderSubtle: '#eee' }
  }),
  useNativeToast: () => ({
    showError: toastErrorMock,
    showWarning: toastWarningMock,
    showSuccess: toastSuccessMock,
    showInfo: vi.fn(),
    showToast: vi.fn()
  }),
  useDialog: () => ({
    confirm: confirmDialogMock,
    choose: vi.fn(),
    prompt: vi.fn(),
    alert: vi.fn(),
    closeAll: vi.fn()
  }),
  Input: 'Input',
  Button: 'Button',
  CardLinkAction: 'CardLinkAction',
  Modal: 'Modal',
  Select: 'Select',
  modalActionsStyle: {}
}))

vi.mock('../ProviderSortableList', () => ({
  ProviderSortableList: 'ProviderSortableList'
}))

vi.mock('../ProviderBrandIcon', () => ({
  ProviderBrandIcon: 'ProviderBrandIcon'
}))

vi.mock('../../../../providers/BaishouProvider', () => ({
  useBaishou: () => ({
    dbReady: true,
    services: {
      settingsManager: {
        get: settingsGetMock,
        getGlobal: settingsGetGlobalMock,
        set: settingsSetMock,
        setWithoutFlush: settingsSetWithoutFlushMock,
        scheduleFlushToDisk: scheduleFlushToDiskMock,
        pruneInvalidVaultModelOverrides: pruneOverridesMock
      }
    }
  })
}))

const { AIServicesSection } = await import('../AIServicesSection')
const { useAIProviderConfigForm } = await import('../useAIProviderConfigForm')
const { clearProviderSettingsCache, peekProviderSettingsCache } =
  await import('../../utils/provider-settings')

function emitBus(event: { domain: string; action: string; meta?: { key?: string } }) {
  for (const listener of [...busListeners]) listener(event)
}

function flushEffects() {
  while (pendingEffects.length > 0) {
    const cleanup = pendingEffects.shift()!.fn()
    if (typeof cleanup === 'function') activeCleanups.push(cleanup)
  }
}

function renderComponent<T>(renderFn: () => T): T {
  slotCursor = 0
  const out = renderFn()
  flushEffects()
  return out
}

function findElements(
  node: unknown,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  acc: Array<React.ReactElement<Record<string, unknown>>> = []
): Array<React.ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return acc
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, acc)
    return acc
  }
  const el = node as React.ReactElement<Record<string, unknown>>
  if ('type' in el && 'props' in el) {
    if (predicate(el)) acc.push(el)
    if (el.props?.children) findElements(el.props.children, predicate, acc)
    if (el.props?.ListFooterComponent) findElements(el.props.ListFooterComponent, predicate, acc)
  }
  return acc
}

function makeProvider(
  overrides: Partial<AIProviderConfig> & { id: string; name: string }
): AIProviderConfig {
  return {
    type: ProviderType.OpenAI,
    apiKey: '',
    baseUrl: 'https://example.com/v1',
    models: [],
    enabledModels: [],
    isEnabled: true,
    isSystem: false,
    sortOrder: 0,
    defaultDialogueModel: '',
    defaultNamingModel: '',
    ...overrides
  }
}

describe('mobile AI provider mutation safety against sync cache invalidation', () => {
  beforeEach(() => {
    while (activeCleanups.length > 0) {
      activeCleanups.pop()!()
    }
    hookSlots.length = 0
    pendingEffects.length = 0
    slotCursor = 0
    settingsStore.clear()
    clearProviderSettingsCache()
    vi.clearAllMocks()
  })

  it('AIServicesSection preserves all existing providers and API keys when adding a custom provider or reordering after sync.complete clears cache', async () => {
    const existing: AIProviderConfig[] = [
      makeProvider({
        id: 'doubao',
        name: '豆包 (火山引擎)',
        type: ProviderType.Doubao,
        apiKey: 'sk-doubao-secret',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        models: ['deepseek-v4-1-flash-economy-261017'],
        enabledModels: ['deepseek-v4-1-flash-economy-261017'],
        isSystem: true,
        sortOrder: 0
      }),
      makeProvider({
        id: 'deepseek',
        name: 'DeepSeek',
        type: ProviderType.DeepSeek,
        apiKey: 'sk-deepseek-secret',
        baseUrl: 'https://api.deepseek.com',
        models: ['deepseek-chat'],
        enabledModels: ['deepseek-chat'],
        isSystem: true,
        sortOrder: 1
      }),
      makeProvider({
        id: 'custom_old_ai',
        name: 'ai',
        type: ProviderType.OpenAI,
        apiKey: 'sk-custom-old',
        baseUrl: 'https://relay.example.com/v1',
        models: ['gemini-4-hydrogen'],
        enabledModels: ['gemini-4-hydrogen'],
        isSystem: false,
        sortOrder: 2
      })
    ]
    settingsStore.set('ai_providers', existing)

    // 1. 进入供应商管理页，完成首屏加载
    renderComponent(() => AIServicesSection({}))
    await vi.waitFor(() => {
      expect(peekProviderSettingsCache()?.length).toBe(3)
    })
    let tree = renderComponent(() => AIServicesSection({}))

    // 2. 模拟官方云后台增量同步完成：清除 UI 导航缓存（页面保持挂载不触发 focus）
    clearProviderSettingsCache()
    expect(peekProviderSettingsCache()).toBeNull()

    // 3. 在缓存为空状态下，填写并提交新增自定义供应商 "cs"
    const inputs = findElements(tree, (el) => el.type === 'Input')
    ;(inputs[0].props.onChangeText as (v: string) => void)('cs')
    tree = renderComponent(() => AIServicesSection({}))

    const buttons = findElements(tree, (el) => el.type === 'Button')
    const confirmBtn = buttons[buttons.length - 1]
    ;(confirmBtn.props.onPress as () => void)()

    await vi.waitFor(() => {
      expect(settingsSetMock).toHaveBeenCalledTimes(1)
    })

    const afterAdd = settingsStore.get('ai_providers') as AIProviderConfig[]
    expect(afterAdd.map((p) => p.id)).toEqual([
      'doubao',
      'deepseek',
      'custom_old_ai',
      expect.stringMatching(/^custom_/)
    ])
    expect(afterAdd.find((p) => p.id === 'doubao')?.apiKey).toBe('sk-doubao-secret')
    expect(afterAdd.find((p) => p.id === 'deepseek')?.apiKey).toBe('sk-deepseek-secret')
    expect(afterAdd.find((p) => p.id === 'custom_old_ai')?.apiKey).toBe('sk-custom-old')
    expect(afterAdd.find((p) => p.name === 'cs')?.isEnabled).toBe(true)
    expect(routerPushMock).toHaveBeenCalledWith(
      expect.stringMatching(/^\/settings\/ai-provider\/custom_/)
    )

    // 4. 再次清空缓存（模拟 sync.complete），然后触发拖拽排序
    tree = renderComponent(() => AIServicesSection({}))
    emitBus({ domain: 'sync', action: 'complete' })
    clearProviderSettingsCache()
    expect(peekProviderSettingsCache()).toBeNull()

    const sortable = findElements(tree, (el) => el.type === 'ProviderSortableList')[0]
    const items = sortable.props.items as Array<{
      id: string
      name: string
      defaultBase: string
      isSystem: boolean
      sortOrder: number
      isEnabled: boolean
    }>
    const reorderedItems = [items[1], items[0], ...items.slice(2)]
    ;(sortable.props.onReorder as (next: typeof items) => void)(reorderedItems)

    await vi.waitFor(() => {
      expect(scheduleFlushToDiskMock).toHaveBeenCalledTimes(1)
    })
    const afterReorder = settingsStore.get('ai_providers') as AIProviderConfig[]
    expect(afterReorder.find((p) => p.id === 'doubao')?.apiKey).toBe('sk-doubao-secret')
    expect(afterReorder.find((p) => p.id === 'doubao')?.isEnabled).toBe(true)
    expect(afterReorder.find((p) => p.id === 'deepseek')?.apiKey).toBe('sk-deepseek-secret')
    expect(afterReorder.find((p) => p.id === 'deepseek')?.sortOrder).toBe(0)
    expect(afterReorder.find((p) => p.id === 'doubao')?.sortOrder).toBe(1)
  })

  it('useAIProviderConfigForm preserves other persisted providers even when local savedProviders prop is empty or stale', async () => {
    const persistedInDb: AIProviderConfig[] = [
      makeProvider({
        id: 'doubao',
        name: '豆包',
        type: ProviderType.Doubao,
        apiKey: 'sk-doubao-keep',
        isSystem: true,
        sortOrder: 0
      }),
      makeProvider({
        id: 'custom_cs',
        name: 'cs',
        type: ProviderType.OpenAI,
        apiKey: '',
        isSystem: false,
        sortOrder: 1
      })
    ]
    settingsStore.set('ai_providers', persistedInDb)

    let latestFromCallback: AIProviderConfig[] = []
    // 模拟详情页尚未完成水合或缓存被清空时 savedProviders 为空的极端场景
    let form = renderComponent(() =>
      useAIProviderConfigForm({
        providerId: 'custom_cs',
        savedProviders: [],
        onProvidersChange: (next) => {
          latestFromCallback = next
        }
      })
    )
    form.setLocalApiKey('sk-cs-new')
    form = renderComponent(() =>
      useAIProviderConfigForm({
        providerId: 'custom_cs',
        savedProviders: [],
        onProvidersChange: (next) => {
          latestFromCallback = next
        }
      })
    )

    await form.handleSaveConfig()

    const afterSave = settingsStore.get('ai_providers') as AIProviderConfig[]
    expect(afterSave.map((p) => p.id)).toEqual(['doubao', 'custom_cs'])
    expect(afterSave.find((p) => p.id === 'doubao')?.apiKey).toBe('sk-doubao-keep')
    expect(afterSave.find((p) => p.id === 'custom_cs')?.apiKey).toBe('sk-cs-new')
    expect(latestFromCallback).toEqual(afterSave)

    // 删除 custom_cs 也必须保留 DB 中的 doubao
    await form.handleDeleteProvider()
    const afterDelete = settingsStore.get('ai_providers') as AIProviderConfig[]
    expect(afterDelete.map((p) => p.id)).toEqual(['doubao'])
    expect(afterDelete[0]?.apiKey).toBe('sk-doubao-keep')
  })
})
