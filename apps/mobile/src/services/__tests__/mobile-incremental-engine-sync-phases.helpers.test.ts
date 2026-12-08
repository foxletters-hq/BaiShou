import { describe, expect, it } from 'vitest'
import type { SyncManifest } from '@baishou/shared'
import {
  planMobileThreeWaySyncDecisions,
  resolveDecisionProgressAction,
  type MobileThreeWayDecision
} from '../mobile-incremental-engine-sync-phases.helpers'

function makeManifest(files: SyncManifest['files']): SyncManifest {
  return {
    version: 2,
    deviceId: 'dev-demo',
    updatedAt: 1_700_000_000_000,
    files
  }
}

function makeEntry(hash: string, lastModified: number, size = 64) {
  return { hash, lastModified, size }
}

describe('mobile-incremental-engine-sync-phases.helpers', () => {
  it('maps every merge decision type and conflict direction to the expected progress action', () => {
    const cases: Array<[MobileThreeWayDecision, ReturnType<typeof resolveDecisionProgressAction>]> =
      [
        [
          { type: 'upload', filePath: 'Personal/Journals/2026-12-01.md', reason: 'new' } as any,
          'upload'
        ],
        [
          {
            type: 'conflict-resolved',
            direction: 'upload',
            filePath: 'Personal/Journals/2026-12-01.md'
          } as any,
          'upload'
        ],
        [
          { type: 'download', filePath: 'Personal/Journals/2026-12-01.md', reason: 'new' } as any,
          'download'
        ],
        [
          {
            type: 'conflict-resolved',
            direction: 'download',
            filePath: 'Personal/Journals/2026-12-01.md'
          } as any,
          'download'
        ],
        [{ type: 'delete-remote', filePath: 'Personal/Journals/old.md' } as any, 'delete'],
        [{ type: 'delete-local', filePath: 'Personal/Journals/old.md' } as any, 'delete'],
        [{ type: 'skip', filePath: 'Personal/Journals/same.md' } as any, 'skip']
      ]

    for (const [decision, expected] of cases) {
      expect(resolveDecisionProgressAction(decision)).toBe(expected)
    }
  })

  it('orders attachment assets before primary markdown files and downgrades outbound mutations under downloadOnly', () => {
    const t0 = 1_700_000_000_000
    const t1 = t0 + 10_000
    const t2 = t0 + 20_000

    const ancestor = makeManifest({
      'Personal/Journals/2026/12/2026-12-01.md': makeEntry('h-base-doc', t0),
      'Personal/Journals/2026/12/2026-12-02.md': makeEntry('h-deleted-local', t0),
      'Personal/Journals/2026/12/2026-12-03.md': makeEntry('h-deleted-remote', t0),
      'Personal/Journals/2026/12/2026-12-04.md': makeEntry('h-conflict-up-base', t0),
      'Personal/Journals/2026/12/2026-12-06.md': makeEntry('h-conflict-down-base', t0)
    })

    const local = makeManifest({
      // 本地新增附件 + 本地修改正文 -> upload
      'Personal/Attachments/photo.jpg': makeEntry('h-local-asset', t1, 2048),
      'Personal/Journals/2026/12/2026-12-01.md': makeEntry('h-local-edited', t1),
      // 2026-12-02.md 本地已删 -> delete-remote
      // 2026-12-03.md 本地未改、远端已删 -> delete-local
      'Personal/Journals/2026/12/2026-12-03.md': makeEntry('h-deleted-remote', t0),
      // 2026-12-04.md 双向并发改且本地更新 -> conflict-resolved (upload)
      'Personal/Journals/2026/12/2026-12-04.md': makeEntry('h-local-newer', t2),
      // 2026-12-06.md 双向并发改且远端更新 -> conflict-resolved (download)
      'Personal/Journals/2026/12/2026-12-06.md': makeEntry('h-local-older', t1)
    })

    const remote = makeManifest({
      'Personal/Journals/2026/12/2026-12-01.md': makeEntry('h-base-doc', t0),
      'Personal/Journals/2026/12/2026-12-02.md': makeEntry('h-deleted-local', t0),
      // 远端新增附件 + 远端新增日记 -> download
      'Personal/Attachments/remote.png': makeEntry('h-remote-asset', t1, 1024),
      'Personal/Journals/2026/12/2026-12-05.md': makeEntry('h-remote-new', t1),
      // 2026-12-04.md 远端较旧修改 -> conflict-resolved (upload)
      'Personal/Journals/2026/12/2026-12-04.md': makeEntry('h-remote-older', t1),
      // 2026-12-06.md 远端较新修改 -> conflict-resolved (download)
      'Personal/Journals/2026/12/2026-12-06.md': makeEntry('h-remote-newer', t2)
    })

    // 1) 正常双向模式：附件排在正文之前，全部上传/下载/删除均计入 actionableTotal
    const normalPlan = planMobileThreeWaySyncDecisions({
      localManifest: local,
      remoteManifest: remote,
      ancestorSnapshot: ancestor,
      previousLocalManifest: ancestor,
      allowedVaultDirNames: new Set(['Personal']),
      protectedDeleteRemotePaths: new Set()
    })

    const assetIdx = normalPlan.sortedDecisions.findIndex(
      (d) => d.filePath === 'Personal/Attachments/remote.png'
    )
    const primaryIdx = normalPlan.sortedDecisions.findIndex(
      (d) => d.filePath === 'Personal/Journals/2026/12/2026-12-05.md'
    )
    expect(assetIdx).toBeGreaterThanOrEqual(0)
    expect(primaryIdx).toBeGreaterThan(assetIdx)
    expect(normalPlan.actionableTotal).toBe(8)

    // 2) 只读宽限期 downloadOnly 模式：所有 upload / delete-remote / conflict(upload) 降级为 skip，仅保留下载、conflict(download) 与本地删除
    const pullOnlyPlan = planMobileThreeWaySyncDecisions({
      localManifest: local,
      remoteManifest: remote,
      ancestorSnapshot: ancestor,
      previousLocalManifest: ancestor,
      allowedVaultDirNames: new Set(['Personal']),
      protectedDeleteRemotePaths: new Set(),
      runOptions: { downloadOnly: true }
    })

    const byPath = new Map(pullOnlyPlan.sortedDecisions.map((d) => [d.filePath, d]))
    expect(byPath.get('Personal/Attachments/photo.jpg')?.type).toBe('skip')
    expect(byPath.get('Personal/Journals/2026/12/2026-12-01.md')?.type).toBe('skip')
    expect(byPath.get('Personal/Journals/2026/12/2026-12-02.md')?.type).toBe('skip')
    expect(byPath.get('Personal/Journals/2026/12/2026-12-04.md')?.type).toBe('skip')
    expect(byPath.get('Personal/Attachments/remote.png')?.type).toBe('download')
    expect(byPath.get('Personal/Journals/2026/12/2026-12-05.md')?.type).toBe('download')
    expect(byPath.get('Personal/Journals/2026/12/2026-12-03.md')?.type).toBe('delete-local')
    expect(byPath.get('Personal/Journals/2026/12/2026-12-06.md')?.type).toBe('conflict-resolved')
    expect(pullOnlyPlan.actionableTotal).toBe(4)
  })
})
