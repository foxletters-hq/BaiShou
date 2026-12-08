import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  NodeFileSystem,
  SessionFileService,
  SessionSyncService,
  areSessionSyncMtimeMapsEqual,
  groupSettingsByDomainFile,
  isSessionDiskStatUnchanged,
  sessionSyncMtimeKey,
  type SessionSyncMtimeMap
} from '@baishou/core'
import {
  SessionRepository,
  SettingsRepository,
  ShadowIndexRepository,
  waitForExpoAgentDatabaseIdle,
  withExpoAgentRawSqliteLock,
  type UpsertShadowIndexPayload
} from '@baishou/database'
import { deriveLegacyVaultId } from '@baishou/shared'
import { mapSessionMessageFromDb } from '../apps/mobile/src/utils/map-session-message.util'
import {
  clearAllMobileSessionCaches,
  mobileSessionMessageCache,
  mobileSessionMetaCache
} from '../apps/mobile/src/utils/mobile-session-cache'
import {
  createRealAgentSqliteContext,
  createRealShadowSqliteContext
} from './helpers/real-sqlite.helper'
import { writeBenchmarkSuiteReport } from './helpers/report-writer.helper'
import { TempStoragePathService } from './helpers/test-storage-path.service'
import { measureAsync, measureSync, summarizeSamples, type BenchmarkMetric } from './stats.util'

const collectedMetrics: BenchmarkMetric[] = []

function recordMetric(metric: BenchmarkMetric): void {
  collectedMetrics.push(metric)
}

function buildDemoSessionAggregate(params: {
  sessionId: string
  vaultId: string
  vaultName: string
  assistantId: string
  messageCount: number
  updatedAt: Date
  markerToken?: string
}) {
  const messages = Array.from({ length: params.messageCount }, (_, idx) => {
    const role = idx % 2 === 0 ? ('user' as const) : ('assistant' as const)
    const msgId = `${params.sessionId}-msg-${idx}`
    const token = params.markerToken ? ` ${params.markerToken}` : ''
    const text =
      role === 'user'
        ? `Alice asks planning question #${idx} for benchmark session ${params.sessionId}.${token}`
        : `Assistant response #${idx}: summarizing project notes, milestones, and follow-up items.${token}`
    return {
      id: msgId,
      sessionId: params.sessionId,
      role,
      isSummary: false,
      orderIndex: idx,
      providerId: 'demo-provider',
      modelId: 'demo-model',
      createdAt: new Date(params.updatedAt.getTime() - (params.messageCount - idx) * 1000),
      parts: [
        {
          id: `${msgId}-part-text`,
          messageId: msgId,
          sessionId: params.sessionId,
          type: 'text' as const,
          data: {
            text,
            isReasoning: false
          },
          createdAt: new Date(params.updatedAt.getTime() - (params.messageCount - idx) * 1000)
        }
      ]
    }
  })

  return {
    session: {
      id: params.sessionId,
      title: `Demo Session ${params.sessionId}`,
      vaultId: params.vaultId,
      vaultName: params.vaultName,
      assistantId: params.assistantId,
      isPinned: false,
      providerId: 'demo-provider',
      modelId: 'demo-model',
      totalInputTokens: 1200,
      totalOutputTokens: 800,
      totalCacheReadInputTokens: 0,
      totalCacheWriteInputTokens: 0,
      totalCostMicros: 500,
      createdAt: new Date(params.updatedAt.getTime() - 60_000),
      updatedAt: params.updatedAt
    },
    messages,
    snapshots: []
  }
}

