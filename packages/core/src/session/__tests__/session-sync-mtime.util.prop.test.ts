import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { ISqlExecutor } from '@baishou/shared'
import { getPbtParams } from '../../__tests__/pbt.helper'
import { SETTINGS_SYNC_EXCLUDED_KEYS } from '../../settings/settings-domain.util'
import {
  SESSION_SYNC_MTIME_SETTING_KEY,
  areSessionSyncMtimeMapsEqual,
  extractVaultFromSessionSyncMtimeKey,
  isSessionDiskStatUnchanged,
  loadSessionSyncMtimes,
  saveSessionSyncMtimes,
  sessionSyncMtimeKey,
  type SessionSyncMtimeEntry,
  type SessionSyncMtimeMap
} from '../session-sync-mtime.util'

const vaultNameArb = fc.stringMatching(/^[a-zA-Z0-9_\u4e00-\u9fa5 -]{1,16}$/).filter((s) => {
  const trimmed = s.trim()
  return trimmed.length > 0 && !trimmed.includes('/')
})

const fileIdArb = fc.stringMatching(/^[a-zA-Z0-9_(). -]{1,24}$/).filter((s) => s.trim().length > 0)

const finiteMtimeArb = fc.double({
  min: 1_000_000_000_000,
  max: 2_000_000_000_000,
  noNaN: true,
  noDefaultInfinity: true
})

const abnormalOrNormalSizeArb = fc.oneof(
  fc.constant(undefined),
  fc.constant(0),
  fc.integer({ min: -1024, max: -1 }),
  fc.integer({ min: 1, max: 16 * 1024 * 1024 }),
  fc.constant(Number.MAX_SAFE_INTEGER)
)

function createInMemorySettingsExecutor() {
  const store = new Map<string, string>()
  const sqlExecutor: ISqlExecutor = {
    execute: async (stmt) => {
      const sql = typeof stmt === 'string' ? stmt : stmt.sql
      const args = typeof stmt === 'string' ? [] : (stmt.args ?? [])
      if (/SELECT/i.test(sql)) {
        const key = String(args[0] ?? '')
        const value = store.get(key)
        return { rows: value !== undefined ? [{ value }] : [] }
      }
      if (/INSERT INTO system_settings/i.test(sql)) {
        store.set(String(args[0] ?? ''), String(args[1] ?? ''))
        return { rows: [], rowsAffected: 1 }
      }
      return { rows: [] }
    }
  }
  return { store, sqlExecutor }
}

