import { describe, it, expect } from 'vitest'
import {
  selectLatestSnapshotForBranch,
  remapSnapshotAnchorToBranch,
  remapBranchMessageParts,
  isSnapshotAnchorInCopiedSet
} from '../agent/session-branch.compression'
import type { Snapshot } from '@baishou/database'

function snap(id: number, coveredUpToMessageId: string, createdAt: Date): Snapshot {
  return {
    id,
    sessionId: 'src',
    summaryText: `summary-${id}`,
    coveredUpToMessageId,
    tailStartMessageId: null,
    messageCount: id * 10,
    tokenCount: null,
    createdAt
  }
}

describe('session-branch.compression', () => {
  const copiedMessages = [
    { id: 'm1', orderIndex: 1 },
    { id: 'm2', orderIndex: 2 },
    { id: 'm3', orderIndex: 3 }
  ]
  const copiedIds = new Set(copiedMessages.map((m) => m.id))

  it('selectLatestSnapshotForBranch picks newest snapshot still inside branch', () => {
    const snapshots = [
      snap(1, 'm1', new Date('2024-01-01')),
      snap(2, 'm9', new Date('2024-02-01')),
      snap(3, 'm2', new Date('2024-03-01'))
    ]
    const picked = selectLatestSnapshotForBranch(snapshots, copiedIds, copiedMessages)
    expect(picked?.id).toBe(3)
    expect(picked?.coveredUpToMessageId).toBe('m2')
  })

  it('isSnapshotAnchorInCopiedSet supports legacy orderIndex anchors', () => {
    expect(isSnapshotAnchorInCopiedSet(snap(1, '2', new Date()), copiedIds, copiedMessages)).toBe(
      true
    )
    expect(isSnapshotAnchorInCopiedSet(snap(1, '99', new Date()), copiedIds, copiedMessages)).toBe(
      false
    )
  })

  it('remapSnapshotAnchorToBranch maps to new message ids', () => {
    const idMap = new Map([
      ['m1', 'new-m1'],
      ['m2', 'new-m2']
    ])
    expect(remapSnapshotAnchorToBranch(snap(1, 'm2', new Date()), idMap, copiedMessages)).toBe(
      'new-m2'
    )
    expect(remapSnapshotAnchorToBranch(snap(1, '2', new Date()), idMap, copiedMessages)).toBe(
      'new-m2'
    )
  })

  it('remapBranchMessageParts rewrites compaction coveredUpToMessageId and drops out-of-range markers', () => {
    const idMap = new Map([
      ['m1', 'branch-m1'],
      ['m2', 'branch-m2'],
      ['m3', 'branch-m3']
    ])
    const parts = [
      { type: 'text', data: { text: '普通消息' } },
      {
        type: 'compaction',
        data: {
          snapshotId: 77,
          coveredUpToMessageId: 'm2',
          streamTranscript: '手札摘要',
          status: 'completed'
        }
      },
      {
        type: 'compaction',
        data: {
          snapshotId: 88,
          coveredUpToMessageId: 'm999',
          streamTranscript: '超出分叉范围的旧标记',
          status: 'completed'
        }
      }
    ]

    const remapped = remapBranchMessageParts(parts, idMap, copiedMessages)

    expect(remapped).toHaveLength(2)
    expect(remapped[0]).toEqual({ type: 'text', data: { text: '普通消息' } })
    expect(remapped[1]).toEqual({
      type: 'compaction',
      data: {
        coveredUpToMessageId: 'branch-m2',
        streamTranscript: '手札摘要',
        status: 'completed'
      }
    })
  })
})
