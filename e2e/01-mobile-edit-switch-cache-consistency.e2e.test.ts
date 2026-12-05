import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  NodeFileSystem,
  SessionFileService,
  SessionManagerService,
  SessionSyncService
} from '@baishou/core'
import { SessionRepository } from '@baishou/database'
import { deriveLegacyVaultId } from '@baishou/shared'
import { mapSessionMessageFromDb } from '../apps/mobile/src/utils/map-session-message.util'
import {
  captureMobileSessionCacheToken,
  clearAllMobileSessionCaches,
  invalidateMobileSessionMessageCache,
  mobileSessionMessageCache,
  mobileSessionMetaCache
} from '../apps/mobile/src/utils/mobile-session-cache'
import {
  createRealAgentSqliteContext,
  type RealAgentSqliteContext
} from '../benchmarks/helpers/real-sqlite.helper'
import { TempStoragePathService } from '../benchmarks/helpers/test-storage-path.service'

/**
 * E2E 场景 1（P0）：
 * 移动端「编辑助手/排队消息 → 切会话 → 切回 → 落盘 JSON 重载」缓存一致性全链路验证。
 * 使用真实磁盘 SQLite + 真实临时文件系统 + SessionManagerService + SessionFileService +
 * SessionSyncService + mobileSessionMessageCache。
 */
