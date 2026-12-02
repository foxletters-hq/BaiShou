import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { getPbtParams } from '../../__tests__/pbt.helper'
import { SYNC_MANIFEST_VERSION } from '../../constants/incremental-sync.constants'
import type {
  ManifestEntry,
  RemovedManifestEntry,
  SyncManifest
} from '../../types/version-control.types'
import { isIncrementalSyncProtectedRemotePath } from '../../utils/incremental-sync-scan.util'
import {
  SYNC_VIRTUAL_PATH_MAX_LENGTH,
  UnsafeSyncRelPathError,
  assertSafeSyncRelPath,
  isValidSyncVirtualRelPath
} from '../sync-rel-path.util'
import { threeWayMerge } from '../three-way-merge'

const normalSyncPathArb = fc.constantFrom(
  'Personal/Journals/2026/05/01.md',
  'Personal/Journals/2026/05/02.md',
  'Personal/Attachments/photo.png',
  'Work/Notebooks/plan.md',
  'vault_registry.json',
  '.baishou/settings/theme.json',
  'Personal/.baishou/vault.json',
  '.agents/skills/demo/SKILL.md'
)

const timestampArb = fc.oneof(
  fc.constantFrom(1_700_000_000_000, 1_700_000_060_000, 1_700_000_120_000, 1_700_000_300_000),
  fc.integer({ min: 1_700_000_000_000, max: 1_700_001_000_000 })
)

const entryArb: fc.Arbitrary<ManifestEntry> = fc.record({
  hash: fc.constantFrom('h-a', 'h-b', 'h-c', 'h-d'),
  size: fc.integer({ min: 0, max: 100_000 }),
  lastModified: timestampArb
})

const removedEntryArb: fc.Arbitrary<RemovedManifestEntry> = fc.record({
  hash: fc.constantFrom('h-a', 'h-b', 'h-c', 'h-d'),
  size: fc.integer({ min: 0, max: 100_000 }),
  removedAt: timestampArb,
  deviceId: fc.constant('device-remote-test')
})

function makeManifest(
  files: Record<string, ManifestEntry>,
  removed?: Record<string, RemovedManifestEntry>
): SyncManifest {
  return {
    version: SYNC_MANIFEST_VERSION,
    updatedAt: 1_700_001_000_000,
    deviceId: 'device-prop-test',
    files,
    ...(removed && Object.keys(removed).length > 0 ? { removed } : {})
  }
}

const filesMapArb = fc.dictionary(normalSyncPathArb, entryArb, { maxKeys: 8 })
const removedMapArb = fc.dictionary(normalSyncPathArb, removedEntryArb, { maxKeys: 4 })

