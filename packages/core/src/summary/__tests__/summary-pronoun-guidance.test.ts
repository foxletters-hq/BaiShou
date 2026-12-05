import { describe, expect, it, vi } from 'vitest'
import { SummaryType } from '@baishou/shared'
import {
  appendSummaryPronounGuidance,
  getSummaryPronounGuidance
} from '../summary-prompt-templates'
import { SummaryGeneratorService, type SummaryAiClient } from '../summary-generator.service'

describe('summary pronoun & perspective guidance', () => {
  it('provides localized adaptive perspective & pronoun attribution rules and appends idempotently', () => {
    const zh = getSummaryPronounGuidance('zh')
    expect(zh).toContain('人称与视角归属原则')
    expect(zh).toContain('AI 伙伴第一人称观察手记')
    expect(zh).toContain('严禁机械假定「我」必为用户本人')
    expect(zh).not.toContain('日记正文默认第一人称「我」指日记作者本人')
    expect(zh).toContain('书信')
    expect(zh).toContain('张冠李戴')

    const zhTw = getSummaryPronounGuidance('zh-TW')
    expect(zhTw).toContain('人稱與視角歸屬原則')
    expect(zhTw).toContain('AI 夥伴第一人稱觀察手記')
    expect(zhTw).toContain('嚴禁機械假定「我」必為使用者本人')

    const en = getSummaryPronounGuidance('en')
    expect(en).toContain('Pronoun & perspective attribution rule')
    expect(en).toContain('first-person observation note by the AI companion')
    expect(en).toContain('never mechanically assume "I" is always the user')

    const ja = getSummaryPronounGuidance('ja')
    expect(ja).toContain('人称と視点の帰属ルール')
    expect(ja).toContain('AI パートナーの一人称観察手記')
    expect(ja).toContain('「私」を機械的に常にユーザー本人とみなしたり')

    expect(appendSummaryPronounGuidance(undefined, 'zh')).toBe(zh)
    const merged = appendSummaryPronounGuidance('你是温和的记录助手。', 'zh')
    expect(merged).toContain('你是温和的记录助手。')
    expect(merged).toContain(zh)
    expect(appendSummaryPronounGuidance(merged, 'zh')).toBe(merged)
  })

  it('injects pronoun guidance into system prompt during SummaryGeneratorService.generate', async () => {
    const generateContent = vi.fn<SummaryAiClient['generateContent']>(async () => '# 周总结正文')
    const diaryRepo = {
      findByDateRange: vi.fn(async () => [
        {
          date: new Date('2026-08-03T00:00:00.000Z'),
          content: '给Bob的信：我今天去了图书馆。',
          tags: '日常'
        }
      ])
    }
    const summaryRepo = {
      getSummaries: vi.fn(async () => [])
    }

    const service = new SummaryGeneratorService(
      diaryRepo as never,
      summaryRepo as never,
      { generateContent },
      undefined,
      'zh'
    )

    const chunks: string[] = []
    for await (const chunk of service.generate(
      {
        type: SummaryType.weekly,
        label: '2026年8月第1周总结',
        startDate: new Date('2026-08-03T00:00:00.000Z'),
        endDate: new Date('2026-08-09T00:00:00.000Z')
      },
      { modelId: 'test-model', systemPrompt: '保持克制客观。', promptLocale: 'zh' }
    )) {
      chunks.push(chunk)
    }

    expect(chunks.at(-1)).toBe('# 周总结正文')
    expect(generateContent).toHaveBeenCalledTimes(1)
    const callOptions = generateContent.mock.calls[0]?.[2]
    expect(callOptions?.system).toContain('保持克制客观。')
    expect(callOptions?.system).toContain('人称与视角归属原则')
  })
})
