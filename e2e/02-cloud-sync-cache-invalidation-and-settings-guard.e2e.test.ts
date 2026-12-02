import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  NodeFileSystem,
  SessionFileService,
  SessionManagerService,
  SessionSyncService,
  SettingsFileService,
  SettingsManagerService,
  SETTINGS_SYNC_EXCLUDED_KEYS,
  groupSettingsByDomainFile
} from '@baishou/core'
import { SessionRepository, SettingsRepository } from '@baishou/database'
import { deriveLegacyVaultId } from '@baishou/shared'
import { initMobileCacheCoordinator } from '../apps/mobile/src/cache/mobile-cache-coordinator'
import { runMobileIncrementalAfterSync } from '../apps/mobile/src/services/mobile-incremental-sync-after.util'
import { SessionFileWatcherService } from '../apps/mobile/src/services/session-file-watcher.service'
import { mapSessionMessageFromDb } from '../apps/mobile/src/utils/map-session-message.util'
import {
  captureMobileSessionCacheToken,
  clearAllMobileSessionCaches,
  mobileSessionMessageCache,
  mobileSessionMetaCache
} from '../apps/mobile/src/utils/mobile-session-cache'
import {
  AGENT_FTS_ROWID_SYNC_VERSION,
  AGENT_FTS_ROWID_SYNC_VERSION_KEY
} from '../packages/database/src/agent-fts-migration'
import {
  createRealAgentSqliteContext,
  type RealAgentSqliteContext
} from '../benchmarks/helpers/real-sqlite.helper'
import { TempStoragePathService } from '../benchmarks/helpers/test-storage-path.service'

/**
 * E2E 场景 2（P0）：
 * 双端「云同步拉取远端会话变更 → 移动端切入已缓存会话」实时失效 +
 * 验证 `__agent_fts_rowid_sync_version` / `__agent_schema_compat_version` 等内部迁移键
 * 绝不写入 `.baishou/settings/*.json`，不触发二次空同步。
 */