describe('threeWayMerge (property-based)', () => {
  it('keeps decision hash/size consistent with chosen direction and source entry', () => {
    fc.assert(
      fc.property(filesMapArb, filesMapArb, filesMapArb, removedMapArb, (l, r, a, rem) => {
        const decisions = threeWayMerge(makeManifest(l), makeManifest(r, rem), makeManifest(a))

        for (const d of decisions) {
          if (d.type === 'upload') {
            expect(d.localEntry).not.toBeNull()
            expect(d.hash).toBe(d.localEntry!.hash)
            expect(d.size).toBe(d.localEntry!.size)
          } else if (d.type === 'download') {
            expect(d.remoteEntry).not.toBeNull()
            expect(d.hash).toBe(d.remoteEntry!.hash)
            expect(d.size).toBe(d.remoteEntry!.size)
          } else if (d.type === 'delete-local') {
            expect(d.localEntry).not.toBeNull()
            expect(d.hash).toBe(d.localEntry!.hash)
            expect(d.size).toBe(d.localEntry!.size)
          } else if (d.type === 'delete-remote') {
            expect(d.remoteEntry).not.toBeNull()
            expect(d.hash).toBe(d.remoteEntry!.hash)
            expect(d.size).toBe(d.remoteEntry!.size)
          } else if (d.type === 'conflict-resolved') {
            expect(d.direction === 'upload' || d.direction === 'download').toBe(true)
            const chosen = d.direction === 'upload' ? d.localEntry : d.remoteEntry
            expect(chosen).not.toBeNull()
            expect(d.hash).toBe(chosen!.hash)
            expect(d.size).toBe(chosen!.size)
          }
        }
      }),
      getPbtParams({ numRuns: 150 })
    )
  })

  it('produces identical decisions regardless of manifest key insertion order', () => {
    const reverseRecord = <T>(rec: Record<string, T>): Record<string, T> => {
      const out: Record<string, T> = {}
      for (const key of Object.keys(rec).reverse()) {
        out[key] = rec[key]!
      }
      return out
    }

    fc.assert(
      fc.property(filesMapArb, filesMapArb, filesMapArb, removedMapArb, (l, r, a, rem) => {
        const d1 = threeWayMerge(makeManifest(l), makeManifest(r, rem), makeManifest(a)).sort(
          (x, y) => x.filePath.localeCompare(y.filePath)
        )
        const d2 = threeWayMerge(
          makeManifest(reverseRecord(l)),
          makeManifest(reverseRecord(r), reverseRecord(rem)),
          makeManifest(reverseRecord(a))
        ).sort((x, y) => x.filePath.localeCompare(y.filePath))

        expect(d1).toEqual(d2)
      }),
      getPbtParams()
    )
  })

  it('always skips all normal paths when local and remote already converged to identical hashes', () => {
    fc.assert(
      fc.property(filesMapArb, filesMapArb, (converged, ancestor) => {
        const decisions = threeWayMerge(
          makeManifest(converged),
          makeManifest(converged),
          makeManifest(ancestor)
        )
        for (const d of decisions) {
          expect(d.type).toBe('skip')
        }
      }),
      getPbtParams()
    )
  })

  it('never silently deletes local offline modifications when remote deleted the file', () => {
    fc.assert(
      fc.property(normalSyncPathArb, entryArb, entryArb, (filePath, ancestorEntry, localEntry) => {
        fc.pre(localEntry.hash !== ancestorEntry.hash)
        const decisions = threeWayMerge(
          makeManifest({ [filePath]: localEntry }),
          makeManifest({}),
          makeManifest({ [filePath]: ancestorEntry })
        )
        expect(decisions).toHaveLength(1)
        expect(decisions[0]!.type).toBe('conflict-resolved')
        expect(decisions[0]!.direction).toBe('upload')
      }),
      getPbtParams()
    )
  })

  it('always prefers remote download for protected paths on first sync (no ancestor)', () => {
    fc.assert(
      fc.property(
        normalSyncPathArb.filter((p) => isIncrementalSyncProtectedRemotePath(p)),
        entryArb,
        entryArb,
        (filePath, localEntry, remoteEntry) => {
          fc.pre(localEntry.hash !== remoteEntry.hash)
          const decisions = threeWayMerge(
            makeManifest({ [filePath]: localEntry }),
            makeManifest({ [filePath]: remoteEntry }),
            makeManifest({})
          )
          expect(decisions).toHaveLength(1)
          expect(decisions[0]!.type).toBe('conflict-resolved')
          expect(decisions[0]!.direction).toBe('download')
          expect(decisions[0]!.hash).toBe(remoteEntry.hash)
          expect(decisions[0]!.size).toBe(remoteEntry.size)
        }
      ),
      getPbtParams()
    )
  })

  it('never uploads or downloads excluded temp, shard manifest, or runtime SQLite paths', () => {
    const excludedPathArb = fc.constantFrom(
      'Personal/Journals/note.md.tmp',
      'Personal/.baishou/shards.manifest.json',
      'Personal/.baishou/nodes.idmap.json',
      'Personal/.baishou/baishou_agent.db',
      'Personal/.baishou/baishou_agent.db-wal',
      'Personal/.baishou/baishou_agent.db-shm'
    )

    fc.assert(
      fc.property(
        excludedPathArb,
        fc.option(entryArb, { nil: null }),
        fc.option(entryArb, { nil: null }),
        fc.option(entryArb, { nil: null }),
        (filePath, local, remote, ancestor) => {
          const decisions = threeWayMerge(
            makeManifest(local ? { [filePath]: local } : {}),
            makeManifest(remote ? { [filePath]: remote } : {}),
            makeManifest(ancestor ? { [filePath]: ancestor } : {})
          )
          for (const d of decisions) {
            expect(d.type).not.toBe('upload')
            expect(d.type).not.toBe('download')
            expect(d.type).not.toBe('conflict-resolved')
          }
        }
      ),
      getPbtParams()
    )
  })
})

