import { describe, expect, it } from 'vitest'
import { matchDiaryAttachmentWatchPath } from '../diary-watcher.service'
import { collectChangedSyncAttachmentInfo } from '../../ipc/incremental-sync-plan.ipc'

describe('diary attachment watch & post-sync detection', () => {
  it('matches diary attachment paths while ignoring hidden and .tmp files', () => {
    expect(
      matchDiaryAttachmentWatchPath(
        '/Users/alice/Vaults/Personal/Journals/2026/11/attachment/img.jpg'
      )
    ).toBe('2026-11')
    expect(
      matchDiaryAttachmentWatchPath('D:\\Alice\\Journals\\2026\\02\\attachment\\photo.webp')
    ).toBe('2026-02')
    expect(matchDiaryAttachmentWatchPath('/Users/alice/Journals/attachment/flat.png')).toBe('')
    expect(
      matchDiaryAttachmentWatchPath('/Users/alice/Journals/2026/11/attachment/.hidden.jpg')
    ).toBeNull()
    expect(
      matchDiaryAttachmentWatchPath('/Users/alice/Journals/2026/11/attachment/img.jpg.tmp')
    ).toBeNull()
    expect(matchDiaryAttachmentWatchPath('/Users/alice/Journals/2026/11/2026-11-28.md')).toBeNull()
  })

  it('collects changed attachment year-months from incremental sync results', () => {
    expect(
      collectChangedSyncAttachmentInfo([
        'Personal/Journals/2026/11/2026-11-28.md',
        'Personal/Journals/2026/11/attachment/photo_1.jpg'
      ])
    ).toEqual({
      hasAttachmentChanges: true,
      yearMonths: ['2026-11']
    })

    expect(collectChangedSyncAttachmentInfo(['Personal/Attachments/sess-1/chat_img.png'])).toEqual({
      hasAttachmentChanges: true,
      yearMonths: []
    })

    expect(collectChangedSyncAttachmentInfo(['Personal/Journals/2026/11/2026-11-28.md'])).toEqual({
      hasAttachmentChanges: false,
      yearMonths: []
    })
  })
})
