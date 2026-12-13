import { describe, expect, it } from 'vitest'
import {
  didDiarySaveMergeExistingContent,
  prepareDiaryFocusFragmentBody,
  resolveDiaryAppendSafeMetadata
} from '../diary-fragment-merge.util'

describe('diary-fragment-merge.util', () => {
  it('preserves fragment body as-is when a standard timestamp heading is already present', () => {
    const body = '##### 23:54\n\n今晚散步吹了晚风。\u200B'
    const result = prepareDiaryFocusFragmentBody(body, {}, new Date(2026, 11, 1, 23, 55))
    expect(result).toBe('##### 23:54\n\n今晚散步吹了晚风。')
  })

  it('prepends standard timestamp heading when user cleared the template heading', () => {
    const result = prepareDiaryFocusFragmentBody(
      '刚泡了一杯热茶。',
      {},
      new Date(2026, 11, 1, 21, 8)
    )
    expect(result).toBe('##### 21:08\n\n刚泡了一杯热茶。')
  })

  it('respects custom appendBlockTemplate when prepending missing heading', () => {
    const result = prepareDiaryFocusFragmentBody(
      '记录一条灵感',
      { appendBlockTemplate: '\n\n### {time} 随记\n\n' },
      new Date(2026, 11, 1, 9, 5)
    )
    expect(result).toBe('### 09:05 随记\n\n记录一条灵感')
  })

  it('returns empty string for blank or zero-width-only fragments', () => {
    expect(prepareDiaryFocusFragmentBody('  \n\u200B\t ')).toBe('')
  })

  it('preserves existing weather, mood, favorite, and mediaPaths when appending blank fragment', () => {
    const meta = resolveDiaryAppendSafeMetadata({
      weather: '',
      mood: '',
      isFavorite: false,
      mediaPaths: ['attachment/new.jpg'],
      existing: {
        weather: 'sunny',
        mood: 'happy',
        isFavorite: true,
        mediaPaths: ['attachment/old.jpg', 'attachment/new.jpg']
      }
    })
    expect(meta).toEqual({
      weather: 'sunny',
      mood: 'happy',
      isFavorite: true,
      mediaPaths: ['attachment/old.jpg', 'attachment/new.jpg']
    })
  })

  it('prefers explicit user metadata selections over existing values', () => {
    const meta = resolveDiaryAppendSafeMetadata({
      weather: 'light_rain',
      mood: 'calm',
      isFavorite: true,
      mediaPaths: [],
      existing: {
        weather: 'sunny',
        mood: 'happy',
        isFavorite: false,
        mediaPaths: ['attachment/a.jpg']
      }
    })
    expect(meta).toEqual({
      weather: 'light_rain',
      mood: 'calm',
      isFavorite: true,
      mediaPaths: ['attachment/a.jpg']
    })
  })

  it('detects when saved disk content merged earlier entries', () => {
    expect(
      didDiarySaveMergeExistingContent(
        '##### 23:54\n\n新片段',
        '##### 09:10\n\n上午前文\n\n##### 23:54\n\n新片段'
      )
    ).toBe(true)
    expect(
      didDiarySaveMergeExistingContent('##### 23:54\n\n新片段\u200B', '##### 23:54\n\n新片段')
    ).toBe(false)
    expect(didDiarySaveMergeExistingContent('##### 23:54\n\n新片段', null)).toBe(false)
  })
})
