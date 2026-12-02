import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { DialogProvider } from '@baishou/ui/desktop/Dialog/index'

vi.mock('@baishou/ui', async () => {
  const [{ MarkdownRenderer }, { MoodEmoji }, { WeatherEmoji }] = await Promise.all([
    import('@baishou/ui/desktop/MarkdownRenderer/index'),
    import('@baishou/ui/desktop/MoodIcon/index'),
    import('@baishou/ui/desktop/WeatherIcon/index')
  ])
  return {
    MarkdownRenderer,
    MoodEmoji,
    WeatherEmoji
  }
})

import { DiaryCard, type DiaryEntry } from '../DiaryCard'

const mockT = (_key: string, fallback?: string) => fallback ?? _key

afterEach(() => {
  cleanup()
})

describe('Desktop DiaryCard image click passthrough', () => {
  it('opens the diary entry without mounting ImagePreview overlay when clicking normal or quoted preview images', () => {
    const onOpenDiary = vi.fn()
    const onEdit = vi.fn()
    const onDelete = vi.fn()

    const entryWithImages: DiaryEntry = {
      id: 20260813,
      date: new Date(2026, 7, 13),
      content: [
        '##### 08:35',
        '![拉提](attachment/latte.png)',
        '> ![附注](attachment/note.png)'
      ].join('\n'),
      preview: [
        '##### 08:35',
        '![拉提](attachment/latte.png)',
        '> ![附注](attachment/note.png)'
      ].join('\n'),
      tags: ['回忆'],
      hasMedia: true
    }

    const { getByAltText } = render(
      <DialogProvider>
        <DiaryCard
          entry={entryWithImages}
          basePath="D:/Notes/2026/08/attachment"
          onClick={onOpenDiary}
          onEdit={onEdit}
          onDelete={onDelete}
          t={mockT}
        />
      </DialogProvider>
    )

    const normalImg = getByAltText('拉提')
    expect(normalImg.classList.contains('image-preview-trigger')).toBe(false)
    fireEvent.click(normalImg)
    expect(onOpenDiary).toHaveBeenCalledTimes(1)
    expect(document.body.querySelector('.image-preview-overlay')).toBeNull()

    const quotedImg = getByAltText('附注')
    expect(quotedImg.classList.contains('image-preview-trigger')).toBe(false)
    fireEvent.click(quotedImg)
    expect(onOpenDiary).toHaveBeenCalledTimes(2)
    expect(document.body.querySelector('.image-preview-overlay')).toBeNull()
  })
})
