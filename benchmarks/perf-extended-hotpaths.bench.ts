import { afterAll, describe, expect, it } from 'vitest'
import { HybridSearchService } from '@baishou/ai'
import {
  GraphRagService,
  buildSharedContextText,
  computeSharedMemoryCopyPreview,
  mergeColdShardsWithHotMessages,
  parseJournalMarkdown,
  planSessionColdShards
} from '@baishou/core'
import {
  GraphRepository,
  MessageRepository,
  SessionRepository,
  ShadowIndexRepository,
  SqliteHybridSearchRepository
} from '@baishou/database'
import { deriveLegacyVaultId } from '@baishou/shared'
import { mapShadowRowToMeta } from '../packages/core/src/diary/diary-query'
import {
  buildDemoJournalMarkdownDocs,
  buildDiaryShadowPayloads,
  seedGraphDataset,
  seedMemoryEmbeddings
} from './helpers/bench-fixtures.helper'
import {
  createRealAgentSqliteContext,
  createRealShadowSqliteContext,
  initExtendedAgentTables
} from './helpers/real-sqlite.helper'
import { writeBenchmarkSuiteReport } from './helpers/report-writer.helper'
import { measureAsync, measureSync, type BenchmarkMetric } from './stats.util'

const collectedMetrics: BenchmarkMetric[] = []

function recordMetric(metric: BenchmarkMetric): void {
  collectedMetrics.push(metric)
}