describe('E2E Scenario 1 (P0): Mobile edit assistant/queued message -> switch -> return -> disk JSON reload', () => {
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

  beforeEach(async () => {
    clearAllMobileSessionCaches()
    sqliteCtx = await createRealAgentSqliteContext('baishou-e2e-s1-')
    tempFsRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-e2e-s1-fs-'))
    nodeFs = new NodeFileSystem()
    pathService = new TempStoragePathService(tempFsRoot, vaultName, vaultId)
    fileService = new SessionFileService(pathService, nodeFs)
    sessionRepo = new SessionRepository(sqliteCtx.db)
    syncService = new SessionSyncService(sessionRepo, fileService)
    sessionManager = new SessionManagerService(sessionRepo, fileService, syncService)
  })

  afterEach(async () => {
    clearAllMobileSessionCaches()
    await sqliteCtx.close()
    await fs.rm(tempFsRoot, { recursive: true, force: true })
  })

  async function seedSessionWithMessages(
    sessionId: string,
    title: string,
    pairs: Array<{ id: string; role: 'user' | 'assistant'; text: string; orderIndex: number }>
  ) {
    await sessionManager.upsertSession({
      id: sessionId,
      title,
      vaultId,
      assistantId: 'latte',
      providerId: 'demo-provider',
      modelId: 'demo-model'
    })
    for (const item of pairs) {
      await sessionManager.insertMessageWithParts(
        {
          id: item.id,
          sessionId,
          role: item.role,
          orderIndex: item.orderIndex,
          createdAt: new Date(1_780_000_000_000 + item.orderIndex * 1000)
        },
        [
          {
            id: `${item.id}-p1`,
            type: 'text',
            data: { text: item.text, isReasoning: false }
          }
        ]
      )
    }
    await sessionManager.flushSessionToDisk(sessionId)
  }

  async function loadMappedWindowFromDb(sessionId: string) {
    const dbMessages = await sessionRepo.getMessagesBySession(sessionId, 60, 0)
    return dbMessages.map((msg) => mapSessionMessageFromDb(msg as never))
  }

  it('preserves edited assistant & queued user messages across session switches, blocks stale cache writeback, and survives cold disk JSON reload', async () => {
    const sessionAlpha = 'e2e-s1-alpha'
    const sessionBeta = 'e2e-s1-beta'

    await seedSessionWithMessages(sessionAlpha, 'Alpha Planning', [
      { id: 'alpha-m0', role: 'user', text: 'Draft initial checklist', orderIndex: 0 },
      { id: 'alpha-m1', role: 'assistant', text: 'Original assistant reply v1', orderIndex: 1 },
      { id: 'alpha-m2', role: 'user', text: 'Queued user follow-up v1', orderIndex: 2 }
    ])
    await seedSessionWithMessages(sessionBeta, 'Beta Notes', [
      { id: 'beta-m0', role: 'user', text: 'Discuss weekend itinerary', orderIndex: 0 },
      { id: 'beta-m1', role: 'assistant', text: 'Suggested museum and park walk', orderIndex: 1 }
    ])

    // 1. 首次打开会话 Alpha：载入内存窗口并写入双 LRU 缓存
    const preEditToken = captureMobileSessionCacheToken(sessionAlpha)
    const initialAlphaMessages = await loadMappedWindowFromDb(sessionAlpha)
    expect(initialAlphaMessages).toHaveLength(3)

    mobileSessionMessageCache.set(sessionAlpha, {
      vaultId,
      messages: initialAlphaMessages as never,
      loadedFromEnd: initialAlphaMessages.length,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })
    mobileSessionMetaCache.primeMany(vaultId, [
      {
        id: sessionAlpha,
        assistantId: 'latte',
        providerId: 'demo-provider',
        modelId: 'demo-model'
      },
      { id: sessionBeta, assistantId: 'latte', providerId: 'demo-provider', modelId: 'demo-model' }
    ])

    // 模拟切会话前持有的旧内存快照（未同步前可能试图回写）
    const stalePreEditSnapshot = initialAlphaMessages.map((m) => ({ ...m }))

    // 2. 编辑助手消息与排队用户消息 → 写 SQLite → 落盘 JSON → 失效旧 LRU 缓存
    const editedAssistantText = 'Edited assistant reply v2 — verified final wording'
    const editedQueuedUserText = 'Edited queued follow-up v2 — updated priority'

    await sessionRepo.updateMessageTextPart('alpha-m1', editedAssistantText)
    await sessionRepo.updateMessageTextPart('alpha-m2', editedQueuedUserText)
    await sessionManager.flushSessionToDisk(sessionAlpha)
    invalidateMobileSessionMessageCache(sessionAlpha)

    // 3. 切换到 Beta 时，若旧快照试图用编辑前捕获的 token 回写 LRU，必须被代际版本号拦截
    const staleWriteAccepted = mobileSessionMessageCache.setIfCurrent(
      sessionAlpha,
      {
        vaultId,
        messages: stalePreEditSnapshot as never,
        loadedFromEnd: stalePreEditSnapshot.length,
        fetchHasMore: false,
        compactionAnchor: null,
        compactionAnchorResolved: true
      },
      preEditToken
    )
    expect(staleWriteAccepted).toBe(false)
    expect(mobileSessionMessageCache.get(vaultId, sessionAlpha)).toBeUndefined()

    // 切入 Beta 并缓存 Beta
    const betaMessages = await loadMappedWindowFromDb(sessionBeta)
    mobileSessionMessageCache.set(sessionBeta, {
      vaultId,
      messages: betaMessages as never,
      loadedFromEnd: betaMessages.length,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })
    expect(mobileSessionMessageCache.get(vaultId, sessionBeta)?.messages[1]?.content).toBe(
      'Suggested museum and park walk'
    )

    // 4. 切回 Alpha：缓存未命中脏旧快照，从真实 SQLite 重新加载并重新缓存最新编辑结果
    expect(mobileSessionMessageCache.get(vaultId, sessionAlpha)).toBeUndefined()
    const postReturnToken = captureMobileSessionCacheToken(sessionAlpha)
    const reloadedAlpha = await loadMappedWindowFromDb(sessionAlpha)
    expect(reloadedAlpha.find((m) => m.id === 'alpha-m1')?.content).toBe(editedAssistantText)
    expect(reloadedAlpha.find((m) => m.id === 'alpha-m2')?.content).toBe(editedQueuedUserText)

    const freshWriteAccepted = mobileSessionMessageCache.setIfCurrent(
      sessionAlpha,
      {
        vaultId,
        messages: reloadedAlpha as never,
        loadedFromEnd: reloadedAlpha.length,
        fetchHasMore: false,
        compactionAnchor: null,
        compactionAnchorResolved: true
      },
      postReturnToken
    )
    expect(freshWriteAccepted).toBe(true)

    // 5. 模拟应用冷重启：清空所有内存缓存并新建空白 SQLite 库，仅从磁盘 JSON 恢复
    clearAllMobileSessionCaches()
    const diskJsonPath = path.join(tempFsRoot, vaultName, 'Sessions', `${sessionAlpha}.json`)
    const diskRaw = JSON.parse(await fs.readFile(diskJsonPath, 'utf8'))
    expect(diskRaw.session.id).toBe(sessionAlpha)

    const freshSqlite = await createRealAgentSqliteContext('baishou-e2e-s1-cold-reload-')
    try {
      const freshRepo = new SessionRepository(freshSqlite.db)
      const freshSync = new SessionSyncService(freshRepo, fileService)
      await freshSync.reconcileFromDisks({
        activeVaultName: vaultName,
        activeVaultId: vaultId,
        diskVaultNames: [vaultName],
        vaultIdByName: { [vaultName]: vaultId }
      })

      const restoredMessages = (await freshRepo.getMessagesBySession(sessionAlpha, 60, 0)).map(
        (msg) => mapSessionMessageFromDb(msg as never)
      )
      expect(restoredMessages).toHaveLength(3)
      expect(restoredMessages.find((m) => m.id === 'alpha-m1')?.content).toBe(editedAssistantText)
      expect(restoredMessages.find((m) => m.id === 'alpha-m2')?.content).toBe(editedQueuedUserText)
    } finally {
      await freshSqlite.close()
    }
  })

  it('prevents deleted message from resurrecting via in-flight prefetch after fast switch', async () => {
    const sessionId = 'e2e-s1-delete-race'
    await seedSessionWithMessages(sessionId, 'Delete Race Check', [
      { id: 'del-m0', role: 'user', text: 'Keep this prompt', orderIndex: 0 },
      { id: 'del-m1', role: 'assistant', text: 'Message about to be deleted', orderIndex: 1 }
    ])

    // 预取在删除前启动并捕获代际令牌
    const prefetchToken = captureMobileSessionCacheToken(sessionId)
    const prefetchSnapshot = await loadMappedWindowFromDb(sessionId)
    expect(prefetchSnapshot).toHaveLength(2)

    // 删除 del-m1 并落盘 + 失效缓存
    await sessionRepo.deleteMessageAndFollowing(sessionId, 'del-m1')
    await sessionManager.flushSessionToDisk(sessionId)
    invalidateMobileSessionMessageCache(sessionId)

    // 在途预取迟到返回 → 必须被拒绝，不能把已删除消息写回 LRU
    const accepted = mobileSessionMessageCache.setIfCurrent(
      sessionId,
      {
        vaultId,
        messages: prefetchSnapshot as never,
        loadedFromEnd: prefetchSnapshot.length,
        fetchHasMore: false,
        compactionAnchor: null,
        compactionAnchorResolved: true
      },
      prefetchToken
    )
    expect(accepted).toBe(false)

    // 验证 DB 与磁盘 JSON 均不再包含已删除消息
    const remainingDb = await loadMappedWindowFromDb(sessionId)
    expect(remainingDb.map((m) => m.id)).toEqual(['del-m0'])

    const diskSession = await fileService.readSession(sessionId, vaultName)
    expect(diskSession?.messages.map((m: { id: string }) => m.id)).toEqual(['del-m0'])
  })
})
