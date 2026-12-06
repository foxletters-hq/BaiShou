import { describe, expect, it } from 'vitest'
import type { MergeDecision } from '../three-way-merge'
import {
  isIncrementalSyncAssetPath,
  isIncrementalSyncAssetTransferDecision,
  partitionSyncDecisionsByDependencyPhase,
  sortSyncDecisionsBySizeAsc
} from '../incremental-sync-order.util'

function makeDecision(
  partial: Pick<MergeDecision, 'type' | 'filePath'> & Partial<MergeDecision>
): MergeDecision {
  return {
    hash: 'hash-1',
    size: 0,
    localEntry: null,
    remoteEntry: null,
    ancestorEntry: null,
    ...partial
  }
}

describe('incremental-sync-order.util', () => {
  it('identifies diary attachments, Attachments pool, and image files as asset paths', () => {
    expect(isIncrementalSyncAssetPath('Personal/Journals/2026/11/attachment/photo_1.jpg')).toBe(
      true
    )
    expect(isIncrementalSyncAssetPath('Personal/Attachments/sess-1/shot.webp')).toBe(true)
    expect(isIncrementalSyncAssetPath('Personal/Notebooks/nb-1/cover.PNG')).toBe(true)
    expect(isIncrementalSyncAssetPath('Personal/Journals/2026/11/2026-11-28.md')).toBe(false)
    expect(isIncrementalSyncAssetPath('Personal/Sessions/s1.json')).toBe(false)
  })

  it('partitions asset uploads and downloads ahead of markdown/json documents regardless of file size', () => {
    const decisions: MergeDecision[] = [
      makeDecision({
        type: 'upload',
        filePath: 'Personal/Journals/2026/11/2026-11-28.md',
        size: 420
      }),
      makeDecision({
        type: 'upload',
        filePath: 'Personal/Journals/2026/11/attachment/big_photo.jpg',
        size: 2_500_000
      }),
      makeDecision({
        type: 'upload',
        filePath: 'Personal/Journals/2026/11/attachment/thumb.png',
        size: 120_000
      }),
      makeDecision({
        type: 'download',
        filePath: 'Personal/Journals/2026/11/2026-11-27.md',
        size: 300
      }),
      makeDecision({
        type: 'download',
        filePath: 'Personal/Journals/2026/11/attachment/remote_pic.webp',
        size: 1_800_000
      }),
      makeDecision({
        type: 'delete-local',
        filePath: 'Personal/Journals/2026/11/attachment/deleted.jpg',
        size: 500_000
      }),
      makeDecision({
        type: 'skip',
        filePath: 'Personal/Journals/2026/11/attachment/unchanged.jpg',
        size: 100_000
      })
    ]

    const { assetDecisions, primaryDecisions } = partitionSyncDecisionsByDependencyPhase(decisions)

    expect(assetDecisions.map((d) => d.filePath)).toEqual([
      'Personal/Journals/2026/11/attachment/thumb.png',
      'Personal/Journals/2026/11/attachment/remote_pic.webp',
      'Personal/Journals/2026/11/attachment/big_photo.jpg'
    ])

    expect(primaryDecisions.map((d) => d.filePath)).toEqual([
      'Personal/Journals/2026/11/2026-11-27.md',
      'Personal/Journals/2026/11/2026-11-28.md',
      'Personal/Journals/2026/11/attachment/unchanged.jpg',
      'Personal/Journals/2026/11/attachment/deleted.jpg'
    ])
  })

  it('treats conflict-resolved transfers on attachments as asset phase while keeping deletes in primary phase', () => {
    expect(
      isIncrementalSyncAssetTransferDecision(
        makeDecision({
          type: 'conflict-resolved',
          filePath: 'Personal/Journals/2026/11/attachment/conflict.jpg',
          direction: 'download'
        })
      )
    ).toBe(true)
    expect(
      isIncrementalSyncAssetTransferDecision(
        makeDecision({
          type: 'delete-remote',
          filePath: 'Personal/Journals/2026/11/attachment/old.jpg'
        })
      )
    ).toBe(false)
    expect(
      isIncrementalSyncAssetTransferDecision(
        makeDecision({
          type: 'delete-local',
          filePath: 'Personal/Journals/2026/11/attachment/old.jpg'
        })
      )
    ).toBe(false)
  })

  it('keeps size ascending ordering helper stable within a phase', () => {
    const sorted = sortSyncDecisionsBySizeAsc([
      makeDecision({ type: 'upload', filePath: 'b.md', size: 900 }),
      makeDecision({ type: 'upload', filePath: 'a.md', size: 100 }),
      makeDecision({ type: 'download', filePath: 'c.md', size: 500 })
    ])
    expect(sorted.map((d) => d.filePath)).toEqual(['a.md', 'c.md', 'b.md'])
  })
})
