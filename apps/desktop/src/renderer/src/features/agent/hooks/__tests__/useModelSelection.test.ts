import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { ProviderType, type AIProviderConfig } from '@baishou/shared'
import { useModelSelection } from '../useModelSelection'

const mockStoreState: {
  globalModels: {
    globalDialogueProviderId: string
    globalDialogueModelId: string
  }
  providers: AIProviderConfig[] | undefined
} = {
  globalModels: {
    globalDialogueProviderId: 'provider-1',
    globalDialogueModelId: 'model-1'
  },
  providers: undefined
}

vi.mock('@baishou/store', () => ({
  useSettingsStore: (selector?: (state: typeof mockStoreState) => unknown) => {
    return selector ? selector(mockStoreState) : mockStoreState
  }
}))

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

describe('useModelSelection', () => {
  beforeEach(() => {
    mockStoreState.globalModels = {
      globalDialogueProviderId: 'provider-1',
      globalDialogueModelId: 'model-1'
    }
    mockStoreState.providers = undefined
  })
  it('does not loop when currentAssistant is a new object on every render', () => {
    const { result } = renderHook(() =>
      useModelSelection({
        sessionId: 'sess-1',
        currentAssistant: { id: 'a1', providerId: 'ignored', modelId: 'ignored' }
      })
    )

    expect(result.current.currentProviderId).toBe('provider-1')
    expect(result.current.currentModelId).toBe('model-1')
    expect(result.current.modelSelectionSource).toBe('global')
  })

  it('keeps a manual model choice after the parent passes a new assistant object', async () => {
    const { result, rerender } = renderHook(
      (assistant: { id: string; providerId?: string; modelId?: string }) =>
        useModelSelection({ sessionId: 'sess-1', currentAssistant: assistant }),
      { initialProps: { id: 'a1', providerId: 'p0', modelId: 'm0' } }
    )

    await act(async () => {
      await result.current.selectDialogueModel('provider-2', 'model-2')
    })
    expect(result.current.currentProviderId).toBe('provider-2')
    expect(result.current.currentModelId).toBe('model-2')

    rerender({ id: 'a1', providerId: 'p0', modelId: 'm0' })
    expect(result.current.currentProviderId).toBe('provider-2')
    expect(result.current.currentModelId).toBe('model-2')
  })

  it('preserves manual model selection when transitioning from draft session to newly created session', async () => {
    const { result, rerender } = renderHook(
      ({ sessionId }: { sessionId: string | undefined }) =>
        useModelSelection({ sessionId, currentAssistant: { id: 'a1' } }),
      { initialProps: { sessionId: 'new-session' } }
    )

    await act(async () => {
      await result.current.selectDialogueModel('provider-custom', 'model-custom')
    })
    expect(result.current.currentProviderId).toBe('provider-custom')
    expect(result.current.currentModelId).toBe('model-custom')

    rerender({ sessionId: 'persisted-uuid-123' })
    expect(result.current.currentProviderId).toBe('provider-custom')
    expect(result.current.currentModelId).toBe('model-custom')
  })

  it('restores session providerId and modelId from agent:get-session when switching to an existing session', async () => {
    const invoke = vi.fn(async (channel: string) => {
      if (channel === 'agent:get-session') {
        return { id: 'sess-existing', providerId: 'provider-saved', modelId: 'model-saved' }
      }
      return undefined
    })
    ;(window as any).electron = { ipcRenderer: { invoke } }

    try {
      const { result } = renderHook(() =>
        useModelSelection({
          sessionId: 'sess-existing',
          currentAssistant: { id: 'a1' }
        })
      )

      await act(async () => {
        await Promise.resolve()
      })

      expect(result.current.currentProviderId).toBe('provider-saved')
      expect(result.current.currentModelId).toBe('model-saved')
    } finally {
      delete (window as any).electron
    }
  })

  it('clears a manually selected model and falls back when its provider is disabled after cloud sync', async () => {
    mockStoreState.providers = [
      mkProvider({
        id: 'provider-1',
        isEnabled: true,
        models: ['model-1'],
        enabledModels: ['model-1']
      }),
      mkProvider({
        id: 'deepseek',
        isEnabled: true,
        models: ['deepseek-chat'],
        enabledModels: ['deepseek-chat']
      })
    ]

    const { result, rerender } = renderHook(() =>
      useModelSelection({
        sessionId: 'sess-sync',
        currentAssistant: { id: 'a1' }
      })
    )

    await act(async () => {
      await result.current.selectDialogueModel('deepseek', 'deepseek-chat')
    })
    expect(result.current.currentProviderId).toBe('deepseek')
    expect(result.current.currentModelId).toBe('deepseek-chat')

    // 模拟移动端关闭 deepseek 并完成云同步后，store 中 providers 刷新
    mockStoreState.providers = [
      mkProvider({
        id: 'provider-1',
        isEnabled: true,
        models: ['model-1'],
        enabledModels: ['model-1']
      }),
      mkProvider({
        id: 'deepseek',
        isEnabled: false,
        models: ['deepseek-chat'],
        enabledModels: ['deepseek-chat']
      })
    ]
    rerender()

    expect(result.current.currentProviderId).toBe('provider-1')
    expect(result.current.currentModelId).toBe('model-1')
    expect(result.current.modelSelectionSource).toBe('global')
  })

  it('resets to unknown when both selected and global providers are disabled after cloud sync', () => {
    mockStoreState.globalModels = {
      globalDialogueProviderId: 'deepseek',
      globalDialogueModelId: 'deepseek-chat'
    }
    mockStoreState.providers = [
      mkProvider({
        id: 'deepseek',
        isEnabled: false,
        models: ['deepseek-chat'],
        enabledModels: ['deepseek-chat']
      })
    ]

    const { result } = renderHook(() =>
      useModelSelection({
        sessionId: 'new-session',
        currentAssistant: { id: 'a1' }
      })
    )

    expect(result.current.currentProviderId).toBe('unknown')
    expect(result.current.currentModelId).toBe('unknown')
    expect(result.current.modelSelectionSource).toBe('none')
  })
})
