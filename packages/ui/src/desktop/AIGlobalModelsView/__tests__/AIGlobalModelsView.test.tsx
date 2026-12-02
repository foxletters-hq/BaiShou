import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { GlobalModelsConfig } from '@baishou/shared'
import { AIGlobalModelsView } from '../index'
import styles from '../AIGlobalModelsView.module.css'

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

vi.mock('../../Dialog', () => ({
  useDialog: () => ({
    confirm: vi.fn(async () => true)
  })
}))

vi.mock('../../../hooks/useTheme', () => ({
  useTheme: () => ({ isDark: false })
}))

function buildGlobalModels(overrides: Partial<GlobalModelsConfig> = {}): GlobalModelsConfig {
  return {
    globalDialogueProviderId: '',
    globalDialogueModelId: '',
    globalGraphProviderId: '',
    globalGraphModelId: '',
    globalNamingProviderId: '',
    globalNamingModelId: '',
    globalSummaryProviderId: '',
    globalSummaryModelId: '',
    globalEmbeddingProviderId: '',
    globalEmbeddingModelId: '',
    ...overrides
  }
}

describe('AIGlobalModelsView', () => {
  it('moves "跟随全局默认" inside the selector and hides the bottom status row for inherited slots in vault scope', () => {
    const onClearVaultSlotOverride = vi.fn()
    const baseConfig = buildGlobalModels({
      globalSummaryProviderId: 'openai',
      globalSummaryModelId: 'gpt-4o',
      globalNamingProviderId: 'openai',
      globalNamingModelId: 'gpt-4o-mini'
    })

    const { container } = render(
      <AIGlobalModelsView
        config={baseConfig}
        globalModelsBase={baseConfig}
        activeVaultName="示例小窝"
        vaultModelOverride={{
          globalNamingProviderId: 'anthropic',
          globalNamingModelId: 'claude-3-5-haiku'
        }}
        availableProviders={{
          openai: {
            providerId: 'openai',
            name: 'OpenAI',
            type: 'openai',
            enabled: true,
            models: ['gpt-4o', 'gpt-4o-mini'],
            enabledModels: ['gpt-4o', 'gpt-4o-mini']
          },
          anthropic: {
            providerId: 'anthropic',
            name: 'Anthropic',
            type: 'anthropic',
            enabled: true,
            models: ['claude-3-5-haiku'],
            enabledModels: ['claude-3-5-haiku']
          }
        }}
        onChange={vi.fn()}
        onSetVaultSlotOverride={vi.fn()}
        onClearVaultSlotOverride={onClearVaultSlotOverride}
      />
    )

    // 全局默认作用域下未配置槽位仍显示默认占位文案，无「跟随全局默认」
    expect(screen.queryByText('跟随全局默认')).toBeNull()
    expect(screen.getAllByText('点击分配默认处理模型').length).toBeGreaterThan(0)

    // 切换到「当前小窝」作用域
    fireEvent.click(screen.getByText('当前小窝：示例小窝 (1)'))

    const cards = Array.from(container.querySelectorAll(`.${styles.routingCard}`)) as HTMLElement[]
    expect(cards).toHaveLength(5)

    // 1. 长文推演总结：全局已配 gpt-4o，未覆写 -> 选择框内同时展示模型与「跟随全局默认」，底部无状态行
    const summaryCard = cards[0]
    const summarySelector = summaryCard.querySelector(`.${styles.selectorBtn}`) as HTMLElement
    expect(within(summarySelector).getByText('gpt-4o')).toBeTruthy()
    expect(within(summarySelector).getByText('跟随全局默认')).toBeTruthy()
    expect(summaryCard.querySelector(`.${styles.routeStatusRow}`)).toBeNull()

    // 2. 默认对话模型：全局未配且未覆写 -> 选择框内直接填入「跟随全局默认」，不显示占位文案，底部无状态行
    const dialogueCard = cards[1]
    const dialogueSelector = dialogueCard.querySelector(`.${styles.selectorBtn}`) as HTMLElement
    expect(within(dialogueSelector).getByText('跟随全局默认')).toBeTruthy()
    expect(within(dialogueSelector).queryByText('点击分配默认处理模型')).toBeNull()
    expect(dialogueCard.querySelector(`.${styles.routeStatusRow}`)).toBeNull()

    // 3. 对话提炼与命名：本小窝已覆写 -> 选择框内显示专属模型且无「跟随全局默认」，底部保留状态行与恢复按钮
    const namingCard = cards[3]
    const namingSelector = namingCard.querySelector(`.${styles.selectorBtn}`) as HTMLElement
    expect(within(namingSelector).getByText('claude-3-5-haiku')).toBeTruthy()
    expect(within(namingSelector).queryByText('跟随全局默认')).toBeNull()
    const namingStatusRow = namingCard.querySelector(`.${styles.routeStatusRow}`) as HTMLElement
    expect(namingStatusRow).toBeTruthy()
    expect(within(namingStatusRow).getByText('本小窝专属')).toBeTruthy()
    fireEvent.click(within(namingStatusRow).getByRole('button', { name: '恢复跟随全局' }))
    expect(onClearVaultSlotOverride).toHaveBeenCalledWith('naming')

    // 4. Embedding 槽位：保留「全局共用」与「前往全局修改」底部状态行
    const embeddingCard = cards[4]
    const embeddingStatusRow = embeddingCard.querySelector(
      `.${styles.routeStatusRow}`
    ) as HTMLElement
    expect(embeddingStatusRow).toBeTruthy()
    expect(within(embeddingStatusRow).getByText('全局共用')).toBeTruthy()
    expect(within(embeddingStatusRow).getByRole('button', { name: '前往全局修改' })).toBeTruthy()
  })
})