describe('BaiShou Extended Heavy-Load Benchmark Suite (Hot Paths 6-10)', () => {
  afterAll(async () => {
    await writeBenchmarkSuiteReport('02-extended-hotpaths', collectedMetrics)
  })

  it('Hot Path 6: Hybrid Search & 1500x1536 Vector Cosine + FTS RRF Fusion', async () => {
    const ctx = await createRealAgentSqliteContext('baishou-bench-hybrid-')
    try {
      await initExtendedAgentTables(ctx.client)
      const vaultId = deriveLegacyVaultId('Personal')
      const { queryVector } = await seedMemoryEmbeddings({
        client: ctx.client,
        vaultId,
        count: 1500,
        dimension: 1536
      })

      const hybridRepo = new SqliteHybridSearchRepository(ctx.client)
      const hybridService = new HybridSearchService(hybridRepo)

      const vectorMetric = await measureAsync({
        id: 'hybrid_vector_1500x1536_js_cosine',
        group: '6-hybrid-vector-search',
        label: '1500x1536 向量余弦相似度 Top-15 检索 (JS Cosine)',
        warmup: 2,
        iterations: 12,
        budgetMaxP95Ms: 15,
        fn: async () => {
          const hits = await hybridRepo.queryNativeVector(queryVector, 15, {
            vaultId,
            threshold: 0.2
          })
          expect(hits.length).toBeGreaterThanOrEqual(10)
        }
      })
      recordMetric(vectorMetric)

      const ftsMetric = await measureAsync({
        id: 'hybrid_fts_1500_keyword_search',
        group: '6-hybrid-vector-search',
        label: '1500 块向量库关键词多词匹配与评分排序 (Top-15)',
        warmup: 3,
        iterations: 25,
        budgetMaxP95Ms: 40,
        fn: async () => {
          const hits = await hybridRepo.queryFTS('河畔公园 徒步路线', 15, { vaultId })
          expect(hits.length).toBeGreaterThanOrEqual(10)
        }
      })
      recordMetric(ftsMetric)

      const rrfMetric = await measureAsync({
        id: 'hybrid_search_1500_rrf_fusion',
        group: '6-hybrid-vector-search',
        label: '1500x1536 混合检索 (Vector + FTS 并发 + RRF 融合)',
        warmup: 2,
        iterations: 12,
        budgetMaxP95Ms: 25,
        fn: async () => {
          const results = await hybridService.search({
            queryText: '河畔公园 徒步路线 装备清单',
            queryVector,
            topK: 15,
            similarityThreshold: 0.2,
            filter: { vaultId }
          })
          expect(results.length).toBe(15)
        }
      })
      recordMetric(rrfMetric)
    } finally {
      await ctx.close()
    }
  })

  it('Hot Path 7: 1000-Diary Shadow Index Batch Upsert, List/Sort & Search', async () => {
    const shadowCtx = await createRealShadowSqliteContext('baishou-bench-diary-1000-')
    try {
      const vaultId = deriveLegacyVaultId('Personal')
      const repo = new ShadowIndexRepository(shadowCtx.db, vaultId)
      const payloads = buildDiaryShadowPayloads(1000)

      // 7a: 200 篇日记批量写入（含主表 upsert + FTS5 同步）
      const batch200 = payloads.slice(0, 200)
      const batchUpsertMetric = await measureAsync({
        id: 'diary_shadow_200_batch_upsert',
        group: '7-diary-1000-list-search',
        label: '200 篇日记影子索引批量写入 + FTS5 同步 (batchUpsert)',
        warmup: 1,
        iterations: 5,
        budgetMaxP95Ms: 120,
        fn: async () => {
          const ids = await repo.batchUpsert(batch200)
          expect(ids).toHaveLength(200)
        }
      })
      recordMetric(batchUpsertMetric)

      // 灌满 1000 篇日记
      const restIds = await repo.batchUpsert(payloads.slice(200))
      expect(restIds).toHaveLength(800)

      // 7b: 1000 篇日记筛选分页 50 条 + mapShadowRowToMeta 列表转换
      const listMetric = await measureAsync({
        id: 'diary_1000_list_filtered_page50',
        group: '7-diary-1000-list-search',
        label: '1000 篇日记列表分页加载 50 篇 + Meta/预览映射',
        warmup: 5,
        iterations: 30,
        budgetMaxP95Ms: 25,
        fn: async () => {
          const rows = await repo.listFiltered({
            orderBy: 'desc',
            limit: 50,
            offset: 100
          })
          const metas = rows.map((row) => mapShadowRowToMeta(row))
          expect(metas).toHaveLength(50)
        }
      })
      recordMetric(listMetric)

      // 7c: 1000 篇日记搜索（仅 8 篇命中，覆盖 FTS + LIKE 兜底合并排序全路径）
      const searchMetric = await measureAsync({
        id: 'diary_1000_search_fts_and_like',
        group: '7-diary-1000-list-search',
        label: '1000 篇日记正文检索 (低命中触发 FTS + LIKE 兜底排序)',
        warmup: 4,
        iterations: 25,
        budgetMaxP95Ms: 15,
        fn: async () => {
          const hits = await repo.searchFTS('河畔露营计划', 20, 0)
          expect(hits.length).toBeGreaterThanOrEqual(5)
        }
      })
      recordMetric(searchMetric)
    } finally {
      await shadowCtx.close()
    }
  })

  it('Hot Path 8: Large Session (240 msgs x 20 sessions = 1200 msgs) Pagination & Content Search', async () => {
    const ctx = await createRealAgentSqliteContext('baishou-bench-large-session-')
    try {
      const vaultId = deriveLegacyVaultId('Personal')
      const sessionRepo = new SessionRepository(ctx.db)
      const messageRepo = new MessageRepository(ctx.db)
      const baseTime = Date.parse('2026-06-01T08:00:00.000Z')

      const largeSessionId = 'bench-sess-large-240'
      const sessionsSpec = [
        { id: largeSessionId, count: 240, hasTarget: true },
        ...Array.from({ length: 19 }, (_, idx) => ({
          id: `bench-sess-bg-${String(idx).padStart(2, '0')}`,
          count: 50,
          hasTarget: idx === 3 || idx === 11
        }))
      ]

      for (let sIdx = 0; sIdx < sessionsSpec.length; sIdx += 1) {
        const spec = sessionsSpec[sIdx]!
        const updatedAt = new Date(baseTime + sIdx * 60_000)
        const messages = Array.from({ length: spec.count }, (_, mIdx) => {
          const msgId = `${spec.id}-m-${mIdx}`
          const isTargetMsg = spec.hasTarget && mIdx === Math.floor(spec.count / 2)
          const role = mIdx % 2 === 0 ? ('user' as const) : ('assistant' as const)
          const bodyText = isTargetMsg
            ? `Alice 和 Bob 讨论了星光观测营地路线图与便携望远镜清单（会话 ${spec.id} 第 ${mIdx} 条）。`
            : `Regular conversation turn #${mIdx} discussing daily reading schedule, markdown notes, and project planning details for session ${spec.id}.`
          const createdAt = new Date(updatedAt.getTime() - (spec.count - mIdx) * 1000)
          const parts: Array<Record<string, unknown>> = []
          if (role === 'assistant') {
            parts.push({
              id: `${msgId}-reasoning`,
              messageId: msgId,
              sessionId: spec.id,
              type: 'text',
              data: {
                text: `Internal reasoning draft for turn #${mIdx} checking context and user preferences.`,
                isReasoning: true,
                seq: 0
              },
              createdAt
            })
          }
          parts.push({
            id: `${msgId}-text`,
            messageId: msgId,
            sessionId: spec.id,
            type: 'text',
            data: {
              text: bodyText,
              isReasoning: false,
              seq: 1
            },
            createdAt
          })
          return {
            id: msgId,
            sessionId: spec.id,
            role,
            isSummary: false,
            orderIndex: mIdx,
            providerId: 'demo-provider',
            modelId: 'demo-model',
            createdAt,
            parts
          }
        })

        await sessionRepo.upsertAggregate({
          session: {
            id: spec.id,
            title: `Conversation ${spec.id}`,
            vaultId,
            vaultName: 'Personal',
            assistantId: 'latte',
            isPinned: sIdx === 0,
            providerId: 'demo-provider',
            modelId: 'demo-model',
            totalInputTokens: 2000,
            totalOutputTokens: 1500,
            totalCacheReadInputTokens: 0,
            totalCacheWriteInputTokens: 0,
            totalCostMicros: 300,
            createdAt: new Date(updatedAt.getTime() - 120_000),
            updatedAt
          },
          messages,
          snapshots: []
        } as never)
      }

      // 8a: 240 条大对话分页加载 50 条（含多 part 排序）
      const paginateMetric = await measureAsync({
        id: 'session_240msg_paginate_50',
        group: '8-session-large-paginate-search',
        label: '240 条大对话分页加载 50 条消息 + Parts 排序',
        warmup: 5,
        iterations: 35,
        budgetMaxP95Ms: 20,
        fn: async () => {
          const rows = await sessionRepo.getMessagesBySession(largeSessionId, 50, 50)
          expect(rows).toHaveLength(50)
          expect(rows[0]!.parts.length).toBeGreaterThanOrEqual(1)
        }
      })
      recordMetric(paginateMetric)

      // 8b: 全库 20 会话 / ~1200 消息 / ~1800 parts 正文中文关键词搜索 + 摘要组装
      const sessionSearchMetric = await measureAsync({
        id: 'session_1200msg_content_search',
        group: '8-session-large-paginate-search',
        label: '1200 消息全库会话正文检索 + Snippet 摘要 (FTS+LIKE)',
        warmup: 4,
        iterations: 25,
        budgetMaxP95Ms: 45,
        fn: async () => {
          const sessions = await sessionRepo.findAllSessions(
            20,
            0,
            'latte',
            '星光观测营地',
            vaultId
          )
          expect(sessions).toHaveLength(3)
          expect(sessions[0]!.snippet).toContain('星光观测营地')
        }
      })
      recordMetric(sessionSearchMetric)

      // 8c: 跨会话关键词召回（触发 FTS + LIKE 兜底）
      const recallMetric = await measureAsync({
        id: 'message_1200msg_keyword_recall',
        group: '8-session-large-paginate-search',
        label: '1200 消息跨会话关键词召回 (MessageRepository)',
        warmup: 4,
        iterations: 25,
        budgetMaxP95Ms: 45,
        fn: async () => {
          const hits = await messageRepo.searchMessagesByKeyword('星光观测营地', 10, vaultId)
          expect(hits).toHaveLength(3)
        }
      })
      recordMetric(recallMetric)
    } finally {
      await ctx.close()
    }
  })

  it('Hot Path 9: Graph (600 nodes / 2400 edges) & Shared Memory Query Hot Paths', async () => {
    const ctx = await createRealAgentSqliteContext('baishou-bench-graph-')
    try {
      await initExtendedAgentTables(ctx.client)
      const vaultId = deriveLegacyVaultId('Personal')
      const { centerNodeId, queryVector } = await seedGraphDataset({
        client: ctx.client,
        vaultId,
        nodeCount: 600,
        edgeCount: 2400,
        vectorDim: 384
      })

      const graphRepo = new GraphRepository(ctx.db)
      const graphRag = new GraphRagService(graphRepo)

      // 9a: 活跃中心节点 2 跳邻域遍历（走 selectCurrentGraphEdgesTouching）
      const traverseMetric = await measureAsync({
        id: 'graph_600n_2400e_traverse_2hop',
        group: '9-graph-memory-hotpaths',
        label: '图谱 600 节点 / 2400 边活跃节点 2 跳遍历 (traverse)',
        warmup: 4,
        iterations: 25,
        budgetMaxP95Ms: 30,
        fn: async () => {
          const res = await graphRepo.traverse(vaultId, centerNodeId, 2, {
            approvedOnly: true,
            maxNeighborsPerHop: 12
          })
          expect(res.nodes.length).toBeGreaterThanOrEqual(5)
          expect(res.edges.length).toBeGreaterThanOrEqual(5)
        }
      })
      recordMetric(traverseMetric)

      // 9b: 单节点全部边 + 时间线读取（listEdgesTouching + listEntityTimeline）
      const touchingMetric = await measureAsync({
        id: 'graph_600n_2400e_touching_and_timeline',
        group: '9-graph-memory-hotpaths',
        label: '图谱 2400 边单节点邻接边 + 实体时间线读取',
        warmup: 4,
        iterations: 30,
        budgetMaxP95Ms: 25,
        fn: async () => {
          const touching = await graphRepo.listEdgesTouching(vaultId, centerNodeId)
          const timeline = await graphRepo.listEntityTimeline(vaultId, centerNodeId, {
            approvedOnly: true,
            limit: 40
          })
          expect(touching.length).toBeGreaterThanOrEqual(20)
          expect(timeline.edges.length).toBeGreaterThanOrEqual(20)
        }
      })
      recordMetric(touchingMetric)

      // 9c: GraphRAG 双实体网络关系路径检索（含双实体解析 + 最短路径 + 节点水合）
      const ragMetric = await measureAsync({
        id: 'graph_600n_2400e_rag_network',
        group: '9-graph-memory-hotpaths',
        label: 'GraphRAG 双实体关系网络召回 (Alice Bob 最短路径)',
        warmup: 4,
        iterations: 25,
        budgetMaxP95Ms: 35,
        fn: async () => {
          const result = await graphRag.recallRelations({
            vaultId,
            entity: 'Alice Bob',
            mode: 'network',
            depth: 3,
            limit: 12
          })
          expect(result.paths?.length).toBeGreaterThanOrEqual(1)
        }
      })
      recordMetric(ragMetric)

      // 9d: 600 节点 384 维 JS 向量相似度检索
      const nodeVecMetric = await measureAsync({
        id: 'graph_600n_vector_search_js',
        group: '9-graph-memory-hotpaths',
        label: '图谱 600 节点 384 维向量 Top-10 检索 (JS Fallback)',
        warmup: 3,
        iterations: 20,
        budgetMaxP95Ms: 10,
        fn: async () => {
          const hits = await graphRepo.searchNodesByVector(vaultId, queryVector, 10)
          expect(hits).toHaveLength(10)
        }
      })
      recordMetric(nodeVecMetric)

      // 9e: 共同回忆 365 篇日记 + 12 月总结 + 4 周总结预览与文本构建
      const sharedRefDate = new Date('2026-12-20T00:00:00.000Z')
      const demoSummaries = [
        ...Array.from({ length: 11 }, (_, m) => ({
          type: 'monthly',
          startDate: `2026-${String(m + 1).padStart(2, '0')}-01`,
          endDate: `2026-${String(m + 1).padStart(2, '0')}-28`,
          content: `Monthly recap for 2026-${String(m + 1).padStart(2, '0')}: `.repeat(25)
        })),
        {
          type: 'weekly',
          startDate: '2026-12-01',
          endDate: '2026-12-07',
          content: 'Weekly recap week 1 of December: '.repeat(15)
        },
        {
          type: 'weekly',
          startDate: '2026-12-08',
          endDate: '2026-12-14',
          content: 'Weekly recap week 2 of December: '.repeat(15)
        }
      ]
      const demoDiaries = Array.from({ length: 365 }, (_, d) => {
        const dt = new Date(Date.UTC(2026, 0, 1 + d))
        return {
          date: dt.toISOString().slice(0, 10),
          rawContent:
            `Daily entry #${d}: Alice practiced reading, journaling, and walking. `.repeat(16)
        }
      })

      const sharedMemMetric = await measureAsync({
        id: 'shared_memory_365d_preview_build',
        group: '9-graph-memory-hotpaths',
        label: '共同回忆 365 天日记 + 13 篇总结级联预览与正文构建',
        warmup: 10,
        iterations: 100,
        budgetMaxP95Ms: 5,
        fn: async () => {
          const preview = computeSharedMemoryCopyPreview(demoSummaries, demoDiaries, 12, {
            referenceDate: sharedRefDate,
            locale: 'zh'
          })
          const text = await buildSharedContextText(demoSummaries, 12, 'zh', {
            diaries: demoDiaries,
            referenceDate: sharedRefDate
          })
          expect(preview.monthly).toBe(11)
          expect(preview.diary).toBeGreaterThan(0)
          expect(text.length).toBe(preview.estimatedChars)
        }
      })
      recordMetric(sharedMemMetric)
    } finally {
      await ctx.close()
    }
  })

  it('Hot Path 10: Journal Markdown/Attachment Parsing & 1000-Msg Cold Shard Serialization', () => {
    const markdownDocs = buildDemoJournalMarkdownDocs(200)

    const mdParseMetric = measureSync({
      id: 'diary_markdown_parse_200_with_media',
      group: '10-markdown-parse-serialize',
      label: '200 篇带 Frontmatter/标签/多附件日记 Markdown 解析',
      warmup: 10,
      iterations: 60,
      budgetMaxP95Ms: 20,
      fn: () => {
        let totalMedia = 0
        for (const doc of markdownDocs) {
          const parsed = parseJournalMarkdown(doc.raw, doc.date)
          if (parsed) totalMedia += parsed.mediaPaths?.length ?? 0
        }
        expect(totalMedia).toBe(600)
      }
    })
    recordMetric(mdParseMetric)

    const messages1000 = Array.from({ length: 1000 }, (_, idx) => ({
      id: `shard-msg-${idx}`,
      sessionId: 'bench-shard-session',
      role: idx % 2 === 0 ? 'user' : 'assistant',
      orderIndex: idx,
      createdAt: new Date(1_780_000_000_000 + idx * 1000).toISOString(),
      parts: [
        {
          id: `shard-msg-${idx}-p1`,
          type: 'text',
          data: {
            text: `Message #${idx}: Alice and Bob reviewed archived milestones and notes.`,
            isReasoning: false
          }
        }
      ]
    }))

    const shardMetric = measureSync({
      id: 'session_cold_shard_plan_merge_1000',
      group: '10-markdown-parse-serialize',
      label: '1000 条超长会话冷分片切分序列化 + MD5 + 合并排序',
      warmup: 5,
      iterations: 35,
      budgetMaxP95Ms: 40,
      fn: () => {
        const planned = planSessionColdShards({
          sessionId: 'bench-shard-session',
          messages: messages1000,
          options: { hotTailMinMessages: 400, coldShardBatchSize: 200 }
        })
        const coldBatches = planned.artifactsToPersist.map((a) => JSON.parse(a.json).messages)
        const merged = mergeColdShardsWithHotMessages(coldBatches, planned.hotMessages)
        expect(planned.coldShards).toHaveLength(3)
        expect(merged).toHaveLength(1000)
      }
    })
    recordMetric(shardMetric)
  })
})
