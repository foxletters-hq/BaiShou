import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { DialogProvider } from '../../Dialog'
import { useAIModelServicesView } from '../useAIModelServicesView'

function wrapper({ children }: { children: React.ReactNode }) {
  return <DialogProvider>{children}</DialogProvider>
}

describe('useAIModelServicesView', () => {
  it('should stay stable when providers stay the same after mount', () => {
    const providers = {
      openai: {
        providerId: 'openai',
        enabled: true,
        apiKey: '',
        sortOrder: 0
      }
    }

    const { result, rerender } = renderHook(
      () =>
        useAIModelServicesView({
          providers,
          onUpdateProvider: vi.fn()
        }),
      { wrapper }
    )

    const firstList = result.current.localProvidersList
    rerender()
    expect(result.current.localProvidersList).toBe(firstList)
    expect(result.current.localProvidersList.length).toBeGreaterThan(0)
  })

  it('supports creating custom provider with initial model names', () => {
    const onUpdateProvider = vi.fn()
    const providers = {
      openai: {
        providerId: 'openai',
        enabled: true,
        apiKey: '',
        sortOrder: 0
      }
    }
    const { result } = renderHook(
      () =>
        useAIModelServicesView({
          providers,
          onUpdateProvider
        }),
      { wrapper }
    )

    act(() => {
      result.current.setAddModalData({
        name: 'Custom Workers AI',
        type: 'openai',
        baseUrl: 'https://api.cloudflare.com/client/v4/accounts/xxx/ai/v1',
        modelsText: '@cf/meta/llama-3-8b-instruct, @cf/qwen/qwen1.5-7b-chat'
      })
    })

    act(() => {
      result.current.submitAddCustomProvider()
    })

    expect(onUpdateProvider).toHaveBeenCalledTimes(1)
    const [pid, updates] = onUpdateProvider.mock.calls[0]
    expect(pid).toMatch(/^custom_/)
    expect(updates).toEqual({
      name: 'Custom Workers AI',
      type: 'openai',
      apiBaseUrl: 'https://api.cloudflare.com/client/v4/accounts/xxx/ai/v1',
      isSystem: false,
      enabled: true,
      apiKey: '',
      models: ['@cf/meta/llama-3-8b-instruct', '@cf/qwen/qwen1.5-7b-chat'],
      enabledModels: ['@cf/meta/llama-3-8b-instruct', '@cf/qwen/qwen1.5-7b-chat'],
      defaultDialogueModel: '@cf/meta/llama-3-8b-instruct'
    })
  })

  it('resets provider to clean unconfigured state when clicking reset default then save', async () => {
    const onUpdateProvider = vi.fn().mockResolvedValue(undefined)
    const providers = {
      openai: {
        providerId: 'openai',
        enabled: true,
        apiKey: 'sk-test-placeholder',
        apiBaseUrl: 'https://proxy.example.com/v1',
        models: ['gpt-4o', 'gpt-4o-mini'],
        enabledModels: ['gpt-4o'],
        defaultDialogueModel: 'gpt-4o',
        sortOrder: 0
      }
    }

    const { result } = renderHook(
      () =>
        useAIModelServicesView({
          providers,
          onUpdateProvider
        }),
      { wrapper }
    )

    expect(result.current.selectedProviderId).toBe('openai')
    expect(result.current.localFormData.apiKey).toBe('sk-test-placeholder')

    act(() => {
      result.current.handleResetCurrentProvider()
    })

    expect(result.current.isResetPending).toBe(true)
    expect(result.current.localFormData.apiKey).toBe('')

    await act(async () => {
      await result.current.handleSaveCurrentProviderConfig()
    })

    expect(onUpdateProvider).toHaveBeenCalledWith('openai', {
      apiBaseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      enabled: false,
      models: [],
      enabledModels: [],
      defaultDialogueModel: ''
    })
    expect(result.current.isResetPending).toBe(false)
    expect(result.current.delayedEnabledModels).toEqual([])
  })

  it('clears reset pending flag when user types a new non-empty apiKey or switches provider', async () => {
    const onUpdateProvider = vi.fn().mockResolvedValue(undefined)
    const providers = {
      openai: {
        providerId: 'openai',
        enabled: true,
        apiKey: 'sk-test-placeholder',
        apiBaseUrl: 'https://api.openai.com/v1',
        models: ['gpt-4o'],
        enabledModels: ['gpt-4o'],
        defaultDialogueModel: 'gpt-4o',
        sortOrder: 0
      }
    }

    const { result } = renderHook(
      () =>
        useAIModelServicesView({
          providers,
          onUpdateProvider
        }),
      { wrapper }
    )

    act(() => {
      result.current.handleResetCurrentProvider()
    })
    expect(result.current.isResetPending).toBe(true)

    act(() => {
      result.current.setLocalFormData((prev) => ({ ...prev, apiKey: 'sk-new-placeholder' }))
    })
    expect(result.current.isResetPending).toBe(false)

    await act(async () => {
      await result.current.handleSaveCurrentProviderConfig()
    })

    expect(onUpdateProvider).toHaveBeenCalledWith('openai', {
      apiBaseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-new-placeholder'
    })

    act(() => {
      result.current.handleResetCurrentProvider()
    })
    expect(result.current.isResetPending).toBe(true)

    act(() => {
      result.current.handleProviderTap('deepseek')
    })
    expect(result.current.isResetPending).toBe(false)
  })

  it('disables cloud provider when manually clearing apiKey and saving without clicking reset, while keeping local keyless provider unaffected', async () => {
    const onUpdateProvider = vi.fn().mockResolvedValue(undefined)
    const providers = {
      openai: {
        providerId: 'openai',
        enabled: true,
        apiKey: 'sk-test-placeholder',
        apiBaseUrl: 'https://api.openai.com/v1',
        models: ['gpt-4o'],
        enabledModels: ['gpt-4o'],
        sortOrder: 0
      },
      ollama: {
        providerId: 'ollama',
        type: 'ollama',
        enabled: true,
        apiKey: '',
        apiBaseUrl: 'http://127.0.0.1:11434/v1',
        models: ['qwen2.5:7b'],
        enabledModels: ['qwen2.5:7b'],
        sortOrder: 1
      }
    }

    const { result } = renderHook(
      () =>
        useAIModelServicesView({
          providers,
          onUpdateProvider
        }),
      { wrapper }
    )

    act(() => {
      result.current.setLocalFormData((prev) => ({ ...prev, apiKey: '   ' }))
    })

    await act(async () => {
      await result.current.handleSaveCurrentProviderConfig()
    })

    expect(onUpdateProvider).toHaveBeenCalledWith('openai', {
      apiBaseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      enabled: false
    })

    onUpdateProvider.mockClear()
    act(() => {
      result.current.handleProviderTap('ollama')
    })
    await act(async () => {
      await result.current.handleSaveCurrentProviderConfig()
    })

    expect(onUpdateProvider).toHaveBeenCalledWith('ollama', {
      apiBaseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: ''
    })
  })
})
