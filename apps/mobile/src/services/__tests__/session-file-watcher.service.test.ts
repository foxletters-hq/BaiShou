import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const {
  mockIsAgentStreamSessionBusy,
  mockWaitForExpoAgentDatabaseIdle,
  mockInvalidateMobileSessionCache
} = vi.hoisted(() => ({
  mockIsAgentStreamSessionBusy: vi.fn<(sessionId?: string | null) => boolean>(() => false),
  mockWaitForExpoAgentDatabaseIdle: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  mockInvalidateMobileSessionCache: vi.fn()
}))

vi.mock('@baishou/ai', () => ({
  isAgentStreamSessionBusy: mockIsAgentStreamSessionBusy
}))

vi.mock('@baishou/database', () => ({
  isExpoSqliteNativeUnavailableError: () => false,
  isSqliteDatabaseLockedError: () => false,
  runWithSqliteBusyRetry: async <T>(fn: () => Promise<T>) => fn(),
  waitForExpoAgentDatabaseIdle: mockWaitForExpoAgentDatabaseIdle
}))

vi.mock('../mobile-diagnostic-log.service', () => ({
  appendDiagnosticBreadcrumb: vi.fn()
}))

vi.mock('../../utils/mobile-session-cache', () => ({
  invalidateMobileSessionCache: mockInvalidateMobileSessionCache
}))

import {
  SessionFileWatcherService,
  createMobileSessionDiskPersistenceHooks,
  sessionFileWatcher
} from '../session-file-watcher.service'

