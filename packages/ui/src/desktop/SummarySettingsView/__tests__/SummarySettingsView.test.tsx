import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SummarySettingsView } from '../index'
import type { SummaryInstructionsConfig } from '../summary-settings.types'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (
        _key: string,
        fallback?: string | Record<string, unknown>,
        opts?: Record<string, unknown>
      ) => {
        const text = typeof fallback === 'string' ? fallback : _key
        const params = (typeof fallback === 'object' ? fallback : opts) ?? {}
        return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(params[k] ?? ''))
      }
    })
  }
})

vi.mock('../../Toast/useToast', () => ({
  useToast: () => ({
    show: vi.fn(),
    showSuccess: vi.fn(),
    showError: vi.fn()
  })
}))

function buildConfig(
  overrides: Partial<SummaryInstructionsConfig> = {}
): SummaryInstructionsConfig {
  return {
    monthlySummarySource: 'weeklies',
    promptLocale: 'zh',
    instructionsByLocale: {
      zh: {
        weekly: '默认周总结模板',
        monthly: '默认月总结模板',
        quarterly: '默认季度总结模板',
        yearly: '默认年度总结模板'
      }
    },
    customGenerationSystemPromptByLocale: {
      zh: '你是一位专注的回忆撰写者'
    },
    generationMode: 'assistant',
    generationAssistantId: 'latte',
    injectSharedMemoryBeforeGenerate: false,
    sharedMemoryLookbackMonths: 3,
    ...overrides
  }
}

describe('SummarySettingsView', () => {
  it('renders inline partner row and opens partner picker via row or 更换伙伴 button in assistant mode', () => {
    const onChange = vi.fn()

    const { container } = render(
      <SummarySettingsView
        config={buildConfig({ generationMode: 'assistant', generationAssistantId: 'latte' })}
        assistants={[
          { id: 'latte', name: 'Latte' },
          { id: 'ast-star', name: '小星' }
        ]}
        onChange={onChange}
      />
    )

    expect(screen.getByText('生成模式')).toBeTruthy()
    expect(screen.getByRole('button', { name: '伙伴模式' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '复用伙伴' })).toBeNull()
    expect(screen.getByText('使用指定伙伴的人设与绑定模型生成周期总结')).toBeTruthy()
    expect(container.querySelector('.lucide-message-circle-heart')).toBeTruthy()
    expect(container.querySelector('.lucide-bot')).toBeNull()
    expect(screen.getByText('Latte')).toBeTruthy()
    expect(screen.getByText('当前用于撰写周期总结的伙伴')).toBeTruthy()

    const changeBtn = screen.getByRole('button', { name: '更换伙伴' })
    fireEvent.click(changeBtn)

    const starOption = screen.getByRole('button', { name: '小星' })
    fireEvent.click(starOption)

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        generationMode: 'assistant',
        generationAssistantId: 'ast-star'
      }),
      { includeTemplates: false }
    )
  })

  it('renders model selector row, period prompt tabs, recessed textarea, and save/reset in custom prompt mode', () => {
    const onChange = vi.fn()
    const onSelectModel = vi.fn()

    const { container } = render(
      <SummarySettingsView
        config={buildConfig({ generationMode: 'prompt' })}
        assistants={[{ id: 'latte', name: 'Latte' }]}
        summaryModel={{
          providers: [
            {
              id: 'openai',
              name: 'OpenAI',
              type: 'openai',
              models: ['gpt-5'],
              enabledModels: ['gpt-5']
            }
          ],
          providerId: 'openai',
          modelId: 'gpt-5',
          onSelectModel
        }}
        onChange={onChange}
        onResetTemplate={(type) => `重置后的-${type}`}
      />
    )

    expect(screen.getByText('独立指定总结模型与周/月/季/年提示词模板')).toBeTruthy()
    expect(container.querySelector('.lucide-feather')).toBeTruthy()
    expect(container.querySelector('.lucide-bot')).toBeNull()
    expect(screen.getByText('总结生成模型')).toBeTruthy()
    expect(screen.getByText('gpt-5')).toBeTruthy()

    expect(screen.getByRole('button', { name: '周总结' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '月总结' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '季度总结' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '年度总结' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '助手设定' })).toBeTruthy()

    const textarea = screen.getByDisplayValue('默认周总结模板') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '自定义后的周总结要求' } })

    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        instructionsByLocale: expect.objectContaining({
          zh: expect.objectContaining({
            weekly: '自定义后的周总结要求'
          })
        })
      }),
      { includeTemplates: true }
    )

    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        instructionsByLocale: expect.objectContaining({
          zh: expect.objectContaining({
            weekly: '重置后的-weekly'
          })
        })
      }),
      { includeTemplates: true }
    )
  })

  it('auto-selects preferred partner and still exposes summary model picker in default Partner Mode', () => {
    render(
      <SummarySettingsView
        config={buildConfig({ generationMode: 'assistant', generationAssistantId: undefined })}
        assistants={[
          { id: 'latte', name: 'Latte' },
          { id: 'ast-star', name: '小星' }
        ]}
        summaryModel={{
          providers: [
            {
              id: 'openai',
              name: 'OpenAI',
              type: 'openai',
              models: ['gpt-5'],
              enabledModels: ['gpt-5']
            }
          ],
          providerId: 'openai',
          modelId: 'gpt-5',
          onSelectModel: vi.fn()
        }}
        onChange={vi.fn()}
      />
    )

    expect(screen.getByText('小星')).toBeTruthy()
    expect(screen.getByText('总结生成模型')).toBeTruthy()
    expect(screen.getByText('gpt-5')).toBeTruthy()
  })
})
