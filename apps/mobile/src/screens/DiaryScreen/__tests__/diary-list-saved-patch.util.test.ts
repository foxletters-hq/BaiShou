import { describe, expect, it } from 'vitest'
import type { DiaryListEntryData } from '../hooks/useDiaryData'
import { applyDiaryListSavedPatch } from '../diary-list-saved-patch.util'

describe('applyDiaryListSavedPatch', () => {
  it('updates preview for matching entry id', () => {
    const entries: DiaryListEntryData[] = [
      {
        id: 1,
        date: new Date('2026-01-01'),
        content: '旧预览',
        preview: '旧预览',
        tags: []
      }
    ]
    const next = applyDiaryListSavedPatch(entries, {
      id: 1,
      preview: '**新预览**'
    })
    expect(next?.[0]?.preview).toBe('**新预览**')
  })

  it('preserves full untruncated content > 2000 chars while keeping preview concise on optimistic save patch', () => {
    const longContent = '正文净字数一致性验证段落。'.repeat(200)
    const entries: DiaryListEntryData[] = [
      {
        id: 7,
        date: new Date('2026-12-01'),
        content: '短内容',
        preview: '短内容',
        tags: []
      }
    ]
    const next = applyDiaryListSavedPatch(entries, {
      id: 7,
      preview: longContent.slice(0, 500),
      content: longContent
    })
    expect(next?.[0]?.preview.length).toBe(500)
    expect(next?.[0]?.content).toBe(longContent)
    expect(next?.[0]?.content.length).toBeGreaterThan(2000)
  })

  it('returns null when id not in current page', () => {
    const entries: DiaryListEntryData[] = [
      {
        id: 1,
        date: new Date('2026-01-01'),
        content: '旧预览',
        preview: '旧预览',
        tags: []
      }
    ]
    expect(
      applyDiaryListSavedPatch(entries, {
        id: 99,
        preview: '新'
      })
    ).toBeNull()
  })
})
