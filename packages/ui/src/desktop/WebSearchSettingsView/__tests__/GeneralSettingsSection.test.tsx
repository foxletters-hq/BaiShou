import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WEB_SEARCH_MAX_RESULTS_LIMIT } from '@baishou/shared'
import { GeneralSettingsSection } from '../GeneralSettingsSection'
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

const BASE_CONFIG: WebSearchConfig = {
  webSearchEngine: 'exa-mcp',
  webSearchMaxResults: 1,
  webSearchRagEnabled: true,
  tavilyApiKey: '',
  exaApiKey: '',
  anysearchApiKey: '',
  webSearchRagMaxChunks: 25,
  webSearchRagChunksPerSource: 20,
  webSearchPlainSnippetLength: 15250
}

describe('GeneralSettingsSection range sliders', () => {
  afterEach(() => {
    cleanup()
  })

  it('sets proportional backgroundSize fill on max results and RAG sliders', () => {
    const onChange = vi.fn()
    render(
      <GeneralSettingsSection
        searchConfig={{
          ...BASE_CONFIG,
          webSearchMaxResults: WEB_SEARCH_MAX_RESULTS_LIMIT,
          webSearchRagEnabled: true,
          webSearchRagMaxChunks: 1,
          webSearchRagChunksPerSource: 20
        }}
        onChange={onChange}
      />
    )

    const maxResultsSlider = screen.getByRole('slider', {
      name: '搜索结果上限'
    }) as HTMLInputElement
    const ragMaxChunksSlider = screen.getByRole('slider', {
      name: '总片段上限'
    }) as HTMLInputElement
    const chunksPerSourceSlider = screen.getByRole('slider', {
      name: '单站抽取块数'
    }) as HTMLInputElement

    expect(maxResultsSlider.style.backgroundSize).toBe('100% 100%')
    expect(ragMaxChunksSlider.style.backgroundSize).toBe('0% 100%')
    expect(chunksPerSourceSlider.style.backgroundSize).toBe('100% 100%')

    fireEvent.change(maxResultsSlider, { target: { value: '5' } })
    expect(onChange).toHaveBeenCalledWith('webSearchMaxResults', 5)
  })

  it('sets proportional backgroundSize fill on plain snippet length slider when RAG is off', () => {
    render(
      <GeneralSettingsSection
        searchConfig={{
          ...BASE_CONFIG,
          webSearchMaxResults: 1,
          webSearchRagEnabled: false,
          webSearchPlainSnippetLength: 15250
        }}
        onChange={vi.fn()}
      />
    )

    const maxResultsSlider = screen.getByRole('slider', {
      name: '搜索结果上限'
    }) as HTMLInputElement
    const snippetSlider = screen.getByRole('slider', {
      name: '简单摘要截取长度'
    }) as HTMLInputElement

    expect(maxResultsSlider.style.backgroundSize).toBe('0% 100%')
    expect(snippetSlider.style.backgroundSize).toBe('50% 100%')
    expect(screen.getByText('RAG 向量压缩（推荐）')).toBeTruthy()
  })
})
