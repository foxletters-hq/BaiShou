import { describe, expect, it } from 'vitest'
import { prepareDiaryCardPreviewMarkdown } from '@baishou/shared'
import { cleanSegmentedSnippet, segmentCJK } from '../utils/fts5-query.util'

describe('FTS5 CJK segmentation preserves multi-line tag and heading boundaries', () => {
  it('preserves newline between leading #tag line and subsequent # heading so preview is not wiped', () => {
    const raw = '#阅读摘录\n# 雨夜书房读书笔记\n- 适合按天气与心情筛选测试'
    const segmented = segmentCJK(raw)
    expect(segmented).toContain('\n')

    const simulatedFtsSnippet = segmented.replace('雨 夜 书 房', '<b>雨 夜 书 房</b>')
    const cleaned = cleanSegmentedSnippet(simulatedFtsSnippet)
    expect(cleaned).toContain('雨夜书房读书笔记')

    const cardMarkdown = prepareDiaryCardPreviewMarkdown(cleaned)
    expect(cardMarkdown).toContain('雨夜书房读书笔记')
    expect(cardMarkdown).toContain('适合按天气与心情筛选测试')
  })

  it('preserves space before # even when FTS5 snippet collapses lines into single line', () => {
    const singleLine = '# 阅 读 摘 录 # <b>雨 夜 书 房</b> 读 书 笔 记'
    const cleaned = cleanSegmentedSnippet(singleLine)
    expect(cleaned).toContain(' #')
    expect(cleaned).not.toContain('摘录#雨夜')
  })
})