describe('session-sync-mtime.util (property-based)', () => {
  it('excludes __session_sync_mtime_v1 from settings disk sync', () => {
    expect(SETTINGS_SYNC_EXCLUDED_KEYS.has(SESSION_SYNC_MTIME_SETTING_KEY)).toBe(true)
  })

  it('round-trips vault scope keys and normalizes duplicate whitespace-padded vault names', () => {
    fc.assert(
      fc.property(
        vaultNameArb,
        fileIdArb,
        fc.stringMatching(/^[ \t]{0,3}$/),
        fc.stringMatching(/^[ \t]{0,3}$/),
        (vault, fileId, padLeft, padRight) => {
          const canonical = sessionSyncMtimeKey(vault, fileId)
          const padded = sessionSyncMtimeKey(`${padLeft}${vault}${padRight}`, ` ${fileId} `)
          expect(padded).toBe(canonical)
          expect(extractVaultFromSessionSyncMtimeKey(canonical)).toBe(vault.trim())
        }
      ),
      getPbtParams({ numRuns: 100 })
    )
  })

  it('maps null, undefined, or whitespace-only vault names to __default__', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(null, undefined, '', '   ', '\t  '),
        fileIdArb,
        (blankVault, fileId) => {
          const key = sessionSyncMtimeKey(blankVault, fileId)
          expect(extractVaultFromSessionSyncMtimeKey(key)).toBe('__default__')
          expect(key).toBe(`__default__/${fileId.trim()}`)
        }
      ),
      getPbtParams({ numRuns: 60 })
    )
  })

  it('respects <= 1ms floating-point tolerance and detects > 1ms drift or cold-shard late arrival', () => {
    fc.assert(
      fc.property(
        finiteMtimeArb,
        fc.double({ min: -0.999, max: 0.999, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 1.001, max: 60_000, noNaN: true, noDefaultInfinity: true }),
        abnormalOrNormalSizeArb,
        (baseMtime, smallJitter, lateShardDelta, size) => {
          const recorded: SessionSyncMtimeEntry =
            size !== undefined ? { mtimeMs: baseMtime, size } : { mtimeMs: baseMtime }

          // 浮点 1ms 以内抖动且字节大小一致 → 判定未变更
          expect(isSessionDiskStatUnchanged(recorded, baseMtime + smallJitter, size)).toBe(true)

          // 冷分片晚到或磁盘 mtime 前进 > 1ms → 必然判定变更（不漏同步）
          expect(isSessionDiskStatUnchanged(recorded, baseMtime + lateShardDelta, size)).toBe(false)
          expect(isSessionDiskStatUnchanged(recorded, baseMtime - lateShardDelta, size)).toBe(false)
        }
      ),
      getPbtParams({ numRuns: 150 })
    )
  })

  it('detects abnormal byte size mutations and rejects non-finite or missing disk mtime', () => {
    fc.assert(
      fc.property(
        finiteMtimeArb,
        fc.integer({ min: -1024, max: 50_000_000 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.constantFrom(undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
        (mtime, recordedSize, sizeDelta, badMtime) => {
          const recorded: SessionSyncMtimeEntry = { mtimeMs: mtime, size: recordedSize }

          expect(isSessionDiskStatUnchanged(undefined, mtime, recordedSize)).toBe(false)
          expect(isSessionDiskStatUnchanged(recorded, badMtime, recordedSize)).toBe(false)
          expect(isSessionDiskStatUnchanged(recorded, mtime, recordedSize + sizeDelta)).toBe(false)
          expect(isSessionDiskStatUnchanged(recorded, mtime, recordedSize - sizeDelta)).toBe(false)
          // 任一侧未采集 size 时退化为仅按 mtime 容差比较
          expect(isSessionDiskStatUnchanged(recorded, mtime, undefined)).toBe(true)
          expect(isSessionDiskStatUnchanged({ mtimeMs: mtime }, mtime, recordedSize)).toBe(true)
        }
      ),
      getPbtParams({ numRuns: 120 })
    )
  })

  it('satisfies equivalence invariants on areSessionSyncMtimeMapsEqual regardless of key order', () => {
    const entryArb = fc.record({
      mtimeMs: fc.integer({ min: 0, max: 2_000_000_000_000 }),
      size: abnormalOrNormalSizeArb
    })
    const pairsArb = fc.uniqueArray(fc.tuple(vaultNameArb, fileIdArb, entryArb), {
      selector: ([v, f]) => sessionSyncMtimeKey(v, f),
      minLength: 0,
      maxLength: 20
    })

    fc.assert(
      fc.property(pairsArb, (items) => {
        const forward: SessionSyncMtimeMap = {}
        const reversed: SessionSyncMtimeMap = {}
        for (const [v, f, entry] of items) {
          const key = sessionSyncMtimeKey(v, f)
          forward[key] =
            entry.size !== undefined
              ? { mtimeMs: entry.mtimeMs, size: entry.size }
              : { mtimeMs: entry.mtimeMs }
        }
        for (let i = items.length - 1; i >= 0; i -= 1) {
          const [v, f, entry] = items[i]!
          const key = sessionSyncMtimeKey(v, f)
          reversed[key] =
            entry.size !== undefined
              ? { mtimeMs: entry.mtimeMs, size: entry.size }
              : { mtimeMs: entry.mtimeMs }
        }

        expect(areSessionSyncMtimeMapsEqual(forward, forward)).toBe(true)
        expect(areSessionSyncMtimeMapsEqual(forward, reversed)).toBe(true)
        expect(areSessionSyncMtimeMapsEqual(reversed, forward)).toBe(true)

        if (items.length > 0) {
          const firstKey = sessionSyncMtimeKey(items[0]![0], items[0]![1])
          const mutated: SessionSyncMtimeMap = {
            ...forward,
            [firstKey]: {
              ...forward[firstKey]!,
              mtimeMs: forward[firstKey]!.mtimeMs + 1
            }
          }
          expect(areSessionSyncMtimeMapsEqual(forward, mutated)).toBe(false)
          expect(areSessionSyncMtimeMapsEqual(mutated, forward)).toBe(false)
        }
      }),
      getPbtParams({ numRuns: 100 })
    )
  })

  it('persists compact tuples idempotently and preserves 1ms-tolerance match after float rounding', async () => {
    const rawEntryArb = fc.record({
      vault: vaultNameArb,
      fileId: fileIdArb,
      mtimeMs: finiteMtimeArb,
      size: fc.oneof(
        abnormalOrNormalSizeArb,
        fc.constant(Number.NaN),
        fc.constant(Number.POSITIVE_INFINITY)
      )
    })

    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(rawEntryArb, {
          selector: (item) => sessionSyncMtimeKey(item.vault, item.fileId),
          minLength: 0,
          maxLength: 15
        }),
        async (items) => {
          const { sqlExecutor } = createInMemorySettingsExecutor()
          const input: SessionSyncMtimeMap = {
            '   ': { mtimeMs: 1_700_000_000_000, size: 100 },
            'Vault/non-finite': { mtimeMs: Number.NaN, size: 100 }
          }
          for (const item of items) {
            const key = sessionSyncMtimeKey(item.vault, item.fileId)
            input[key] =
              item.size !== undefined
                ? { mtimeMs: item.mtimeMs, size: item.size }
                : { mtimeMs: item.mtimeMs }
          }

          await saveSessionSyncMtimes(sqlExecutor, input)
          const loaded1 = await loadSessionSyncMtimes(sqlExecutor)

          // 过滤空白键和非有限 mtime
          expect(loaded1['   ']).toBeUndefined()
          expect(loaded1['Vault/non-finite']).toBeUndefined()
          expect(Object.keys(loaded1)).toHaveLength(items.length)

          for (const item of items) {
            const key = sessionSyncMtimeKey(item.vault, item.fileId)
            const stored = loaded1[key]
            expect(stored).toBeDefined()
            expect(stored!.mtimeMs).toBe(Math.round(item.mtimeMs))
            const expectedSize =
              item.size !== undefined && Number.isFinite(item.size) ? item.size : undefined
            expect(stored!.size).toBe(expectedSize)
            // 浮点 mtime 经 Math.round 落库后仍满足 <= 1ms 容差匹配
            expect(isSessionDiskStatUnchanged(stored, item.mtimeMs, expectedSize)).toBe(true)
          }

          // 二次保存与回读严格幂等
          await saveSessionSyncMtimes(sqlExecutor, loaded1)
          const loaded2 = await loadSessionSyncMtimes(sqlExecutor)
          expect(areSessionSyncMtimeMapsEqual(loaded1, loaded2)).toBe(true)
        }
      ),
      getPbtParams({ numRuns: 60 })
    )
  })

  it('recovers gracefully to empty map on malformed JSON or non-object payloads', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.constant(''),
          fc.constant('   '),
          fc.constant('{invalid-json'),
          fc.constant('[]'),
          fc.constant('null'),
          fc.constant('42'),
          fc.constant('"text"')
        ),
        async (corruptedRaw) => {
          const { store, sqlExecutor } = createInMemorySettingsExecutor()
          store.set(SESSION_SYNC_MTIME_SETTING_KEY, corruptedRaw)
          expect(await loadSessionSyncMtimes(sqlExecutor)).toEqual({})
        }
      ),
      getPbtParams({ numRuns: 30 })
    )
  })
})