describe('E2E Scenario 2 (P0): Cloud sync pulls remote session change -> real-time cache invalidation & internal migration key sync isolation', () => {
  const vaultName = 'Personal'
  const vaultId = deriveLegacyVaultId(vaultName)

  let sqliteCtx: RealAgentSqliteContext
  let tempFsRoot: string
  let nodeFs: NodeFileSystem
  let pathService: TempStoragePathService
  let fileService: SessionFileService
  let sessionRepo: SessionRepository
  let syncService: SessionSyncService
  let sessionManager: SessionManagerService
  let settingsRepo: SettingsRepository
  let settingsFileService: SettingsFileService
  let settingsManager: SettingsManagerService
  let unsubscribeCoordinator: (() => void) | null = null

  beforeEach(async () => {
    clearAllMobileSessionCaches()
    unsubscribeCoordinator = initMobileCacheCoordinator()
    sqliteCtx = await createRealAgentSqliteContext('baishou-e2e-s2-')
    tempFsRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-e2e-s2-fs-'))
    nodeFs = new NodeFileSystem()
    pathService = new TempStoragePathService(tempFsRoot, vaultName, vaultId)
    fileService = new SessionFileService(pathService, nodeFs)
    sessionRepo = new SessionRepository(sqliteCtx.db)
    syncService = new SessionSyncService(sessionRepo, fileService)
    sessionManager = new SessionManagerService(sessionRepo, fileService, syncService)
    settingsRepo = new SettingsRepository(sqliteCtx.db)
    settingsFileService = new SettingsFileService(pathService, nodeFs)
    settingsManager = new SettingsManagerService(settingsRepo, settingsFileService, () => vaultId)
  })

  afterEach(async () => {
    unsubscribeCoordinator?.()
    unsubscribeCoordinator = null
    clearAllMobileSessionCaches()
    await sqliteCtx.close()
    await fs.rm(tempFsRoot, { recursive: true, force: true })
  })

  it('invalidates cached mobile session immediately when cloud sync downloads updated remote session JSON', async () => {
    const sessionId = 'e2e-s2-cloud-session'

    // 1. 本地已有会话（2 条消息）并已落盘、被移动端缓存在双 LRU 中
    await sessionManager.upsertSession({
      id: sessionId,
      title: 'Cloud Synced Conversation',
      vaultId,
      assistantId: 'latte',
      providerId: 'demo-provider',
      modelId: 'demo-model'
    })
    await sessionManager.insertMessageWithParts(
      {
        id: 'cs-m0',
        sessionId,
        role: 'user',
        orderIndex: 0,
        createdAt: new Date(1_780_000_000_000)
      },
      [{ id: 'cs-p0', type: 'text', data: { text: 'Initial mobile prompt', isReasoning: false } }]
    )
    await sessionManager.insertMessageWithParts(
      {
        id: 'cs-m1',
        sessionId,
        role: 'assistant',
        orderIndex: 1,
        createdAt: new Date(1_780_000_001_000)
      },
      [{ id: 'cs-p1', type: 'text', data: { text: 'Initial mobile reply', isReasoning: false } }]
    )
    await sessionManager.flushSessionToDisk(sessionId)

    const initialMapped = (await sessionRepo.getMessagesBySession(sessionId, 60, 0)).map((m) =>
      mapSessionMessageFromDb(m as never)
    )
    mobileSessionMessageCache.set(sessionId, {
      vaultId,
      messages: initialMapped as never,
      loadedFromEnd: initialMapped.length,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })
    mobileSessionMetaCache.set({
      id: sessionId,
      vaultId,
      assistantId: 'latte',
      providerId: 'demo-provider',
      modelId: 'demo-model'
    })
    const tokenBeforeSync = captureMobileSessionCacheToken(sessionId)
    expect(mobileSessionMessageCache.get(vaultId, sessionId)?.messages).toHaveLength(2)

    // 2. 模拟云同步从桌面端拉取远端变更，覆盖写入磁盘 Sessions/<sessionId>.json（新增第 3 条消息）
    const sessionDiskPath = path.join(tempFsRoot, vaultName, 'Sessions', `${sessionId}.json`)
    const existingDiskJson = JSON.parse(await fs.readFile(sessionDiskPath, 'utf8'))
    const updatedDiskJson = {
      ...existingDiskJson,
      session: {
        ...existingDiskJson.session,
        updatedAt: new Date(1_780_000_050_000).toISOString()
      },
      messages: [
        ...existingDiskJson.messages,
        {
          id: 'cs-m2-remote',
          sessionId,
          role: 'assistant',
          isSummary: false,
          orderIndex: 2,
          providerId: 'demo-provider',
          modelId: 'demo-model',
          createdAt: new Date(1_780_000_050_000).toISOString(),
          parts: [
            {
              id: 'cs-p2-remote',
              messageId: 'cs-m2-remote',
              sessionId,
              type: 'text',
              data: { text: 'Remote desktop reply synced via cloud', isReasoning: false },
              createdAt: new Date(1_780_000_050_000).toISOString()
            }
          ]
        }
      ]
    }
    await fs.writeFile(sessionDiskPath, JSON.stringify(updatedDiskJson, null, 2), 'utf8')

    // 3. 运行真实移动端增量同步后置收尾流程（runMobileIncrementalAfterSync）
    await runMobileIncrementalAfterSync(
      {
        uploaded: 0,
        downloaded: 1,
        deletedLocal: 0,
        deletedRemote: 0,
        downloadedPaths: [`${vaultName}/Sessions/${sessionId}.json`],
        deletedLocalPaths: [],
        uploadedPaths: [],
        conflicts: [],
        warnings: []
      } as never,
      {
        settingsManager,
        pathService,
        fileSystem: nodeFs,
        sessionManager,
        reportPostSync: vi.fn(),
        refreshCheckpointForPaths: vi.fn().mockResolvedValue(undefined),
        resolveActiveUserProfileSyncRelPath: vi.fn().mockResolvedValue(null),
        onAfterSyncComplete: vi.fn()
      }
    )

    // 4. 断言 CacheCoordinator 已实时清空会话双 LRU 缓存，且同步前在途令牌作废
    expect(mobileSessionMessageCache.get(vaultId, sessionId)).toBeUndefined()
    expect(mobileSessionMetaCache.get(vaultId, sessionId)).toBeUndefined()
    expect(
      mobileSessionMessageCache.setIfCurrent(
        sessionId,
        {
          vaultId,
          messages: initialMapped as never,
          loadedFromEnd: initialMapped.length,
          fetchHasMore: false,
          compactionAnchor: null,
          compactionAnchorResolved: true
        },
        tokenBeforeSync
      )
    ).toBe(false)

    // 5. 用户再次切入该会话时从真实 SQLite 读到最新 3 条消息（绝不命中过期缓存）
    const refreshed = (await sessionRepo.getMessagesBySession(sessionId, 60, 0)).map((m) =>
      mapSessionMessageFromDb(m as never)
    )
    expect(refreshed).toHaveLength(3)
    expect(refreshed[2]?.content).toBe('Remote desktop reply synced via cloud')
  })

  it('never leaks __agent_fts_rowid_sync_version or __agent_schema_compat_version to synced settings files and prevents empty secondary sync', async () => {
    // 1. 验证排他集合显式包含两个迁移键
    expect(SETTINGS_SYNC_EXCLUDED_KEYS.has(AGENT_FTS_ROWID_SYNC_VERSION_KEY)).toBe(true)
    expect(SETTINGS_SYNC_EXCLUDED_KEYS.has('__agent_schema_compat_version')).toBe(true)

    // 2. 在真实 SQLite system_settings 中写入业务设置 + 本机 SQLite 内部迁移印记
    await settingsManager.set('feature_settings', { theme: 'light', compactMode: false })
    await sqliteCtx.executeSql(
      `INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)`,
      [
        AGENT_FTS_ROWID_SYNC_VERSION_KEY,
        AGENT_FTS_ROWID_SYNC_VERSION,
        Math.floor(Date.now() / 1000)
      ]
    )
    await sqliteCtx.executeSql(
      `INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)`,
      ['__agent_schema_compat_version', 'v5', Math.floor(Date.now() / 1000)]
    )
    await sqliteCtx.executeSql(
      `INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)`,
      ['__future_local_migration_guard', '"v99"', Math.floor(Date.now() / 1000)]
    )

    // 3. 刷盘到真实临时目录 `.baishou/settings/*.json`
    await settingsManager.flushToDisk()
    const settingsDir = await pathService.getGlobalSettingsDirectory()
    const files = await fs.readdir(settingsDir)
    expect(files).toContain('app_preferences.json')

    const combinedDiskContent: Record<string, unknown> = {}
    for (const fileName of files) {
      if (!fileName.endsWith('.json')) continue
      const parsed = JSON.parse(await fs.readFile(path.join(settingsDir, fileName), 'utf8'))
      Object.assign(combinedDiskContent, parsed)
    }

    // 业务设置正常同步落盘
    expect(combinedDiskContent['feature_settings']).toEqual({ theme: 'light', compactMode: false })
    // 所有 __* 本机迁移印记绝不出现在同步 JSON 文件中
    expect(combinedDiskContent[AGENT_FTS_ROWID_SYNC_VERSION_KEY]).toBeUndefined()
    expect(combinedDiskContent['__agent_schema_compat_version']).toBeUndefined()
    expect(combinedDiskContent['__future_local_migration_guard']).toBeUndefined()

    // groupSettingsByDomainFile 同样对所有 __* 内部键保持严格零泄露
    const grouped = groupSettingsByDomainFile({
      feature_settings: { theme: 'light' },
      [AGENT_FTS_ROWID_SYNC_VERSION_KEY]: AGENT_FTS_ROWID_SYNC_VERSION,
      __agent_schema_compat_version: 'v5',
      __custom_device_only_stamp: 'v1'
    })
    expect(Object.keys(grouped['app_preferences.json'] ?? {})).toEqual(['feature_settings'])

    // 4. 验证双 SettingsRepository 实例写穿缓存跨实例实时一致
    const peerSettingsRepo = new SettingsRepository(sqliteCtx.db)
    expect(await peerSettingsRepo.get('feature_settings')).toEqual({
      theme: 'light',
      compactMode: false
    })
    await settingsRepo.set('feature_settings', { theme: 'dark', compactMode: true })
    expect(await peerSettingsRepo.get('feature_settings')).toEqual({
      theme: 'dark',
      compactMode: true
    })
    await settingsManager.set('feature_settings', { theme: 'light', compactMode: false })
    await settingsManager.flushToDisk()

    // 5. 记录 app_preferences.json 内容与 mtime，仅修改内部迁移印记后执行 flushIfDirty，确认不引发二次空同步写盘
    const appPrefsPath = path.join(settingsDir, 'app_preferences.json')
    const beforeContent = await fs.readFile(appPrefsPath, 'utf8')
    const beforeStat = await fs.stat(appPrefsPath)

    await sqliteCtx.executeSql(`UPDATE system_settings SET value = ? WHERE key = ?`, [
      'v2',
      AGENT_FTS_ROWID_SYNC_VERSION_KEY
    ])
    await settingsManager.flushIfDirty()

    const afterContent = await fs.readFile(appPrefsPath, 'utf8')
    const afterStat = await fs.stat(appPrefsPath)
    expect(afterContent).toBe(beforeContent)
    expect(afterStat.mtimeMs).toBe(beforeStat.mtimeMs)
  })

  it('SessionFileWatcher seeds baseline immediately after start() so remote file drops within 8s invalidate mobile session cache and sync to SQLite', async () => {
    const existingSessionId = 'e2e-s2-watcher-existing'
    const remoteDroppedId = 'e2e-s2-watcher-early-drop'

    await sessionManager.upsertSession({
      id: existingSessionId,
      title: 'Existing Session',
      vaultId,
      assistantId: 'latte',
      providerId: 'demo-provider',
      modelId: 'demo-model'
    })
    await sessionManager.flushSessionToDisk(existingSessionId)

    // 预先把 remoteDroppedId 放进旧缓存（模拟先前缓存条目）
    mobileSessionMessageCache.set(remoteDroppedId, {
      vaultId,
      messages: [
        {
          id: 'stale-msg',
          role: 'assistant',
          content: 'Stale cached content',
          timestamp: new Date()
        } as never
      ],
      loadedFromEnd: 1,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })

    const sessionsDir = await pathService.getSessionsBaseDirectory()
    const watcher = new SessionFileWatcherService()
    try {
      watcher.start(sessionsDir, {
        sessionFileService: fileService,
        sessionSyncService: syncService,
        fileSystem: nodeFs,
        sessionManager
      })

      // 启动后立即（远早于 8s）等待初始基线采集完成
      await new Promise((resolve) => setTimeout(resolve, 40))

      // 在启动后 <100ms（原 8s 盲区内）向磁盘落盘远端新会话 JSON
      const remotePayload = {
        session: {
          id: remoteDroppedId,
          title: 'Early Remote Drop',
          vaultId,
          vaultName,
          assistantId: 'latte',
          isPinned: false,
          providerId: 'demo-provider',
          modelId: 'demo-model',
          totalInputTokens: 0,
          totalOutputTokens: 0,
          totalCacheReadInputTokens: 0,
          totalCacheWriteInputTokens: 0,
          totalCostMicros: 0,
          createdAt: new Date().toISOString(),
          updatedAt: new Date(Date.now() + 5000).toISOString()
        },
        messages: [
          {
            id: 'early-m0',
            sessionId: remoteDroppedId,
            role: 'assistant',
            isSummary: false,
            orderIndex: 0,
            createdAt: new Date().toISOString(),
            parts: [
              {
                id: 'early-p0',
                messageId: 'early-m0',
                sessionId: remoteDroppedId,
                type: 'text',
                data: { text: 'Fresh remote drop within first 8s', isReasoning: false },
                createdAt: new Date().toISOString()
              }
            ]
          }
        ],
        snapshots: []
      }
      await fs.writeFile(
        path.join(sessionsDir, `${remoteDroppedId}.json`),
        JSON.stringify(remotePayload, null, 2),
        'utf8'
      )

      // 触发一次轮询扫描：应立即检出远端新文件、同步进 SQLite 并失效旧 LRU 缓存
      await (watcher as unknown as { tick: () => Promise<void> }).tick()

      expect(mobileSessionMessageCache.get(vaultId, remoteDroppedId)).toBeUndefined()
      const syncedMsgs = await sessionRepo.getMessagesBySession(remoteDroppedId, 20, 0)
      expect(syncedMsgs).toHaveLength(1)
      expect(mapSessionMessageFromDb(syncedMsgs[0] as never).content).toBe(
        'Fresh remote drop within first 8s'
      )
    } finally {
      watcher.stop()
    }
  })
})