describe('sync-rel-path.util (property-based)', () => {
  const safeSegmentArb = fc.stringMatching(/^[a-zA-Z0-9_-]{1,16}$/)
  const safeRelPathArb = fc
    .array(safeSegmentArb, { minLength: 1, maxLength: 6 })
    .map((segs) => segs.join('/'))

  it('normalizes valid paths idempotently and always satisfies isValidSyncVirtualRelPath', () => {
    fc.assert(
      fc.property(
        safeRelPathArb,
        fc.boolean(),
        fc.boolean(),
        (path, useBackslash, leadingSlash) => {
          let input = useBackslash ? path.replace(/\//g, '\\') : path
          if (leadingSlash) input = `/${input}`

          const normalized = assertSafeSyncRelPath(input)
          expect(normalized).toBe(path)
          expect(assertSafeSyncRelPath(normalized)).toBe(normalized)
          expect(isValidSyncVirtualRelPath(normalized)).toBe(true)
        }
      ),
      getPbtParams()
    )
  })

  it('rejects any path with dot traversal, control chars, untrimmed segments, empty segments, drive prefixes or overlong length', () => {
    const unsafePathArb = fc.oneof(
      // 含 .. 或 . 段
      fc
        .tuple(safeSegmentArb, fc.constantFrom('.', '..'), safeSegmentArb)
        .map(([a, dot, b]) => `${a}/${dot}/${b}`),
      // 控制字符（含 \x00-\x1f 与 \x7f）
      fc
        .tuple(
          safeSegmentArb,
          fc.oneof(fc.integer({ min: 0, max: 31 }), fc.constant(127)),
          safeSegmentArb
        )
        .map(([a, code, b]) => `${a}/${String.fromCharCode(code)}${b}`),
      // 段首尾空白
      fc
        .tuple(safeSegmentArb, safeSegmentArb, fc.constantFrom(' ', '\t'))
        .map(([a, b, ws]) => `${a}/${ws}${b}`),
      // 空段 // 或尾随 /
      fc.tuple(safeSegmentArb, safeSegmentArb).map(([a, b]) => `${a}//${b}`),
      safeRelPathArb.map((p) => `${p}/`),
      // Windows 盘符绝对路径
      fc
        .tuple(fc.constantFrom('C', 'd', 'Z'), safeRelPathArb)
        .map(([drive, p]) => `${drive}:/${p}`),
      // 超过 1024 字符
      fc
        .integer({ min: SYNC_VIRTUAL_PATH_MAX_LENGTH + 1, max: SYNC_VIRTUAL_PATH_MAX_LENGTH + 64 })
        .map((len) => 'a'.repeat(len))
    )

    fc.assert(
      fc.property(unsafePathArb, (badPath) => {
        expect(() => assertSafeSyncRelPath(badPath)).toThrow(UnsafeSyncRelPathError)
        expect(isValidSyncVirtualRelPath(badPath)).toBe(false)
      }),
      getPbtParams({ numRuns: 150 })
    )
  })
})
