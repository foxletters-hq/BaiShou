import { describe, expect, it } from 'vitest'
import { parseDiaryTimelineItems } from '../DiaryTimelineOutline'

describe('parseDiaryTimelineItems', () => {
  it('extracts ##### HH:mm timestamps with clean paragraph previews while ignoring inline tags and code blocks', () => {
    const doc = [
      '#日常 #健身',
      '',
      '##### 09:20',
      '今天早上出去跑了五公里，**空气**特别好！',
      '',
      '```markdown',
      '# 代码块里的假标题不应被解析',
      '##### 12:00',
      '```',
      '',
      '## 下午复盘',
      '',
      '##### 23:10',
      '- [x] 整理完百守编辑器样式与快捷键'
    ].join('\n')

    const items = parseDiaryTimelineItems(doc)
    expect(items).toHaveLength(3)

    expect(items[0]).toMatchObject({
      level: 5,
      isTimestamp: true,
      label: '09:20',
      preview: '今天早上出去跑了五公里，空气特别好！',
      lineNumber: 3
    })

    expect(items[1]).toMatchObject({
      level: 2,
      isTimestamp: false,
      label: '下午复盘',
      lineNumber: 11
    })

    expect(items[2]).toMatchObject({
      level: 5,
      isTimestamp: true,
      label: '23:10',
      preview: '整理完百守编辑器样式与快捷键',
      lineNumber: 13
    })
  })
})