describe('BaiShou Core Performance Benchmark Suite (5 Hot Paths)', () => {
  afterAll(async () => {
    await writeBenchmarkSuiteReport('01-core-hotpaths', collectedMetrics)
  })

  it('Hot Path 1: SQLite dual-priority lock preemption & Agent FTS5 (>200 messages) CRUD/search', async () => {
    // 1a. 双优锁：后台连续排队 12 个低优批任务（每个 ~2ms），前台高优插队等待延迟
    const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
    const lockWaitSamplesMs: number[] = []
    const lockWarmup = 2
    const lockIterations = 12

    for (let iter = -lockWarmup; iter < lockIterations; iter += 1) {
      const lowTasks: Promise<void>[] = []
      let lowCompletedBeforeHigh = 0
      let highStarted = false
      for (let i = 0; i < 12; i += 1) {
        lowTasks.push(
          withExpoAgentRawSqliteLock(
            async () => {
              await sleepMs(2)
              if (!highStarted) lowCompletedBeforeHigh += 1
            },
            'low',
            `bench-low-${i}`
          )
        )
      }
      // 让第 1 个低优任务进入临界区，其余 11 个在 low 队列等待
      await sleepMs(1)
      const enqueueAt = performance.now()
      let highWaitMs = 0
      await withExpoAgentRawSqliteLock(
        async () => {
          highStarted = true
          highWaitMs = performance.now() - enqueueAt
        },
        'high',
        'bench-high-preempt'
      )
      await Promise.all(lowTasks)
      await waitForExpoAgentDatabaseIdle()
      // 验证高优确实插队，而不是等完全部 12 个低优任务
      expect(lowCompletedBeforeHigh).toBeLessThan(6)
      if (iter >= 0) {
        lockWaitSamplesMs.push(highWaitMs)
      }
    }

    recordMetric(
      summarizeSamples({
        id: 'sqlite_dual_priority_high_preempt',
        group: '1-sqlite-lock-fts5',
        label: 'SQLite 双优锁高优插队等待 (12x low 后台负载)',
        samplesMs: lockWaitSamplesMs,
        warmup: lockWarmup,
        budgetMaxP95Ms: 35,
        note: 'High-priority foreground wait time under 12 queued 2ms low-priority background jobs'
      })
    )

    // 1b. Agent FTS5 大对话（240 条消息）搜索 / 编辑更新 / 删除
    const ctx = await createRealAgentSqliteContext('baishou-bench-fts5-')
    try {
      const repo = new SessionRepository(ctx.db)
      const vaultId = deriveLegacyVaultId('Personal')
      const sessionId = 'bench-large-session-240'
      const aggregate = buildDemoSessionAggregate({
        sessionId,
        vaultId,
        vaultName: 'Personal',
        assistantId: 'latte',
        messageCount: 240,
        updatedAt: new Date('2026-06-01T10:00:00.000Z'),
        markerToken: 'benchftskeyword'
      })
      await repo.upsertAggregate(aggregate as never)

      // 给第 120 条消息注入唯一可检索关键词
      const targetEditMsgId = `${sessionId}-msg-120`
      await repo.updateMessageTextPart(
        targetEditMsgId,
        'Updated milestone summary containing uniqueanchoromega token for FTS search.'
      )

      const searchMetric = await measureAsync({
        id: 'fts5_240msg_search',
        group: '1-sqlite-lock-fts5',
        label: 'Agent FTS5 大对话(240条) 全文搜索',
        warmup: 5,
        iterations: 40,
        budgetMaxP95Ms: 15,
        fn: async () => {
          const res = await ctx.executeSql(
            `SELECT part_id, message_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ? LIMIT 20`,
            ['uniqueanchoromega']
          )
          expect(res.rows.length).toBeGreaterThanOrEqual(1)
        }
      })
      recordMetric(searchMetric)

      const updateMetric = await measureAsync({
        id: 'fts5_240msg_update_part',
        group: '1-sqlite-lock-fts5',
        label: 'Agent FTS5 大对话(240条) 编辑触发 rowid 更新',
        warmup: 5,
        iterations: 35,
        budgetMaxP95Ms: 25,
        fn: async (iter) => {
          await repo.updateMessageTextPart(
            targetEditMsgId,
            `Edited message payload revision ${iter} with uniqueanchoromega keyword.`
          )
        }
      })
      recordMetric(updateMetric)

      const ephemeralMsgId = `${sessionId}-msg-ephemeral`
      const deleteMetric = await measureAsync({
        id: 'fts5_240msg_delete_message',
        group: '1-sqlite-lock-fts5',
        label: 'Agent FTS5 大对话(240条) 删除触发 rowid 清理',
        warmup: 4,
        iterations: 30,
        budgetMaxP95Ms: 30,
        beforeEach: async (iter) => {
          await repo.insertMessageWithParts(
            {
              id: ephemeralMsgId,
              sessionId,
              role: 'assistant',
              orderIndex: 245,
              createdAt: new Date('2026-06-01T10:05:00.000Z')
            },
            [
              {
                id: `${ephemeralMsgId}-p1`,
                type: 'text',
                data: {
                  text: `Ephemeral delete target iter ${iter} transientdeletetoken`,
                  isReasoning: false
                }
              }
            ]
          )
        },
        fn: async () => {
          await repo.deleteMessage(sessionId, ephemeralMsgId)
        }
      })
      recordMetric(deleteMetric)

      const postDeleteSearch = await ctx.executeSql(
        `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ?`,
        ['transientdeletetoken']
      )
      expect(postDeleteSearch.rows).toHaveLength(0)
    } finally {
      await ctx.close()
    }
  })

  it('Hot Path 2: SettingsRepository write-through cache read/write & SETTINGS_SYNC_EXCLUDED_KEYS grouping', async () => {
    const ctx = await createRealAgentSqliteContext('baishou-bench-settings-')
    try {
      const repo = new SettingsRepository(ctx.db)
      const demoProviders = Array.from({ length: 12 }, (_, idx) => ({
        id: `demo-provider-${idx}`,
        name: `Demo Provider ${idx}`,
        baseUrl: `https://api${idx}.example.com/v1`,
        apiKey: '',
        isEnabled: idx < 3,
        models: Array.from({ length: 8 }, (__, mIdx) => ({
          id: `demo-model-${idx}-${mIdx}`,
          name: `Demo Model ${mIdx}`,
          contextWindow: 128_000
        }))
      }))
      await repo.set('ai_providers', demoProviders)

      // 预热一次使缓存命中
      const initial = await repo.get<typeof demoProviders>('ai_providers')
      expect(initial).toHaveLength(12)

      const readMetric = await measureAsync({
        id: 'settings_repo_cache_hit_read',
        group: '2-settings-cache',
        label: 'SettingsRepository 写穿缓存热读 (12 供应商 JSON)',
        warmup: 20,
        iterations: 300,
        budgetMaxP95Ms: 2,
        fn: async () => {
          const val = await repo.get<typeof demoProviders>('ai_providers')
          expect(val?.length).toBe(12)
        }
      })
      recordMetric(readMetric)

      const writeMetric = await measureAsync({
        id: 'settings_repo_write_through_set',
        group: '2-settings-cache',
        label: 'SettingsRepository 写穿更新 (SQLite + 缓存)',
        warmup: 5,
        iterations: 50,
        budgetMaxP95Ms: 20,
        fn: async (iter) => {
          await repo.set('feature_settings', {
            compactSidebar: iter % 2 === 0,
            revision: iter,
            theme: 'light'
          })
        }
      })
      recordMetric(writeMetric)

      const settingsMap: Record<string, unknown> = {
        ai_providers: demoProviders,
        global_models: { chat: { providerId: 'demo-provider-0', modelId: 'demo-model-0-0' } },
        user_profile: { displayName: 'Alice', email: 'user@example.com' },
        rag_config: { enabled: true, topK: 8 },
        feature_settings: { compactSidebar: true, compressImagesOnInsert: true },
        cloud_sync_config: { enabled: false },
        incremental_sync_config: { target: 's3' },
        hotkey_config: { toggle: 'Alt+Space' },
        mcp_server_config: { port: 3456 },
        __derived_hydration_state_v1: { done: true },
        __session_file_aliases_v1: { 'Personal::a': 'a' },
        __session_sync_mtime_v1: { 'Personal/a': [1_700_000_000_000, 1024] },
        __agent_fts_rowid_sync_version: 'v1',
        __agent_schema_compat_version: 'v5'
      }
      for (let i = 0; i < 26; i += 1) {
        settingsMap[`app_pref_key_${i}`] = { index: i, enabled: i % 2 === 0, label: `Option ${i}` }
      }

      const groupMetric = measureSync({
        id: 'settings_group_by_domain_40keys',
        group: '2-settings-cache',
        label: 'SETTINGS_SYNC_EXCLUDED_KEYS 40 键域分组',
        warmup: 50,
        iterations: 1000,
        budgetMaxP95Ms: 1,
        fn: () => {
          const grouped = groupSettingsByDomainFile(settingsMap)
          expect(grouped['app_preferences.json']?.['cloud_sync_config']).toBeUndefined()
          expect(grouped['app_preferences.json']?.['__session_sync_mtime_v1']).toBeUndefined()
        }
      })
      recordMetric(groupMetric)
    } finally {
      await ctx.close()
    }
  })

  it('Hot Path 3: Session disk sync mtime watermark & 200-session reconcile', async () => {
    const ctx = await createRealAgentSqliteContext('baishou-bench-reconcile-')
    const tempFsRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-bench-sessions-'))
    try {
      const nodeFs = new NodeFileSystem()
      const pathService = new TempStoragePathService(tempFsRoot, 'Personal')
      const fileService = new SessionFileService(pathService, nodeFs)
      const sessionRepo = new SessionRepository(ctx.db)
      const syncService = new SessionSyncService(sessionRepo, fileService)

      const vaults = [
        { name: 'Personal', id: deriveLegacyVaultId('Personal'), count: 120 },
        { name: 'Work', id: deriveLegacyVaultId('Work'), count: 80 }
      ]
      const baseTime = new Date('2026-06-01T08:00:00.000Z').getTime()
      const sessionFilesMeta: Array<{
        sessionId: string
        vaultName: string
        vaultId: string
        fullPath: string
      }> = []

      for (const vault of vaults) {
        const dir = path.join(tempFsRoot, vault.name, 'Sessions')
        await fs.mkdir(dir, { recursive: true })
        for (let i = 0; i < vault.count; i += 1) {
          const sessionId = `bench-${vault.name.toLowerCase()}-s-${String(i).padStart(3, '0')}`
          const updatedAt = new Date(baseTime + i * 1000)
          const agg = buildDemoSessionAggregate({
            sessionId,
            vaultId: vault.id,
            vaultName: vault.name,
            assistantId: 'latte',
            messageCount: 4,
            updatedAt
          })
          const fullPath = path.join(dir, `${sessionId}.json`)
          await fs.writeFile(fullPath, JSON.stringify(agg), 'utf8')
          sessionFilesMeta.push({
            sessionId,
            vaultName: vault.name,
            vaultId: vault.id,
            fullPath
          })
        }
      }

      let persistedMtimes: SessionSyncMtimeMap = {}
      // 首次冷灌库，建立 200 会话 DB 记录与 mtime 水位
      await syncService.reconcileFromDisks({
        activeVaultName: 'Personal',
        activeVaultId: deriveLegacyVaultId('Personal'),
        diskVaultNames: ['Personal', 'Work'],
        vaultIdByName: {
          Personal: deriveLegacyVaultId('Personal'),
          Work: deriveLegacyVaultId('Work')
        },
        knownSessionSyncMtimes: persistedMtimes,
        onSessionSyncMtimesUpdated: (next) => {
          persistedMtimes = next
        }
      })
      expect(Object.keys(persistedMtimes)).toHaveLength(200)

      // 3a. 纯 mtime 水位 200 条比对 + Map 相等性检查
      const sampleKeys = Object.entries(persistedMtimes)
      const watermarkMetric = measureSync({
        id: 'session_mtime_watermark_check_200',
        group: '3-session-reconcile',
        label: '200 会话 mtime/size 水位判定 + Map 等价比较',
        warmup: 30,
        iterations: 500,
        budgetMaxP95Ms: 2,
        fn: () => {
          let unchanged = 0
          for (const [, entry] of sampleKeys) {
            if (isSessionDiskStatUnchanged(entry, entry.mtimeMs + 0.4, entry.size)) {
              unchanged += 1
            }
          }
          expect(unchanged).toBe(200)
          expect(areSessionSyncMtimeMapsEqual(persistedMtimes, persistedMtimes)).toBe(true)
        }
      })
      recordMetric(watermarkMetric)

      // 3b. 200 会话热态 reconcile（mtime 水位全命中，零重读/零写库）
      const warmReconcileMetric = await measureAsync({
        id: 'session_reconcile_200_warm_skip',
        group: '3-session-reconcile',
        label: '200 会话真实磁盘 Reconcile (mtime 命中全跳过)',
        warmup: 2,
        iterations: 12,
        budgetMaxP95Ms: 80,
        fn: async () => {
          let importedCount = 0
          await syncService.reconcileFromDisks({
            activeVaultName: 'Personal',
            activeVaultId: deriveLegacyVaultId('Personal'),
            diskVaultNames: ['Personal', 'Work'],
            vaultIdByName: {
              Personal: deriveLegacyVaultId('Personal'),
              Work: deriveLegacyVaultId('Work')
            },
            knownSessionSyncMtimes: persistedMtimes,
            onSessionImported: () => {
              importedCount += 1
            }
          })
          expect(importedCount).toBe(0)
        }
      })
      recordMetric(warmReconcileMetric)

      // 3c. 200 会话增量 reconcile（5 个会话文件真实变更 + 195 个水位跳过）
      const deltaReconcileMetric = await measureAsync({
        id: 'session_reconcile_200_delta_5',
        group: '3-session-reconcile',
        label: '200 会话真实磁盘 Reconcile (5 变更 + 195 跳过)',
        warmup: 1,
        iterations: 8,
        budgetMaxP95Ms: 250,
        beforeEach: async (iter) => {
          const offset = Math.max(0, iter) + 1
          for (let k = 0; k < 5; k += 1) {
            const target = sessionFilesMeta[k]!
            const nextTime = new Date(Date.now() + offset * 5000 + k * 100)
            const agg = buildDemoSessionAggregate({
              sessionId: target.sessionId,
              vaultId: target.vaultId,
              vaultName: target.vaultName,
              assistantId: 'latte',
              messageCount: 4,
              updatedAt: nextTime,
              markerToken: `delta-${offset}-${k}`
            })
            await fs.writeFile(target.fullPath, JSON.stringify(agg), 'utf8')
            await fs.utimes(target.fullPath, nextTime, nextTime)
          }
        },
        fn: async () => {
          let importedCount = 0
          await syncService.reconcileFromDisks({
            activeVaultName: 'Personal',
            activeVaultId: deriveLegacyVaultId('Personal'),
            diskVaultNames: ['Personal', 'Work'],
            vaultIdByName: {
              Personal: deriveLegacyVaultId('Personal'),
              Work: deriveLegacyVaultId('Work')
            },
            knownSessionSyncMtimes: persistedMtimes,
            onSessionImported: () => {
              importedCount += 1
            },
            onSessionSyncMtimesUpdated: (next) => {
              persistedMtimes = next
            }
          })
          expect(importedCount).toBe(5)
        }
      })
      recordMetric(deltaReconcileMetric)

      // 验证 mtimeKey 构造与持久化一致性
      const sampleKey = sessionSyncMtimeKey('Personal', sessionFilesMeta[0]!.sessionId)
      expect(persistedMtimes[sampleKey]).toBeDefined()
    } finally {
      await ctx.close()
      await fs.rm(tempFsRoot, { recursive: true, force: true })
    }
  })

  it('Hot Path 4: 1000-diary shadow index embed_content_hash pending scan', async () => {
    const shadowCtx = await createRealShadowSqliteContext('baishou-bench-shadow-')
    try {
      const vaultId = deriveLegacyVaultId('Personal')
      const repo = new ShadowIndexRepository(shadowCtx.db, vaultId)
      const bodyBlock =
        'Alice recorded daily reflections about reading, walking in the park, and organizing notes. '.repeat(
          16
        )

      const payloads: UpsertShadowIndexPayload[] = Array.from({ length: 1000 }, (_, idx) => {
        const year = 2024 + Math.floor(idx / 365)
        const dayOfYear = idx % 365
        const dateObj = new Date(Date.UTC(year, 0, 1 + dayOfYear, 9, 0, 0))
        const iso = dateObj.toISOString()
        const dayStr = iso.slice(0, 10)
        return {
          date: iso,
          createdAt: iso,
          updatedAt: iso,
          contentHash: `content-hash-${idx}`,
          isFavorite: idx % 10 === 0,
          hasMedia: idx % 7 === 0,
          rawContent: `# Diary ${dayStr}\n\nEntry #${idx}: ${bodyBlock}`,
          tags: 'reflection,notes',
          filePath: `Journals/${dayStr.slice(0, 4)}/${dayStr.slice(5, 7)}/${dayStr}.md`
        }
      })

      const rowIds = await repo.batchUpsert(payloads)
      expect(rowIds).toHaveLength(1000)

      // 模拟 950 篇已回填 embed_content_hash，50 篇旧库记录尚未回填（embed_content_hash IS NULL）
      const hashEntries = rowIds.slice(0, 950).map((id, idx) => ({
        id,
        embedContentHash: `sha256-embed-${String(idx).padStart(4, '0')}`
      }))
      await repo.updateEmbedContentHashes(hashEntries)
      const unhashedIds = rowIds.slice(950)
      await shadowCtx.manager.getClient().execute({
        sql: `UPDATE journals_index SET embed_content_hash = NULL WHERE id IN (${unhashedIds.map(() => '?').join(',')})`,
        args: unhashedIds
      })

      const optimizedScanMetric = await measureAsync({
        id: 'shadow_index_1000_embed_scan_hashed',
        group: '4-shadow-index-1000',
        label: '1000 条日记影子索引待嵌入扫描 (omitRawContentWhenHashed=true)',
        warmup: 3,
        iterations: 25,
        budgetMaxP95Ms: 40,
        fn: async () => {
          const rows = await repo.listForEmbedDetection({ omitRawContentWhenHashed: true })
          expect(rows).toHaveLength(1000)
          const withRaw = rows.filter((r) => Boolean(r.rawContent))
          expect(withRaw).toHaveLength(50)
        }
      })
      recordMetric(optimizedScanMetric)

      const fullScanMetric = await measureAsync({
        id: 'shadow_index_1000_embed_scan_full',
        group: '4-shadow-index-1000',
        label: '1000 条日记影子索引全量正文扫描 (omitRawContentWhenHashed=false 对照)',
        warmup: 3,
        iterations: 25,
        budgetMaxP95Ms: 80,
        fn: async () => {
          const rows = await repo.listForEmbedDetection({ omitRawContentWhenHashed: false })
          expect(rows).toHaveLength(1000)
          const withRaw = rows.filter((r) => Boolean(r.rawContent))
          expect(withRaw).toHaveLength(1000)
        }
      })
      recordMetric(fullScanMetric)
    } finally {
      await shadowCtx.close()
    }
  })

  it('Hot Path 5: Mobile session LRU cache hit & mapSessionMessageFromDb batch latency', () => {
    clearAllMobileSessionCaches()
    const vaultId = deriveLegacyVaultId('Personal')

    // 构造 40 条含文本、思考过程、工具调用与附件的真实 DB 消息样本
    const rawDbMessages = Array.from({ length: 40 }, (_, idx) => ({
      id: `mobile-msg-${idx}`,
      role: idx % 2 === 0 ? 'user' : 'assistant',
      orderIndex: idx,
      createdAt: new Date(1_780_000_000_000 + idx * 1000),
      inputTokens: 120 + idx,
      outputTokens: 240 + idx,
      parts: [
        ...(idx % 2 === 1
          ? [
              {
                id: `mobile-msg-${idx}-reasoning`,
                type: 'text',
                data: {
                  isReasoning: true,
                  text: `Step-by-step reasoning note #${idx} analyzing diary context.`
                }
              }
            ]
          : []),
        {
          id: `mobile-msg-${idx}-text`,
          type: 'text',
          data: {
            isReasoning: false,
            text: `Message #${idx}: Alice reviewed the weekly summary and prepared the next plan.`,
            ...(idx % 5 === 0
              ? {
                  skillRefs: [{ name: 'weekly-review', description: 'Weekly review template' }],
                  fileRefs: [{ path: 'Journals/2026/06/2026-06-01.md', label: 'June 1 Note' }]
                }
              : {})
          }
        },
        ...(idx % 4 === 1
          ? [
              {
                id: `mobile-msg-${idx}-tool`,
                type: 'tool',
                data: {
                  name: 'diary_search',
                  callId: `call-${idx}`,
                  status: 'completed',
                  arguments: { query: 'weekly plan' },
                  result: { hits: 3 }
                }
              }
            ]
          : []),
        ...(idx % 8 === 0
          ? [
              {
                id: `mobile-msg-${idx}-att`,
                type: 'image',
                data: {
                  fileName: `photo-${idx}.png`,
                  mimeType: 'image/png',
                  filePath: `Attachments/images/photo-${idx}.png`,
                  data: 'AAAA'.repeat(256)
                }
              }
            ]
          : [])
      ]
    }))

    const mapMetric = measureSync({
      id: 'mobile_map_session_message_40',
      group: '5-mobile-session-cache',
      label: '移动端 mapSessionMessageFromDb 单窗 40 条消息映射',
      warmup: 20,
      iterations: 200,
      budgetMaxP95Ms: 5,
      fn: () => {
        const mapped = rawDbMessages.map((m) =>
          mapSessionMessageFromDb(m, {
            storageRoot: '/mock-storage/baishou',
            attachmentsBasePath: '/mock-storage/baishou/Personal/Attachments'
          })
        )
        expect(mapped).toHaveLength(40)
      }
    })
    recordMetric(mapMetric)

    // 预填充 8 条消息缓存 + 64 条元信息缓存
    const mappedWindow = rawDbMessages.map((m) =>
      mapSessionMessageFromDb(m, {
        storageRoot: '/mock-storage/baishou',
        attachmentsBasePath: '/mock-storage/baishou/Personal/Attachments'
      })
    )
    for (let s = 0; s < 8; s += 1) {
      mobileSessionMessageCache.set(`cached-sess-${s}`, {
        vaultId,
        messages: mappedWindow as never,
        loadedFromEnd: mappedWindow.length,
        fetchHasMore: true,
        compactionAnchor: null,
        compactionAnchorResolved: true
      })
    }
    mobileSessionMetaCache.primeMany(
      vaultId,
      Array.from({ length: 64 }, (_, s) => ({
        id: `cached-sess-${s}`,
        assistantId: s % 2 === 0 ? 'latte' : 'assistant-demo-2',
        providerId: 'demo-provider',
        modelId: 'demo-model',
        totalInputTokens: 1000 + s,
        totalOutputTokens: 500 + s
      }))
    )

    const lruMetric = measureSync({
      id: 'mobile_session_lru_cache_hit',
      group: '5-mobile-session-cache',
      label: '移动端会话消息+元信息双 LRU 缓存命中',
      warmup: 200,
      iterations: 5000,
      budgetMaxP95Ms: 0.5,
      fn: (iter) => {
        const sid = `cached-sess-${Math.abs(iter) % 8}`
        const msgEntry = mobileSessionMessageCache.get(vaultId, sid)
        const metaEntry = mobileSessionMetaCache.get(vaultId, sid)
        expect(msgEntry?.messages.length).toBe(40)
        expect(metaEntry?.id).toBe(sid)
      }
    })
    recordMetric(lruMetric)
    clearAllMobileSessionCaches()
  })
})
