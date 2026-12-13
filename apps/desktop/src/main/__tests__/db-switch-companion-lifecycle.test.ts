import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'

const mockPaths = vi.hoisted(() => ({
  userDataDir: '',
  documentsDir: ''
}))

/**
 * 桌面单测运行在系统 Node ABI 下，无法直接加载 Electron ABI 编译的 better_sqlite3.node。
 * 用真实 @libsql/client 文件 SQLite 承载全部 Drizzle/Repository SQL 执行，并在 client 上
 * 精确复现 better-sqlite3 的 `open` 标志与 `close()` 后抛 `TypeError: The database connection is not open`。
 */
function createLibsqlWithBetterSqliteLifecycle(dbPath: string) {
  const rawClient = createClient({ url: `file:${dbPath}` })
  let isOpen = true

  const assertOpen = () => {
    if (!isOpen) {
      throw new TypeError('The database connection is not open')
    }
  }

  const guardedClient = new Proxy(rawClient as any, {
    get(target, prop, receiver) {
      if (prop === 'open') return isOpen
      if (prop === 'close') {
        return () => {
          isOpen = false
          target.close()
        }
      }
      const value = Reflect.get(target, prop, receiver)
      if (typeof value === 'function') {
        return (...args: unknown[]) => {
          assertOpen()
          return value.apply(target, args)
        }
      }
      return value
    }
  })

  const db = drizzle(guardedClient) as any
  // 与 better-sqlite3 drizzle 实例保持相同读取路径：db.session.client
  if (db.session) {
    db.session.client = guardedClient
  } else {
    db.session = { client: guardedClient }
  }
  return db
}

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'documents') return mockPaths.documentsDir
      if (name === 'temp') return tmpdir()
      return mockPaths.userDataDir
    }
  },
  BrowserWindow: {
    getAllWindows: () => []
  },
  ipcMain: {
    handle: vi.fn(),
    on: vi.fn()
  }
}))

vi.mock('@baishou/database-desktop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@baishou/database-desktop')>()
  return {
    ...actual,
    initNodeDatabase: (dbPath: string) => createLibsqlWithBetterSqliteLifecycle(dbPath)
  }
})

import {
  connectionManager,
  installDatabaseSchema,
  isAppDatabaseConnectionOpen
} from '@baishou/database-desktop'
import {
  abortAllAgentStreamSessions,
  claimAgentStreamSession,
  isAgentStreamClaimDiscardingOutput,
  releaseAgentStreamSession
} from '@baishou/ai'
import { AgentGateEffect, AgentGateKind } from '@baishou/shared'
import { getAppDb, resetAppDb } from '../db'
import { getAgentManagers } from '../ipc/agent-managers'
import { settingsManager } from '../ipc/settings.ipc'
import { getSummaryManager } from '../ipc/summary.ipc'
import { pathService, resolveActiveVaultId, vaultService } from '../ipc/vault.ipc'
import {
  ensureCompanionGateRuntime,
  listPendingAgentGateRequests,
  resetAgentGateRuntimes
} from '../services/agent-gate.service'
import { quiesceDesktopAgentRuntimes } from '../services/desktop-agent-runtime-quiesce'

