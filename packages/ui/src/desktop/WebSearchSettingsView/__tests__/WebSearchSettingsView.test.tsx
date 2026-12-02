import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSearchSettingsView } from '../WebSearchSettingsView'
import type { WebSearchConfig } from '../web-search-settings.types'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string) => fallback ?? _key
    })
  }
})

vi.mock('../../Toast/useToast', () => ({
  useToast: () => ({
    showSuccess: vi.fn(),
    showError: vi.fn()
  })
}))

const BASE_CONFIG: WebSearchConfig = {
  webSearchEngine: 'exa-mcp',
  webSearchMaxResults: 10,
  webSearchRagEnabled: false,
  tavilyApiKey: '',
  exaApiKey: '',
  anysearchApiKey: '',
  deepseekApiKey: '',
  webSearchRagMaxChunks: 12,
  webSearchRagChunksPerSource: 4,
  webSearchPlainSnippetLength: 1000
}

describe('WebSearchSettingsView DeepSeek Search API configuration', () => {
  afterEach(() => {
    cleanup()
  })

  it('exposes DeepSeek Official Search engine option and switches to it', () => {
    const onSearchChange = vi.fn()
    render(<WebSearchSettingsView searchConfig={BASE_CONFIG} onSearchChange={onSearchChange} />)

    const deepseekRadio = screen.getByRole('radio', { name: /DeepSeek 官方搜索/ })
    expect(deepseekRadio).toBeTruthy()
    fireEvent.click(deepseekRadio)

    expect(onSearchChange).toHaveBeenCalledWith(
      expect.objectContaining({ webSearchEngine: 'deepseek' })
    )
  })

  it('renders optional DeepSeek API key input with auto-reuse hint when deepseek is selected', () => {
    const onSearchChange = vi.fn()
    render(
      <WebSearchSettingsView
        searchConfig={{ ...BASE_CONFIG, webSearchEngine: 'deepseek' }}
        onSearchChange={onSearchChange}
      />
    )

    expect(screen.getByText(/留空自动复用已配置的 DeepSeek 供应商密钥/)).toBeTruthy()
    const input = screen.getByPlaceholderText('留空则自动复用 DeepSeek 供应商密钥')
    fireEvent.change(input, { target: { value: 'sk-deepseek-custom-test' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onSearchChange).toHaveBeenCalledWith(
      expect.objectContaining({ deepseekApiKey: 'sk-deepseek-custom-test' })
    )
  })
})