describe('SessionFileWatcherService', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockIsAgentStreamSessionBusy.mockReset()
    mockIsAgentStreamSessionBusy.mockReturnValue(false)
    mockWaitForExpoAgentDatabaseIdle.mockReset()
    mockWaitForExpoAgentDatabaseIdle.mockResolvedValue(undefined)
    mockInvalidateMobileSessionCache.mockReset()
  })

  afterEach(() => {
    sessionFileWatcher.stop()
    vi.useRealTimers()
  })

  it('does not record stale mtime while disk persistence is in-flight, then records settled mtime while suppressed during streaming', async () => {
    const watcher = new SessionFileWatcherService()
    let currentMtime = 1000
    let pendingPersistence = true
    let streamBusy = true
    const syncSessionFile = vi.fn().mockResolvedValue(undefined)

    const deps = {
      sessionFileService: {} as never,
      sessionSyncService: { syncSessionFile } as never,
      fileSystem: {
        readdir: vi.fn().mockResolvedValue(['sess-1.json']),
        stat: vi.fn().mockImplementation(async () => ({
          mtimeMs: currentMtime,
          size: 512
        }))
      } as never,
      sessionManager: {
        hasPendingDiskPersistence: vi.fn(() => pendingPersistence)
      }
    }

    mockIsAgentStreamSessionBusy.mockImplementation(() => streamBusy)

    watcher.start('/vault/Sessions', deps)
    watcher.suppressSession('sess-1', 20000)

    // 第 1 轮：onBeforeWrite 已触发抑制，但 writeSession 仍在执行中（mtime 仍是旧值 1000）
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).not.toHaveBeenCalled()

    // 写盘完成：mtime 更新为 2000，pendingPersistence 变为 false，但流式仍在继续（streamBusy = true）
    currentMtime = 2000
    pendingPersistence = false
    watcher.suppressSession('sess-1', 20000)

    // 第 2 轮：写盘已落定且处于抑制窗口内，即使 streamBusy 为 true 也应记录新 mtime=2000
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).not.toHaveBeenCalled()

    // 流式结束且抑制窗口过期后，文件 mtime 仍为 2000，不应把本端刚写完的文件误判为外部改动回灌 SQLite
    streamBusy = false
    vi.advanceTimersByTime(25000)
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).not.toHaveBeenCalled()

    watcher.stop()
  })

  it('seeds existing files as baseline on first tick without resyncing unchanged archives', async () => {
    const watcher = new SessionFileWatcherService()
    const syncSessionFile = vi.fn().mockResolvedValue(undefined)
    let mtimeB = 2000

    const deps = {
      sessionFileService: {} as never,
      sessionSyncService: { syncSessionFile } as never,
      fileSystem: {
        readdir: vi.fn().mockResolvedValue(['legacy-a.json', 'legacy-b.json']),
        stat: vi.fn().mockImplementation(async (fp: string) => ({
          mtimeMs: fp.endsWith('legacy-b.json') ? mtimeB : 1000,
          size: 4096
        }))
      } as never,
      sessionManager: {
        hasPendingDiskPersistence: vi.fn(() => false)
      }
    }

    watcher.start('/vault/Sessions', deps)

    // 首轮 tick 仅记录基线 mtime，不触发任何存量会话全量同步
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).not.toHaveBeenCalled()

    // 第 2 轮未变化仍不触发
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).not.toHaveBeenCalled()

    // 仅当后续外部修改了某个文件 mtime，才只同步那 1 个会话
    mtimeB = 3000
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).toHaveBeenCalledTimes(1)
    expect(syncSessionFile).toHaveBeenCalledWith('legacy-b')

    watcher.stop()
  })

  it('re-checks suppression and pending persistence after waitForExpoAgentDatabaseIdle before syncing', async () => {
    const watcher = new SessionFileWatcherService()
    const syncSessionFile = vi.fn().mockResolvedValue(undefined)
    let tickWaitCalls = 0
    let currentMtime = 3000

    const deps = {
      sessionFileService: {} as never,
      sessionSyncService: { syncSessionFile } as never,
      fileSystem: {
        readdir: vi.fn().mockResolvedValue(['sess-2.json']),
        stat: vi.fn().mockImplementation(async () => ({
          mtimeMs: currentMtime,
          size: 256
        }))
      } as never,
      sessionManager: {
        hasPendingDiskPersistence: vi.fn(() => false)
      }
    }

    watcher.start('/vault/Sessions', deps)
    // 首轮先建立基线
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).not.toHaveBeenCalled()

    // 第 2 轮文件 mtime 变化，模拟在 syncSessionFileQuiet 等待数据库空闲期间，本端触发了写盘抑制
    currentMtime = 4000
    tickWaitCalls = 0
    mockWaitForExpoAgentDatabaseIdle.mockImplementation(async () => {
      tickWaitCalls += 1
      if (tickWaitCalls === 2) {
        watcher.suppressSession('sess-2', 20000)
      }
    })

    await (watcher as unknown as { tick: () => Promise<void> }).tick()

    expect(syncSessionFile).not.toHaveBeenCalled()
    watcher.stop()
  })

  it('wires both onBeforeWrite and onAfterWrite to suppressSession', () => {
    const spy = vi.spyOn(sessionFileWatcher, 'suppressSession')
    const hooks = createMobileSessionDiskPersistenceHooks()

    hooks.onBeforeWrite?.('sess-hook', 'sess-hook')
    hooks.onAfterWrite?.('sess-hook', 'sess-hook')

    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy).toHaveBeenNthCalledWith(1, 'sess-hook')
    expect(spy).toHaveBeenNthCalledWith(2, 'sess-hook')
    spy.mockRestore()
  })

  it('records baseline mtime on cold scan without overwriting SQLite when SQLite updatedAt is newer or equal', async () => {
    const watcher = new SessionFileWatcherService()
    const syncSessionFile = vi.fn().mockResolvedValue(undefined)
    let currentMtime = 5_000

    const deps = {
      sessionFileService: {} as never,
      sessionSyncService: { syncSessionFile } as never,
      fileSystem: {
        readdir: vi.fn().mockResolvedValue(['sess-cold.json']),
        stat: vi.fn().mockImplementation(async () => ({
          mtimeMs: currentMtime,
          size: 512
        }))
      } as never,
      sessionManager: {
        hasPendingDiskPersistence: vi.fn(() => false),
        getSessionById: vi.fn(async () => ({
          updatedAt: new Date(6_000)
        }))
      }
    }

    watcher.start('/vault/Sessions', deps)
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).not.toHaveBeenCalled()

    // External modification updates disk mtime past SQLite updatedAt -> should sync
    currentMtime = 9_000
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).toHaveBeenCalledTimes(1)
    expect(syncSessionFile).toHaveBeenCalledWith('sess-cold')

    watcher.stop()
  })

  it('maps .part-XXXX.json cold shards to parent sessionId and defers orphan cold shard until main JSON arrives', async () => {
    const watcher = new SessionFileWatcherService()
    const syncSessionFile = vi.fn().mockResolvedValue(undefined)
    let dirFiles = ['sess-sharded.part-0001.json']

    const deps = {
      sessionFileService: {} as never,
      sessionSyncService: { syncSessionFile } as never,
      fileSystem: {
        readdir: vi.fn().mockImplementation(async () => dirFiles),
        stat: vi.fn().mockResolvedValue({
          mtimeMs: 12_000,
          size: 1024
        })
      } as never,
      sessionManager: {
        hasPendingDiskPersistence: vi.fn(() => false)
      }
    }

    watcher.start('/vault/Sessions', deps)

    // 1. 分片先于主文件到达：暂不同步，更绝不会把 sess-sharded.part-0001 当成独立会话
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).not.toHaveBeenCalled()

    // 2. 主文件与第二分片到达：合并触发一次主 sessionId 同步，绝不触发 .part-0001
    dirFiles = ['sess-sharded.part-0001.json', 'sess-sharded.part-0002.json', 'sess-sharded.json']
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).toHaveBeenCalledTimes(1)
    expect(syncSessionFile).toHaveBeenCalledWith('sess-sharded')

    watcher.stop()
  })

  it('seeds baseline immediately after start() so files written within the first 8 seconds are detected and invalidate session cache', async () => {
    const watcher = new SessionFileWatcherService()
    const syncSessionFile = vi.fn().mockResolvedValue(undefined)
    let dirFiles = ['legacy-a.json']
    const mtimeByFile = new Map<string, number>([['legacy-a.json', 1_000]])

    const deps = {
      sessionFileService: {} as never,
      sessionSyncService: { syncSessionFile } as never,
      fileSystem: {
        readdir: vi.fn().mockImplementation(async () => dirFiles),
        stat: vi.fn().mockImplementation(async (fp: string) => {
          const name = fp.split('/').pop() ?? ''
          return {
            mtimeMs: mtimeByFile.get(name) ?? 1_000,
            size: 512
          }
        })
      } as never,
      sessionManager: {
        hasPendingDiskPersistence: vi.fn(() => false),
        getSessionById: vi.fn(async () => null)
      }
    }

    watcher.start('/vault/Sessions', deps)

    // 远早于 8s interval：启动后立刻建立初始基线，不把存量 legacy-a 当新改动重写
    await vi.advanceTimersByTimeAsync(10)
    expect(syncSessionFile).not.toHaveBeenCalled()

    // 模拟启动后第 2 秒（原 8s 盲区内）同步落盘新会话文件
    await vi.advanceTimersByTimeAsync(2_000)
    dirFiles = ['legacy-a.json', 'remote-new.json']
    mtimeByFile.set('remote-new.json', 1_500)

    // 第 8 秒首个 interval tick 到来时，应检出 remote-new 并失效其移动端会话缓存
    await vi.advanceTimersByTimeAsync(6_000)
    expect(syncSessionFile).toHaveBeenCalledTimes(1)
    expect(syncSessionFile).toHaveBeenCalledWith('remote-new')
    expect(mockInvalidateMobileSessionCache).toHaveBeenCalledWith('remote-new')

    watcher.stop()
  })

  it('recordOwnWrite updates baseline mtime immediately so post-20s foreground resume never loops back into SQLite even when diskMtimeMs > dbUpdatedMs', async () => {
    const watcher = new SessionFileWatcherService()
    const syncSessionFile = vi.fn().mockResolvedValue(undefined)
    let currentMtime = 10_000

    const deps = {
      sessionFileService: {
        getCachedColdShardFileNames: vi.fn(() => ['sess-loop.part-0001.json'])
      } as never,
      sessionSyncService: { syncSessionFile } as never,
      fileSystem: {
        readdir: vi.fn().mockResolvedValue(['sess-loop.json', 'sess-loop.part-0001.json']),
        stat: vi.fn().mockImplementation(async (fp: string) => ({
          mtimeMs: fp.endsWith('.part-0001.json') ? 9_500 : currentMtime,
          size: 2048
        }))
      } as never,
      sessionManager: {
        hasPendingDiskPersistence: vi.fn(() => false),
        // SQLite updatedAt 早于磁盘落盘完成时间（真实异步写盘常见场景）
        getSessionById: vi.fn(async () => ({
          updatedAt: new Date(19_800)
        }))
      }
    }

    watcher.start('/vault/Sessions', deps)
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).not.toHaveBeenCalled()

    // 模拟本端写盘完成（磁盘 mtime=20_500 > dbUpdatedMs=19_800），随后 App 切后台超过 20s 期间未触发任何 tick
    currentMtime = 20_500
    watcher.suppressSession('sess-loop', 20_000)
    await watcher.recordOwnWrite('sess-loop')

    // 25s 后抑制窗口过期回到前台，绝不应把本端刚写完的 JSON 误判为外部改动而全量 upsertAggregate
    await vi.advanceTimersByTimeAsync(25_000)
    await watcher.waitUntilIdle()
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).not.toHaveBeenCalled()

    // 后续真正的外部跨端同步修改 mtime=30_000 仍能被精准检出
    currentMtime = 30_000
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).toHaveBeenCalledTimes(1)
    expect(syncSessionFile).toHaveBeenCalledWith('sess-loop')

    watcher.stop()
  })

  it('wires shouldDeferDebouncedFlush hook to active stream guard', () => {
    const hooks = createMobileSessionDiskPersistenceHooks()
    mockIsAgentStreamSessionBusy.mockReturnValueOnce(true).mockReturnValueOnce(false)
    expect(hooks.shouldDeferDebouncedFlush?.('sess-busy')).toBe(true)
    expect(hooks.shouldDeferDebouncedFlush?.('sess-idle')).toBe(false)
  })

  it('maintains zero loop-back resync across streaming + 8 cold shards + >25s background suspend/resume', async () => {
    const watcher = new SessionFileWatcherService()
    const syncSessionFile = vi.fn().mockResolvedValue(undefined)
    const shardNames = Array.from(
      { length: 8 },
      (_, idx) => `sess-1m.part-${String(idx + 1).padStart(4, '0')}.json`
    )
    const mtimeByFile = new Map<string, number>([
      ['sess-1m.json', 10_000],
      ...shardNames.map((n, i) => [n, 8_000 + i * 10] as [string, number])
    ])

    let streamBusy = true
    mockIsAgentStreamSessionBusy.mockImplementation(() => streamBusy)

    const deps = {
      sessionFileService: {
        getCachedColdShardFileNames: vi.fn(() => shardNames)
      } as never,
      sessionSyncService: { syncSessionFile } as never,
      fileSystem: {
        readdir: vi.fn().mockResolvedValue(['sess-1m.json', ...shardNames]),
        stat: vi.fn().mockImplementation(async (fp: string) => {
          const name = fp.split('/').pop() ?? ''
          return { mtimeMs: mtimeByFile.get(name) ?? 10_000, size: 128_000 }
        })
      } as never,
      sessionManager: {
        hasPendingDiskPersistence: vi.fn(() => false),
        getSessionById: vi.fn(async () => ({ updatedAt: new Date(24_000) }))
      }
    }

    watcher.start('/vault/Sessions', deps)
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).not.toHaveBeenCalled()

    // Simulate own write completing during streaming (both main file and newly sealed shard #8 update mtime > dbUpdatedAt)
    mtimeByFile.set('sess-1m.json', 25_000)
    mtimeByFile.set(shardNames[7]!, 25_000)
    watcher.suppressSession('sess-1m', 20_000)
    await watcher.recordOwnWrite('sess-1m')

    // Simulate App backgrounded for 30s (> 20s suppression window) and stream finishes
    streamBusy = false
    await vi.advanceTimersByTimeAsync(30_000)
    await watcher.waitUntilIdle()
    await (watcher as unknown as { tick: () => Promise<void> }).tick()

    // Zero loop-back sync into SQLite!
    expect(syncSessionFile).not.toHaveBeenCalled()

    // Genuine external cloud sync modifying shard #8 later is still caught immediately
    mtimeByFile.set(shardNames[7]!, 60_000)
    await (watcher as unknown as { tick: () => Promise<void> }).tick()
    expect(syncSessionFile).toHaveBeenCalledTimes(1)
    expect(syncSessionFile).toHaveBeenCalledWith('sess-1m')

    watcher.stop()
  })
})
