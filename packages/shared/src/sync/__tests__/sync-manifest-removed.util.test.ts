import { describe, expect, it } from 'vitest'
import { SYNC_MANIFEST_REMOVED_MAX_ENTRIES } from '../../constants/incremental-sync.constants'
import type { SyncManifest } from '../../types/version-control.types'
import {
  finalizeIncrementalSyncManifest,
  normalizeSyncManifest,
  pruneSyncManifestRemoved,
  reconcileSyncManifestRemovedWithRemoteFiles,
  recordSyncManifestRemoved
} from '../sync-manifest-removed.util'
import type { MergeDecision } from '../three-way-merge'

const entry = { hash: 'h1', size: 10, lastModified: 100 }

function manifest(files: Record<string, typeof entry>): SyncManifest {
  return {
    version: 1,
    updatedAt: 1,
    deviceId: 'd',
    files,
    removed: {}
  }
}

describe('sync-manifest-removed.util', () => {
  it('recordSyncManifestRemoved overwrites same path', () => {
    let m = manifest({ 'a.md': entry })
    m = recordSyncManifestRemoved(m, 'a.md', entry, 'device-a', 1000)
    m = recordSyncManifestRemoved(m, 'a.md', { ...entry, hash: 'h2' }, 'device-b', 2000)
    expect(Object.keys(m.removed ?? {})).toHaveLength(1)
    expect(m.removed?.['a.md']?.hash).toBe('h2')
    expect(m.removed?.['a.md']?.removedAt).toBe(2000)
  })

  it('pruneSyncManifestRemoved keeps old entries without time-based expiry', () => {
    const now = 1_000_000
    let m = manifest({})
    m = recordSyncManifestRemoved(m, 'old.md', entry, 'd', now - 365 * 24 * 60 * 60 * 1000)
    m = recordSyncManifestRemoved(m, 'new.md', entry, 'd', now - 1000)
    m = pruneSyncManifestRemoved(m)
    expect(m.removed?.['old.md']).toBeDefined()
    expect(m.removed?.['new.md']).toBeDefined()
  })

  it('finalize keeps legacy vault settings from baseline remote', () => {
    const legacyPath = 'Personal/.baishou/settings/user_profile.json'
    const finalized = finalizeIncrementalSyncManifest({
      scanned: manifest({}),
      baselineRemote: manifest({ [legacyPath]: entry }),
      decisions: [],
      deviceId: 'd'
    })
    expect(finalized.files[legacyPath]).toEqual(entry)
  })

  it('finalize does not resurrect tombstoned legacy vault settings', () => {
    const legacyPath = 'Personal/.baishou/settings/user_profile.json'
    const baseline = manifest({ [legacyPath]: entry })
    baseline.removed = {
      [legacyPath]: { hash: 'h1', size: 10, removedAt: 200, deviceId: 'old' }
    }
    const finalized = finalizeIncrementalSyncManifest({
      scanned: manifest({}),
      baselineRemote: baseline,
      decisions: [],
      deviceId: 'd'
    })
    expect(finalized.files[legacyPath]).toBeUndefined()
  })

  it('pruneSyncManifestRemoved caps to max entries keeping newest', () => {
    const now = Date.now()
    const removed: NonNullable<SyncManifest['removed']> = {}
    for (let i = 0; i < SYNC_MANIFEST_REMOVED_MAX_ENTRIES + 50; i++) {
      removed[`file-${i}.md`] = {
        hash: 'h1',
        size: 10,
        removedAt: now - i,
        deviceId: 'd'
      }
    }
    const m = pruneSyncManifestRemoved({ ...manifest({}), removed })
    expect(Object.keys(m.removed ?? {}).length).toBe(SYNC_MANIFEST_REMOVED_MAX_ENTRIES)
    expect(m.removed?.['file-0.md']).toBeDefined()
    expect(m.removed?.['file-49.md']).toBeDefined()
    expect(m.removed?.[`file-${SYNC_MANIFEST_REMOVED_MAX_ENTRIES + 10}.md`]).toBeUndefined()
  })

  it('finalizeIncrementalSyncManifest records delete-remote and clears on upload', () => {
    const scanned = manifest({})
    const baseline = manifest({ 'gone.md': entry })
    const decisions: MergeDecision[] = [
      {
        filePath: 'gone.md',
        type: 'delete-remote',
        hash: entry.hash,
        size: entry.size,
        localEntry: null,
        remoteEntry: entry,
        ancestorEntry: entry
      },
      {
        filePath: 'new.md',
        type: 'upload',
        hash: entry.hash,
        size: entry.size,
        localEntry: entry,
        remoteEntry: null,
        ancestorEntry: null
      }
    ]
    const final = finalizeIncrementalSyncManifest({
      scanned: { ...scanned, files: { 'new.md': entry } },
      baselineRemote: baseline,
      decisions,
      deviceId: 'local-device',
      nowMs: 5000
    })
    expect(final.removed?.['gone.md']).toBeDefined()
    expect(final.removed?.['new.md']).toBeUndefined()
    expect(final.files['new.md']).toBeDefined()
    expect(final.files['gone.md']).toBeUndefined()
  })

  it('normalizeSyncManifest ensures removed object exists', () => {
    const raw = { version: 1, updatedAt: 0, deviceId: '', files: {} } as SyncManifest
    expect(normalizeSyncManifest(raw).removed).toEqual({})
  })

  it('reconcile keeps tombstone when remote file is not newer than removedAt', () => {
    const m: SyncManifest = {
      ...manifest({
        's.json': { hash: 'old', size: 1, lastModified: 1000 }
      }),
      removed: {
        's.json': { hash: 'old', size: 1, removedAt: 5000, deviceId: 'd' }
      }
    }
    const next = reconcileSyncManifestRemovedWithRemoteFiles(m, new Set(['s.json']))
    expect(next.removed?.['s.json']).toBeDefined()
  })

  it('reconcile clears tombstone when remote file is newer than removedAt beyond clock skew', () => {
    const m: SyncManifest = {
      ...manifest({
        's.json': { hash: 'new', size: 1, lastModified: 5000 + 2 * 60 * 1000 + 1 }
      }),
      removed: {
        's.json': { hash: 'old', size: 1, removedAt: 5000, deviceId: 'd' }
      }
    }
    const next = reconcileSyncManifestRemovedWithRemoteFiles(m, new Set(['s.json']))
    expect(next.removed?.['s.json']).toBeUndefined()
  })

  it('reconcile keeps tombstone when remote path exists but files entry is missing', () => {
    const m: SyncManifest = {
      ...manifest({}),
      removed: {
        's.json': { hash: 'old', size: 1, removedAt: 5000, deviceId: 'd' }
      }
    }
    const next = reconcileSyncManifestRemovedWithRemoteFiles(m, new Set(['s.json']))
    expect(next.removed?.['s.json']).toBeDefined()
  })

  it('omits mid-sync newly created files and mid-sync appended hashes from finalized manifest', () => {
    const syncedShard = 'Personal/Graph/nodes/2026-10.jsonl'
    const midSyncNewShard = 'Personal/Graph/nodes/2026-11.jsonl'
    const uploadedJournal = 'Personal/Journals/2026/11/18.md'
    const deferredLocalOnly = 'Personal/Journals/2026/11/readonly-draft.md'

    const h1 = '11111111111111111111111111111111'
    const h2 = '22222222222222222222222222222222'
    const u1 = '33333333333333333333333333333333'
    const u2 = '44444444444444444444444444444444'

    const baselineRemote = manifest({
      [syncedShard]: { hash: h1, size: 100, lastModified: 1000 }
    })
    const scanned = manifest({
      // 同步中途后台追加了节点，磁盘 hash 变为 h2
      [syncedShard]: { hash: h2, size: 150, lastModified: 2000 },
      // 同步中途新建的分片，尚未进入 decisions
      [midSyncNewShard]: { hash: h2, size: 80, lastModified: 2100 },
      // 上传后又被中途改写的日记，磁盘 hash 变为 u2
      [uploadedJournal]: { hash: u2, size: 120, lastModified: 2200 },
      // downloadOnly 转为 skip 的本地新文件
      [deferredLocalOnly]: { hash: u1, size: 40, lastModified: 1500 }
    })

    const decisions: MergeDecision[] = [
      {
        filePath: syncedShard,
        type: 'skip',
        hash: h1,
        size: 100,
        localEntry: { hash: h1, size: 100, lastModified: 1000 },
        remoteEntry: { hash: h1, size: 100, lastModified: 1000 },
        ancestorEntry: { hash: h1, size: 100, lastModified: 1000 }
      },
      {
        filePath: uploadedJournal,
        type: 'upload',
        hash: u1,
        size: 90,
        localEntry: { hash: u1, size: 90, lastModified: 1800 },
        remoteEntry: null,
        ancestorEntry: null
      },
      {
        filePath: deferredLocalOnly,
        type: 'skip',
        hash: u1,
        size: 40,
        localEntry: { hash: u1, size: 40, lastModified: 1500 },
        remoteEntry: null,
        ancestorEntry: null
      }
    ]

    const finalized = finalizeIncrementalSyncManifest({
      scanned,
      baselineRemote,
      decisions,
      deviceId: 'device-a'
    })

    // 中途新建的节点分片绝不能进最终 manifest（否则下轮会被误判 phantom -> delete-local）
    expect(finalized.files[midSyncNewShard]).toBeUndefined()
    // downloadOnly 延后的本地新文件不污染快照
    expect(finalized.files[deferredLocalOnly]).toBeUndefined()
    // 中途被追加改写的 skip / upload 文件只记录已与远端对齐的旧 hash，确保下轮继续上传增量尾部
    expect(finalized.files[syncedShard]?.hash).toBe(h1)
    expect(finalized.files[uploadedJournal]?.hash).toBe(u1)
  })
})
