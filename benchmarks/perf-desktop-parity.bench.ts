import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  createSqlExecutorFromDrizzleDb,
  GraphRepository,
  SqliteHybridSearchRepository
} from '@baishou/database'
import { deriveLegacyVaultId, type AgentMessage, type AgentPart } from '@baishou/shared'
import { VAULT_EXTERNAL_PATHS_FILE } from '@baishou/core/shared'
import { mapAgentMessageForRenderer } from '../apps/desktop/src/main/ipc/map-agent-message-for-renderer'
import {
  clearMainStreamSnapshot,
  ElectronStreamEmitter
} from '../apps/desktop/src/main/ipc/electron-stream-emitter'
import {
  ensureDesktopDirCached,
  invalidateDesktopPathCaches,
  readCachedExternalPaths,
  readCachedSettingsJson,
  readCachedVaultRegistryEntries,
  resolveVerifiedDesktopRoot,
  writeCachedSettingsJson
} from '../apps/desktop/src/main/services/desktop-path-cache.util'
import { seedGraphDataset, seedMemoryEmbeddings } from './helpers/bench-fixtures.helper'
import { createRealAgentSqliteContext, initExtendedAgentTables } from './helpers/real-sqlite.helper'
import { writeBenchmarkSuiteReport } from './helpers/report-writer.helper'
import { measureAsync, measureSync, type BenchmarkMetric } from './stats.util'

const collectedMetrics: BenchmarkMetric[] = []

function recordMetric(metric: BenchmarkMetric): void {
  collectedMetrics.push(metric)
}

function buildDesktopSampleMessages(count: number): Array<{
  msg: AgentMessage
  parts: AgentPart[]
}> {
  const baseTs = Date.parse('2026-06-01T08:00:00.000Z')
  return Array.from({ length: count }, (_, idx) => {
    const id = `desktop-msg-${idx}`
    const createdAt = new Date(baseTs + idx * 1000)
    const isAssistant = idx % 2 === 1
    const parts: AgentPart[] = []
    if (isAssistant) {
      parts.push({
        id: `${id}-r`,
        messageId: id,
        sessionId: 'desktop-sess-bench',
        type: 'text',
        data: JSON.stringify({
          seq: 0,
          text: `Reasoning draft #${idx} reviewing Alice's reading notes and hiking gear checklist.`,
          isReasoning: true
        }),
        createdAt
      })
      parts.push({
        id: `${id}-t`,
        messageId: id,
        sessionId: 'desktop-sess-bench',
        type: 'tool',
        data: JSON.stringify({
          seq: 1,
          callId: `call-${idx}`,
          name: 'search_diaries',
          status: 'completed',
          arguments: { query: 'GreenPark' },
          result: { count: 3 }
        }),
        createdAt
      })
    }
    parts.push({
      id: `${id}-body`,
      messageId: id,
      sessionId: 'desktop-sess-bench',
      type: 'text',
      data: JSON.stringify({
        seq: 2,
        text: `Desktop message #${idx}: Alice and Bob summarized weekly journaling milestones.`,
        skillRefs: idx % 5 === 0 ? [{ command: 'plan', content: 'Weekly plan' }] : undefined,
        fileRefs:
          idx % 4 === 0
            ? [{ relativePath: 'Journals/2026/06/2026-06-01.md', origin: 'mention' }]
            : undefined
      }),
      createdAt
    })
    if (idx % 8 === 0) {
      parts.push({
        id: `${id}-att`,
        messageId: id,
        sessionId: 'desktop-sess-bench',
        type: 'attachment',
        data: {
          seq: 3,
          name: `photo-${idx}.png`,
          mimeType: 'image/png',
          url: `local-file:///demo/photo-${idx}.png`
        },
        createdAt
      })
    }
    return {
      msg: {
        id,
        sessionId: 'desktop-sess-bench',
        role: isAssistant ? 'assistant' : 'user',
        isSummary: false,
        orderIndex: idx,
        createdAt
      },
      parts
    }
  })
}

