import React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ProviderType } from '@baishou/shared'
import { AssistantModelPicker } from '../AssistantModelPicker'

// 归入 jsdom-isolated，避免 @baishou/shared 加载中文 i18n 资源污染共享 jsdom worker 的其它测试
vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string) => fallback ?? _key
    })
  }
})

describe('AssistantModelPicker', () => {
  it('excludes disabled providers and providers with empty enabledModels', () => {
    render(
      <AssistantModelPicker
        isOpen
        pickerProviders={[
          {
            id: 'openai',
            name: 'OpenAI',
            type: ProviderType.OpenAI,
            isEnabled: true,
            models: ['gpt-4o', 'text-embedding-3-small'],
            enabledModels: ['gpt-4o', 'text-embedding-3-small']
          },
          {
            id: 'deepseek',
            name: 'DeepSeek',
            type: ProviderType.DeepSeek,
            isEnabled: false,
            models: ['deepseek-chat'],
            enabledModels: ['deepseek-chat']
          },
          {
            id: 'anthropic',
            name: 'Anthropic',
            type: ProviderType.Anthropic,
            isEnabled: true,
            models: ['claude-sonnet-4'],
            enabledModels: []
          }
        ]}
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />
    )

    expect(screen.getByText('gpt-4o')).toBeInTheDocument()
    expect(screen.queryByText('deepseek-chat')).not.toBeInTheDocument()
    expect(screen.queryByText('claude-sonnet-4')).not.toBeInTheDocument()
    expect(screen.queryByText('text-embedding-3-small')).not.toBeInTheDocument()
  })
})
