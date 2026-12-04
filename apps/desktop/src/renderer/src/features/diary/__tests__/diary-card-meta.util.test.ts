import { beforeEach, describe, expect, it } from 'vitest'
import { composeDiaryEditorContent, countDiaryNetWords } from '@baishou/shared'
import { normalizeLoadedDiaryEntry } from '@baishou/ui/desktop/DiaryEditor/diary-editor-baseline.utils'
import {
  DIARY_VIEW_MODE_STORAGE_KEY,
  extractDiaryEntryMeta,
  hydrateTruncatedDiaryEntries,
  isSameYearMonth,
  persistDiaryViewMode,
  readSavedDiaryViewMode,
  shiftYearMonth
} from '../utils/diary-card-meta.util'

describe('diary-card-meta.util', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('extracts multi-part ##### and ###### timestamps with overflow count', () => {
    const content = [
      '---',
      'weather: sunny',
      '---',
      '#工作 #骑行',
      '##### 09:20',
      '早上重构了日记卡片头部样式。',
      '###### 14:35',
      '下午补齐了双视图切换组件。',
      '##### 19:05:12',
      '傍晚出门慢跑了三公里。',
      '##### 22:10',
      '睡前把单元测试全部跑绿。',
      '##### 23:45',
      '喝完水准备休息。'
    ].join('\n')

    const meta = extractDiaryEntryMeta({ content }, 3)
    expect(meta.timeSlots).toEqual(['09:20', '14:35', '19:05', '22:10', '23:45'])
    expect(meta.visibleTimeSlots).toEqual(['09:20', '14:35', '19:05'])
    expect(meta.extraTimeSlotCount).toBe(2)
    expect(meta.wordCount).toBeGreaterThan(35)
    expect(meta.plainTextSummary).toContain('早上重构了日记卡片头部样式')
    expect(meta.plainTextSummary).not.toContain('09:20')
    expect(meta.plainTextSummary).not.toContain('weather:')
  })

  it('counts markdown images and attachments accurately while ignoring fenced code blocks', () => {
    const content = [
      '##### 10:00',
      '今天拍了两张照片 ![风景1](local:///a.png) 和 ![风景2](./att/b.jpg)',
      '还附带了一份文档 [会议纪要](./att/notes.pdf) 以及外链 [官网](https://example.com)',
      '```md',
      '![示例代码里的假图片](./fake.png)',
      '```'
    ].join('\n')

    const meta = extractDiaryEntryMeta({ content, hasMedia: true })
    expect(meta.imageCount).toBe(2)
    expect(meta.attachmentCount).toBe(1)
    expect(meta.totalMediaCount).toBe(3)
    expect(meta.plainTextSummary).not.toContain('local:///a.png')
    expect(meta.plainTextSummary).toContain('会议纪要')
  })

  it('falls back to 1 attachment badge when hasMedia is true on truncated preview without inline media', () => {
    const meta = extractDiaryEntryMeta({
      preview: '这是一段前五百字还没有出现图片标记的长日记正文。',
      hasMedia: true
    })
    expect(meta.imageCount).toBe(0)
    expect(meta.attachmentCount).toBe(1)
    expect(meta.totalMediaCount).toBe(1)
  })

  it('persists and reads diary view mode safely', () => {
    expect(readSavedDiaryViewMode()).toBe('grid')
    persistDiaryViewMode('list')
    expect(localStorage.getItem(DIARY_VIEW_MODE_STORAGE_KEY)).toBe('list')
    expect(readSavedDiaryViewMode()).toBe('list')
    persistDiaryViewMode('grid')
    expect(readSavedDiaryViewMode()).toBe('grid')
  })

  it('shifts months across year boundaries and compares active year-month', () => {
    const jan = new Date(2026, 0, 1)
    const prev = shiftYearMonth(jan, -1)
    expect(prev.getFullYear()).toBe(2025)
    expect(prev.getMonth()).toBe(11)

    const dec = new Date(2026, 11, 1)
    const next = shiftYearMonth(dec, 1)
    expect(next.getFullYear()).toBe(2027)
    expect(next.getMonth()).toBe(0)

    expect(isSameYearMonth(new Date(2026, 10, 1), new Date(2026, 10, 28))).toBe(true)
    expect(isSameYearMonth(null, new Date(2026, 10, 28))).toBe(false)
  })

  it('hydrates full content only for truncated or media-flagged entries', async () => {
    const calls: string[] = []
    const patch = await hydrateTruncatedDiaryEntries(
      [
        {
          id: 1,
          date: new Date(2026, 10, 10),
          preview: '短日记不需要额外请求',
          hasMedia: false
        },
        {
          id: 2,
          date: new Date(2026, 10, 12),
          preview: '长'.repeat(450),
          hasMedia: true
        }
      ],
      'vault-test',
      async (dateStr) => {
        calls.push(dateStr)
        return {
          content: '##### 08:30\n早安\n##### 22:15\n晚安 ![夜色](./night.webp)',
          mediaPaths: ['night.webp']
        }
      }
    )

    expect(calls).toEqual(['2026-11-12'])
    expect(patch[1]).toBeUndefined()
    expect(patch[2]?.content).toContain('##### 22:15')
  })

  it('reuses cached DiaryEntryMetaSummary across grid/list switches and invalidates on edits', () => {
    const longContent = [
      '##### 09:00',
      '早晨整理了桌面端渲染与列表切换缓存。'.repeat(18),
      '##### 16:30',
      '下午验证英文单词 English word count 123 与标点边界。'
    ].join('\n')

    const first = extractDiaryEntryMeta({ content: longContent, mediaPaths: ['a.png'] }, 3)
    const second = extractDiaryEntryMeta({ content: longContent, mediaPaths: ['a.png'] }, 3)
    const differentSlots = extractDiaryEntryMeta({ content: longContent, mediaPaths: ['a.png'] }, 4)
    const edited = extractDiaryEntryMeta(
      { content: `${longContent}\n补充一行`, mediaPaths: ['a.png'] },
      3
    )

    expect(second).toBe(first)
    expect(differentSlots).not.toBe(first)
    expect(edited.wordCount).toBe(first.wordCount + 4)
  })

  it('matches desktop DiaryEditor top-bar word count to the single digit on >2000-word mixed diary', () => {
    const body = [
      '###### 00:53 - 凌晨架构复盘与多端字数验证',
      '#黄仁勋 #爸爸',
      '',
      ...Array.from(
        { length: 52 },
        (_, i) =>
          `第 ${i + 1} 段：深入复盘 Swarm 多代理编排、v2.0.0 构建门禁、16KB 页对齐与 \`Stripe\` 幂等对账机制，确保跨端状态读取完全一致。`
      ),
      '',
      '![清晨白板架构图](Attachments/2026-12-01_1.webp)',
      '###### 23:10',
      '睡前收尾记录：长文后半截超过一千二百字符后的时间段与图片 ![晚间截图](Attachments/2026-12-01_2.png) 均完整统计。'
    ].join('\n')

    const cardMeta = extractDiaryEntryMeta(
      {
        preview: body.slice(0, 1200),
        content: body,
        hasMedia: true
      },
      4
    )
    const loadedForDesktopEditor = normalizeLoadedDiaryEntry({
      id: 101,
      content: body,
      tags: '黄仁勋,爸爸',
      weather: 'sunny',
      mood: 'Happy',
      isFavorite: true,
      mediaPaths: []
    })
    const desktopEditorWordCount = countDiaryNetWords(loadedForDesktopEditor.composedContent)
    const mobileEditorWordCount = countDiaryNetWords(
      composeDiaryEditorContent(body, ['黄仁勋', '爸爸'])
    )

    expect(cardMeta.wordCount).toBeGreaterThan(2000)
    expect(cardMeta.timeSlots).toEqual(['00:53', '23:10'])
    expect(cardMeta.imageCount).toBe(2)
    expect(cardMeta.wordCount).toBe(desktopEditorWordCount)
    expect(cardMeta.wordCount).toBe(mobileEditorWordCount)
  })
})