describe('Desktop companion DB lifecycle across storage-root / vault switches', () => {
  let baseTempDir = ''
  let rootA = ''
  let rootB = ''

  beforeEach(async () => {
    abortAllAgentStreamSessions({ discardOutput: true })
    resetAgentGateRuntimes('test-setup')
    resetAppDb()

    baseTempDir = mkdtempSync(join(tmpdir(), 'baishou-db-lifecycle-'))
    mockPaths.userDataDir = join(baseTempDir, 'user-data')
    mockPaths.documentsDir = join(baseTempDir, 'documents')
    rootA = join(baseTempDir, 'root-alpha')
    rootB = join(baseTempDir, 'root-beta')
    mkdirSync(mockPaths.userDataDir, { recursive: true })
    mkdirSync(mockPaths.documentsDir, { recursive: true })
    mkdirSync(rootA, { recursive: true })
    mkdirSync(rootB, { recursive: true })

    await pathService.updateRootDirectory(rootA)
    await vaultService.initRegistry()
  })

  afterEach(async () => {
    resetAgentGateRuntimes('test-teardown')
    abortAllAgentStreamSessions({ discardOutput: true })
    resetAppDb()
    try {
      await connectionManager.disconnect()
    } catch {
      // ignore
    }
    try {
      rmSync(baseTempDir, { recursive: true, force: true })
    } catch {
      // Windows SQLite WAL handle cleanup best-effort
    }
  })

  it('rebinds companion managers, settings, and summaries cleanly after closing old DB and opening new root DB', async () => {
    const db1 = getAppDb(rootA)
    await installDatabaseSchema(db1)

    expect(connectionManager.isConnected()).toBe(true)
    expect(connectionManager.getDb()).toBe(db1)
    expect(isAppDatabaseConnectionOpen(db1)).toBe(true)

    const vaultIdA = resolveActiveVaultId()
    const managers1 = getAgentManagers()
    await managers1.assistantManager.create({
      id: 'ast-alpha-1',
      name: 'Alice Companion',
      systemPrompt: 'Helpful test companion'
    })
    await managers1.sessionManager.upsertSession({
      id: 'sess-alpha-1',
      title: 'Session in Root Alpha',
      assistantId: 'ast-alpha-1',
      vaultId: vaultIdA,
      providerId: 'demo-provider',
      modelId: 'demo-model'
    })
    await managers1.sessionManager.insertMessageWithParts(
      {
        id: 'msg-alpha-1',
        sessionId: 'sess-alpha-1',
        role: 'user',
        orderIndex: 0
      },
      [
        {
          id: 'part-alpha-1',
          messageId: 'msg-alpha-1',
          sessionId: 'sess-alpha-1',
          type: 'text',
          data: { text: 'Hello in Root Alpha' }
        }
      ]
    )
    await settingsManager.set('theme_mode', 'light')
    const summariesBefore = await getSummaryManager().listForGallery()
    expect(Array.isArray(summariesBefore)).toBe(true)

    // 模拟切换存储根目录：关闭旧 DB1，再打开新 DB2
    resetAppDb()
    expect(isAppDatabaseConnectionOpen(db1)).toBe(false)
    expect(connectionManager.isConnected()).toBe(false)

    // 验证旧 Repo 确实指向已关闭的连接，调用会精准复现 The database connection is not open（Drizzle 包装在 error.cause 中）
    let staleReadError: unknown = null
    try {
      await managers1.realSessionRepo.findAllSessionsAcrossVaults()
    } catch (err) {
      staleReadError = err
    }
    expect(staleReadError).toBeTruthy()
    const causeMessage =
      staleReadError instanceof Error && staleReadError.cause instanceof Error
        ? staleReadError.cause.message
        : staleReadError instanceof Error
          ? staleReadError.message
          : String(staleReadError)
    expect(causeMessage).toMatch(/The database connection is not open/i)

    await pathService.updateRootDirectory(rootB)
    await vaultService.initRegistry()
    const db2 = getAppDb(rootB)
    await installDatabaseSchema(db2)

    expect(db2).not.toBe(db1)
    expect(connectionManager.isConnected()).toBe(true)
    expect(connectionManager.getDb()).toBe(db2)

    // 切库后立即调用伙伴页会话 / 助手 / 消息 / 设置 / 总结接口，必须全部指向新 DB2 且零报错
    const vaultIdB = resolveActiveVaultId()
    const managers2 = getAgentManagers()
    expect(managers2).not.toBe(managers1)

    await managers2.assistantManager.create({
      id: 'ast-beta-1',
      name: 'Bob Companion',
      systemPrompt: 'Fresh root companion'
    })
    await managers2.sessionManager.upsertSession({
      id: 'sess-beta-1',
      title: 'Session in Root Beta',
      assistantId: 'ast-beta-1',
      vaultId: vaultIdB,
      providerId: 'demo-provider',
      modelId: 'demo-model'
    })
    await managers2.sessionManager.insertMessageWithParts(
      {
        id: 'msg-beta-1',
        sessionId: 'sess-beta-1',
        role: 'user',
        orderIndex: 0
      },
      [
        {
          id: 'part-beta-1',
          messageId: 'msg-beta-1',
          sessionId: 'sess-beta-1',
          type: 'text',
          data: { text: 'Hello after switching storage root' }
        }
      ]
    )

    const sessionsInB = await managers2.realSessionRepo.findAllSessionsAcrossVaults()
    expect(sessionsInB.some((s) => s.id === 'sess-beta-1')).toBe(true)
    const messagesInB = await managers2.realSessionRepo.getMessagesBySession('sess-beta-1')
    expect(messagesInB).toHaveLength(1)
    expect(messagesInB[0]?.id).toBe('msg-beta-1')

    await settingsManager.set('theme_mode', 'dark')
    expect(await settingsManager.get('theme_mode')).toBe('dark')
    expect(Array.isArray(await getSummaryManager().listForGallery())).toBe(true)

    // 确认旧 SessionManager/SettingsManager 的防抖写盘定时器已被 dispose 取消，等待超过 400ms 不产生未捕获异常
    await new Promise((resolve) => setTimeout(resolve, 450))
  })

  it('aborts an AgentGate-paused companion stream before closing DB1 so it never hits a closed connection', async () => {
    const db1 = getAppDb(rootA)
    await installDatabaseSchema(db1)

    const vaultIdA = resolveActiveVaultId()
    const managers1 = getAgentManagers()
    await managers1.sessionManager.upsertSession({
      id: 'sess-gate-paused-1',
      title: 'Gate Paused Session',
      vaultId: vaultIdA,
      providerId: 'demo-provider',
      modelId: 'demo-model'
    })

    // 构造需要人工确认的 AgentGate 运行时，模拟案发现场：伙伴工具调用挂在确认卡上
    await settingsManager.set('baishou_agent_gate_config', {
      actionRules: { diary_write: AgentGateEffect.Ask },
      allowlist: [],
      exclusionList: [],
      hideDeniedTools: false
    })
    const gateRuntime = await ensureCompanionGateRuntime()

    const claim = claimAgentStreamSession('sess-gate-paused-1')
    const gateDecisionPromise = gateRuntime.gate.assert({
      sessionId: 'sess-gate-paused-1',
      vaultName: 'Personal',
      kind: AgentGateKind.Tool,
      action: 'diary_write',
      title: 'Edit demo diary entry',
      resources: [{ kind: 'file_path', value: 'Journals/2026/01/2026-01-01.md' }],
      metadata: { toolName: 'diary_edit' }
    })

    expect(listPendingAgentGateRequests('sess-gate-paused-1')).toHaveLength(1)

    let gateWasCancelled = false
    let attemptedWriteToClosedDb = false
    let discardedFlagObserved = false

    const inFlightStreamTask = (async () => {
      try {
        try {
          await gateDecisionPromise
        } catch {
          gateWasCancelled = true
        }
        discardedFlagObserved = isAgentStreamClaimDiscardingOutput(
          'sess-gate-paused-1',
          claim.generation
        )
        if (!discardedFlagObserved && !claim.signal.aborted) {
          attemptedWriteToClosedDb = true
          await managers1.realSessionRepo.findAllSessionsAcrossVaults()
        }
      } finally {
        releaseAgentStreamSession('sess-gate-paused-1', claim.generation)
      }
    })()

    // 切存储根目录前先静默排空 Agent 运行时，再关闭 DB1 并切到 DB2
    await quiesceDesktopAgentRuntimes('storage-root-quiesce', { discardStreamOutput: true })
    resetAppDb()

    await expect(inFlightStreamTask).resolves.toBeUndefined()
    expect(gateWasCancelled).toBe(true)
    expect(discardedFlagObserved).toBe(true)
    expect(attemptedWriteToClosedDb).toBe(false)
    expect(listPendingAgentGateRequests()).toHaveLength(0)

    // 切到 DB2 后伙伴服务完全可用，不抛 The database connection is not open
    await pathService.updateRootDirectory(rootB)
    await vaultService.initRegistry()
    const db2 = getAppDb(rootB)
    await installDatabaseSchema(db2)

    const freshManagers = getAgentManagers()
    await freshManagers.sessionManager.upsertSession({
      id: 'sess-fresh-beta-1',
      title: 'Fresh Companion Session',
      vaultId: resolveActiveVaultId(),
      providerId: 'demo-provider',
      modelId: 'demo-model'
    })
    expect(
      (await freshManagers.realSessionRepo.findAllSessionsAcrossVaults()).map((s) => s.id)
    ).toContain('sess-fresh-beta-1')
  })

  it('synchronizes connectionManager and invalidates cached managers on direct getAppDb(newRoot) swap', async () => {
    const db1 = getAppDb(rootA)
    await installDatabaseSchema(db1)
    const managers1 = getAgentManagers()

    // 直接切换参数打开另一个目录的 DB，即使调用方忘记手动 resetAppDb / setDb
    const db2 = getAppDb(rootB)
    await installDatabaseSchema(db2)

    expect(isAppDatabaseConnectionOpen(db1)).toBe(false)
    expect(isAppDatabaseConnectionOpen(db2)).toBe(true)
    expect(connectionManager.getDb()).toBe(db2)

    const managers2 = getAgentManagers()
    expect(managers2).not.toBe(managers1)
    await expect(managers2.realSessionRepo.findAllSessionsAcrossVaults()).resolves.toEqual([])
  })
})