describe('BaiShou Desktop Parity & Main-Process Hot Path Benchmark Suite (Hot Path 11)', () => {
  afterAll(async () => {
    clearMainStreamSnapshot()
    invalidateDesktopPathCaches()
    await writeBenchmarkSuiteReport('03-desktop-parity', collectedMetrics)
  })

  it('Hot Path 11a: Desktop 40-message single-pass renderer mapping & 200-token stream IPC coalescing', () => {
    const sample40 = buildDesktopSampleMessages(40)
    const mapMetric = measureSync({
      id: 'desktop_map_agent_message_40',
      group: '11-desktop-parity-hotpaths',
      label: '桌面端 40 条富消息单趟映射 (mapAgentMessageForRenderer)',
      warmup: 15,
      iterations: 150,
      budgetMaxP95Ms: 5,
      fn: () => {
        let totalLen = 0
        for (const item of sample40) {
          const mapped = mapAgentMessageForRenderer(item.msg, item.parts, true)
          totalLen += mapped.content.length
        }
        expect(totalLen).toBeGreaterThan(1000)
      }
    })
    recordMetric(mapMetric)

    const tokens = Array.from({ length: 200 }, (_, i) => `tok${i} `)
    const streamMetric = measureSync({
      id: 'desktop_stream_emitter_200_tokens',
      group: '11-desktop-parity-hotpaths',
      label: '桌面主进程 200 Token 流式帧级合并 IPC 推送 (ElectronStreamEmitter)',
      warmup: 10,
      iterations: 120,
      budgetMaxP95Ms: 3,
      fn: () => {
        let ipcSends = 0
        const fakeEvent = {
          sender: {
            isDestroyed: () => false,
            send: () => {
              ipcSends += 1
            }
          }
        } as unknown as Electron.IpcMainInvokeEvent
        const emitter = new ElectronStreamEmitter(fakeEvent, 16)
        const sid = 'bench-desktop-stream'
        for (const tok of tokens) {
          emitter.sendChunk(sid, tok)
        }
        emitter.sendFinish(sid, { messageId: 'm-bench-done' })
        // 200 个高频 token 经首帧直发 + 帧合批 + 结束冲刷，IPC 次数压缩至 3 次（含 finish）
        expect(ipcSends).toBeLessThanOrEqual(4)
      }
    })
    recordMetric(streamMetric)
  })

  it('Hot Path 11b: Desktop PathService stat-validated cache (200 resolves)', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-bench-dpath-'))
    try {
      invalidateDesktopPathCaches()
      const settingsFile = path.join(tempDir, 'baishou_settings.json')
      const registryFile = path.join(tempDir, 'vault_registry.json')
      const vaultDir = path.join(tempDir, 'Personal')
      const sysDir = path.join(vaultDir, '.baishou')
      const fallbackRoot = path.join(tempDir, 'Vaults')
      await ensureDesktopDirCached(sysDir)
      await writeCachedSettingsJson(settingsFile, {
        custom_storage_root: tempDir,
        active_vault_id: 'v-personal'
      })
      await fs.writeFile(
        registryFile,
        JSON.stringify([
          { id: 'v-personal', name: 'Personal' },
          { id: 'v-work', name: 'Work' }
        ]),
        'utf8'
      )
      await fs.writeFile(
        path.join(sysDir, VAULT_EXTERNAL_PATHS_FILE),
        JSON.stringify({ journalsDirectory: null, summariesDirectory: null }),
        'utf8'
      )
      const loadExternal = async () =>
        JSON.parse(
          await fs.readFile(path.join(sysDir, VAULT_EXTERNAL_PATHS_FILE), 'utf8')
        ) as Record<string, unknown>

      const pathMetric = await measureAsync({
        id: 'desktop_path_cache_resolve_200',
        group: '11-desktop-parity-hotpaths',
        label: '桌面端路径服务 200 次高频解析 (settings+registry+root+external)',
        warmup: 3,
        iterations: 20,
        budgetMaxP95Ms: 140,
        fn: async () => {
          for (let i = 0; i < 200; i += 1) {
            const settings = await readCachedSettingsJson(settingsFile)
            const root = await resolveVerifiedDesktopRoot(
              String(settings.custom_storage_root ?? ''),
              fallbackRoot
            )
            const vaults = await readCachedVaultRegistryEntries(registryFile)
            await ensureDesktopDirCached(sysDir)
            await readCachedExternalPaths(sysDir, loadExternal)
            expect(root).toBe(tempDir)
            expect(vaults).toHaveLength(2)
          }
        }
      })
      recordMetric(pathMetric)
    } finally {
      invalidateDesktopPathCaches()
      await fs.rm(tempDir, { recursive: true, force: true })
    }
  })

  it('Hot Path 11c: Desktop cross-instance WeakMap vector search (fresh repo per IPC call)', async () => {
    const ctx = await createRealAgentSqliteContext('baishou-bench-desktop-xinst-')
    try {
      await initExtendedAgentTables(ctx.client)
      const vaultId = deriveLegacyVaultId('Personal')
      const { queryVector: memQuery } = await seedMemoryEmbeddings({
        client: ctx.client,
        vaultId,
        count: 1500,
        dimension: 1536
      })
      const { queryVector: graphQuery } = await seedGraphDataset({
        client: ctx.client,
        vaultId,
        nodeCount: 600,
        edgeCount: 1200,
        vectorDim: 384
      })

      // 模拟桌面 rag-query.ipc.ts 每次搜索都 new SqliteHybridSearchRepository + new GraphRepository
      const crossInstMetric = await measureAsync({
        id: 'desktop_cross_instance_vector_search',
        group: '11-desktop-parity-hotpaths',
        label: '桌面端跨实例每次新建 Repo 联合向量检索 (1500x1536 + 600x384)',
        warmup: 2,
        iterations: 15,
        budgetMaxP95Ms: 18,
        fn: async () => {
          const freshHybrid = new SqliteHybridSearchRepository(
            createSqlExecutorFromDrizzleDb(ctx.db)
          )
          const freshGraph = new GraphRepository(ctx.db)
          const [memHits, graphHits] = await Promise.all([
            freshHybrid.queryNativeVector(memQuery, 15, { vaultId, threshold: 0.2 }),
            freshGraph.searchNodesByVector(vaultId, graphQuery, 10)
          ])
          expect(memHits.length).toBeGreaterThanOrEqual(10)
          expect(graphHits).toHaveLength(10)
        }
      })
      recordMetric(crossInstMetric)
    } finally {
      await ctx.close()
    }
  })
})
