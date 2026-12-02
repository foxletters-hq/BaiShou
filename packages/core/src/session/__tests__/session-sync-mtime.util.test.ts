import { describe, expect, it, vi } from 'vitest'
import type { ISqlExecutor } from '@baishou/shared'
import { SettingsRepository } from '@baishou/database'
import {
  areSessionSyncMtimeMapsEqual,
  extractVaultFromSessionSyncMtimeKey,
  isSessionDiskStatUnchanged,
  loadSessionSyncMtimes,
  saveSessionSyncMtimes,
  SESSION_SYNC_MTIME_SETTING_KEY,
  sessionSyncMtimeKey
} from '../session-sync-mtime.util'

describe('session-sync-mtime.util', () => {
  it('builds and parses vault-scoped keys', () => {
    const key = sessionSyncMtimeKey('Work', 'sess-1')
    expect(key).toBe('Work/sess-1')
    expect(extractVaultFromSessionSyncMtimeKey(key)).toBe('Work')
    expect(extractVaultFromSessionSyncMtimeKey(sessionSyncMtimeKey(null, 's2'))).toBe('__default__')
  })

  it('compares disk mtime and size with 1ms tolerance', () => {
    const recorded = { mtimeMs: 1_700_000_000_000, size: 4096 }
    expect(isSessionDiskStatUnchanged(recorded, 1_700_000_000_000, 4096)).toBe(true)
    expect(isSessionDiskStatUnchanged(recorded, 1_700_000_000_001, 4096)).toBe(true)
    expect(isSessionDiskStatUnchanged(recorded, 1_700_000_000_500, 4096)).toBe(false)
    expect(isSessionDiskStatUnchanged(recorded, 1_700_000_000_000, 4097)).toBe(false)
    expect(isSessionDiskStatUnchanged(undefined, 1_700_000_000_000, 4096)).toBe(false)
  })

  it('compares maps accurately and persists compact tuples to system_settings', async () => {
    const stored = new Map<string, string>()
    const sqlExecutor: ISqlExecutor = {
      execute: vi.fn(async (stmt: string | { sql: string; args?: unknown[] }) => {
        const sql = typeof stmt === 'string' ? stmt : stmt.sql
        const args = typeof stmt === 'string' ? [] : (stmt.args ?? [])
        if (/SELECT/i.test(sql)) {
          const key = String(args[0] ?? '')
          const value = stored.get(key)
          return { rows: value !== undefined ? [{ value }] : [] }
        }
        stored.set(String(args[0] ?? ''), String(args[1] ?? ''))
        return { rows: [] }
      })
    }

    const entries = {
      'Personal/s1': { mtimeMs: 1_700_000_000_000, size: 1200 },
      'Work/s2': { mtimeMs: 1_700_000_005_000 }
    }
    await saveSessionSyncMtimes(sqlExecutor, entries)
    expect(stored.has(SESSION_SYNC_MTIME_SETTING_KEY)).toBe(true)

    const loaded = await loadSessionSyncMtimes(sqlExecutor)
    expect(loaded).toEqual(entries)
    expect(areSessionSyncMtimeMapsEqual(loaded, entries)).toBe(true)
    expect(
      areSessionSyncMtimeMapsEqual(loaded, {
        ...entries,
        'Work/s2': { mtimeMs: 1_700_000_009_000 }
      })
    ).toBe(false)
  })

  it('writes Unix-second updated_at and notifies SettingsRepository cache invalidation', async () => {
    const writtenUpdatedAt: number[] = []
    let rawValue = JSON.stringify({ v: 1 })
    const selectMock = vi.fn(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [{ value: rawValue }]
        })
      })
    }))
    const repo = new SettingsRepository({
      session: { client: { prepare: vi.fn() } },
      select: selectMock
    } as any)

    expect(await repo.get(SESSION_SYNC_MTIME_SETTING_KEY)).toEqual({ v: 1 })
    expect(selectMock).toHaveBeenCalledTimes(1)

    const sqlExecutor: ISqlExecutor = {
      execute: vi.fn(async (stmt: string | { sql: string; args?: unknown[] }) => {
        const args = typeof stmt === 'string' ? [] : (stmt.args ?? [])
        rawValue = String(args[1] ?? '{}')
        writtenUpdatedAt.push(Number(args[2]))
        return { rows: [] }
      })
    }

    await saveSessionSyncMtimes(sqlExecutor, {
      'Personal/s1': { mtimeMs: 1_700_000_000_000, size: 512 }
    })

    // updated_at 必须与 system_settings 表定义一致为 Unix 秒级时间戳
    expect(writtenUpdatedAt).toHaveLength(1)
    expect(writtenUpdatedAt[0]).toBeGreaterThan(1_700_000_000)
    expect(writtenUpdatedAt[0]).toBeLessThan(100_000_000_000)

    // 外部通知已失效 SettingsRepository 写穿缓存，再次读取重新查库并拿到最新值
    const refreshed = await repo.get(SESSION_SYNC_MTIME_SETTING_KEY)
    expect(selectMock).toHaveBeenCalledTimes(2)
    expect(refreshed).toEqual({ 'Personal/s1': [1_700_000_000_000, 512] })
  })

  it('tracks cold shard fingerprints and invalidates unchanged check when shards change', async () => {
    const stored = new Map<string, string>()
    const sqlExecutor: ISqlExecutor = {
      execute: vi.fn(async (stmt: string | { sql: string; args?: unknown[] }) => {
        const sql = typeof stmt === 'string' ? stmt : stmt.sql
        const args = typeof stmt === 'string' ? [] : (stmt.args ?? [])
        if (/SELECT/i.test(sql)) {
          const value = stored.get(String(args[0] ?? ''))
          return { rows: value !== undefined ? [{ value }] : [] }
        }
        stored.set(String(args[0] ?? ''), String(args[1] ?? ''))
        return { rows: [] }
      })
    }

    const recorded = {
      mtimeMs: 1_700_000_000_000,
      size: 4096,
      coldShards: 's1.part-0001'
    }
    expect(isSessionDiskStatUnchanged(recorded, 1_700_000_000_000, 4096, 's1.part-0001')).toBe(true)
    expect(
      isSessionDiskStatUnchanged(recorded, 1_700_000_000_000, 4096, 's1.part-0001,s1.part-0002')
    ).toBe(false)
    expect(isSessionDiskStatUnchanged(recorded, 1_700_000_000_000, 4096, undefined)).toBe(false)

    await saveSessionSyncMtimes(sqlExecutor, { 'Personal/s1': recorded })
    const loaded = await loadSessionSyncMtimes(sqlExecutor)
    expect(loaded).toEqual({ 'Personal/s1': recorded })
    expect(areSessionSyncMtimeMapsEqual(loaded, { 'Personal/s1': recorded })).toBe(true)
    expect(
      areSessionSyncMtimeMapsEqual(loaded, {
        'Personal/s1': { ...recorded, coldShards: 's1.part-0001,s1.part-0002' }
      })
    ).toBe(false)
  })
})
