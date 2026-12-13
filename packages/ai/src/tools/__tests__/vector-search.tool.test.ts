import { describe, expect, it, vi } from 'vitest'
import { deriveLegacyVaultId } from '@baishou/shared'
import { VectorSearchTool } from '../vector-search.tool'
import type { ToolContext } from '../agent.tool'

function createContext(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    sessionId: 'sess-1',
    vaultId: deriveLegacyVaultId('Personal'),
    vaultName: 'Personal',
    userConfig: {},
    ...overrides
  } as ToolContext
}

describe('VectorSearchTool', () => {
  const tool = new VectorSearchTool()

  it('exposes limit parameter and non-hardcoded min_score description', () => {
    const parsed = tool.parameters.parse({ query: '咖啡', limit: 5 })
    expect(parsed.limit).toBe(5)
    expect(tool.parameters.shape.min_score.description).not.toContain('默认 0.4')
    expect(tool.parameters.shape.min_score.description).toContain('留空则自动使用白守设置')
  })

  it('rejects invalid start_date before embedding', async () => {
    const embedQuery = vi.fn()
    const result = await tool.execute(
      { query: '旅行', start_date: 'not-a-date' },
      createContext({
        embeddingService: { isConfigured: true, embedQuery, embedText: vi.fn() },
        vectorStore: { searchSimilar: vi.fn(), deleteBySource: vi.fn() }
      })
    )

    expect(result).toContain('无效的开始日期')
    expect(embedQuery).not.toHaveBeenCalled()
  })

  it('passes time filter and oversampled candidateK (default topK=10 -> candidateK=30) to vector store', async () => {
    const marchMs = new Date(2024, 2, 15).getTime()
    const searchSimilar = vi.fn().mockResolvedValue([
      {
        embeddingId: 'emb-d1-0',
        sourceType: 'diary',
        sourceId: 'd1',
        groupId: 'g1',
        chunkText: '三月旅行',
        distance: 0.1,
        createdAt: marchMs
      }
    ])
    const searchFts = vi.fn().mockResolvedValue([])

    await tool.execute(
      { query: '旅行', start_date: '2024-03-01', end_date: '2024-03-31', mode: 'vector' },
      createContext({
        embeddingService: {
          isConfigured: true,
          embedQuery: vi.fn().mockResolvedValue([0.1, 0.2]),
          embedText: vi.fn()
        },
        vectorStore: { searchSimilar, searchFts, deleteBySource: vi.fn() }
      })
    )

    expect(searchSimilar).toHaveBeenCalledWith(
      [0.1, 0.2],
      30,
      expect.objectContaining({
        startMs: new Date(2024, 2, 1).getTime(),
        endMs: new Date(2024, 2, 31).getTime() + 24 * 60 * 60 * 1000 - 1,
        vaultId: deriveLegacyVaultId('Personal')
      })
    )
    expect(searchFts).not.toHaveBeenCalled()
  })

  it('allows args.limit to override configured topK', async () => {
    const rows = Array.from({ length: 12 }, (_, idx) => ({
      embeddingId: `emb-${idx}`,
      sourceType: 'memory',
      sourceId: `mem-${idx}`,
      groupId: 'memory',
      chunkText: `独立记忆条目内容_${idx}_${String.fromCharCode(65 + idx)}`,
      distance: 0.05 + idx * 0.01,
      createdAt: Date.parse('2026-08-01T12:00:00Z')
    }))

    const result = await tool.execute(
      { query: '主题', mode: 'vector', limit: 3 },
      createContext({
        userConfig: { rag_top_k: 20 },
        embeddingService: {
          isConfigured: true,
          embedQuery: vi.fn().mockResolvedValue([0.1]),
          embedText: vi.fn()
        },
        vectorStore: {
          searchSimilar: vi.fn().mockResolvedValue(rows),
          deleteBySource: vi.fn()
        }
      })
    )

    expect(result).toContain('topK=3')
    expect(result).toContain('找到 3 条相关记忆')
  })

  it('applies adaptive relative high-score cutoff (topScore - 0.18) when min_score is omitted', async () => {
    const searchSimilar = vi.fn().mockResolvedValue([
      {
        embeddingId: 'e-top',
        sourceType: 'memory',
        sourceId: 'mem-top',
        groupId: 'memory',
        chunkText: '高相关强命中内容',
        distance: 0.1, // score = 0.90 -> adaptive cutoff = max(0.42, 0.72) = 0.72
        createdAt: Date.parse('2026-08-01T12:00:00Z')
      },
      {
        embeddingId: 'e-mid',
        sourceType: 'memory',
        sourceId: 'mem-mid',
        groupId: 'memory',
        chunkText: '合理的生活细节记忆',
        distance: 0.25, // score = 0.75 >= 0.72 (kept)
        createdAt: Date.parse('2026-08-01T12:00:00Z')
      },
      {
        embeddingId: 'e-tail',
        sourceType: 'memory',
        sourceId: 'mem-tail',
        groupId: 'memory',
        chunkText: '高基线长尾水词噪音',
        distance: 0.42, // score = 0.58 < 0.72 (filtered out!)
        createdAt: Date.parse('2026-08-01T12:00:00Z')
      }
    ])

    const autoResult = await tool.execute(
      { query: '测试', mode: 'vector' },
      createContext({
        embeddingService: {
          isConfigured: true,
          embedQuery: vi.fn().mockResolvedValue([0.1]),
          embedText: vi.fn()
        },
        vectorStore: { searchSimilar, deleteBySource: vi.fn() }
      })
    )

    expect(autoResult).toContain('相对自适应')
    expect(autoResult).toContain('高相关强命中内容')
    expect(autoResult).toContain('合理的生活细节记忆')
    expect(autoResult).not.toContain('高基线长尾水词噪音')

    // 显式传入 min_score 时关闭相对自适应截断
    const explicitResult = await tool.execute(
      { query: '测试', mode: 'vector', min_score: 0.5 },
      createContext({
        embeddingService: {
          isConfigured: true,
          embedQuery: vi.fn().mockResolvedValue([0.1]),
          embedText: vi.fn()
        },
        vectorStore: { searchSimilar, deleteBySource: vi.fn() }
      })
    )
    expect(explicitResult).toContain('高基线长尾水词噪音')
  })

  it('prints memory_id so callers can delete by unique key', async () => {
    const result = await tool.execute(
      { query: '主题', mode: 'vector' },
      createContext({
        embeddingService: {
          isConfigured: true,
          embedQuery: vi.fn().mockResolvedValue([0.1]),
          embedText: vi.fn()
        },
        vectorStore: {
          searchSimilar: vi.fn().mockResolvedValue([
            {
              sourceType: 'memory',
              sourceId: 'mem-abc',
              groupId: 'memory',
              chunkText: '喜欢深色主题',
              distance: 0.1,
              createdAt: Date.parse('2026-08-01T12:00:00Z')
            }
          ]),
          deleteBySource: vi.fn()
        }
      })
    )

    expect(result).toContain('类型: memory')
    expect(result).toContain('memory_id: mem-abc')
    expect(result).toContain('喜欢深色主题')
  })

  it('should surface the embed API error instead of saying the model is not configured', async () => {
    const result = await tool.execute(
      { query: '天气' },
      createContext({
        embeddingService: {
          isConfigured: true,
          embedQuery: vi
            .fn()
            .mockRejectedValue(new Error('Sorry, your account balance is insufficient')),
          embedText: vi.fn()
        },
        vectorStore: { searchSimilar: vi.fn(), deleteBySource: vi.fn() }
      })
    )
    expect(result).toContain('Sorry, your account balance is insufficient')
    expect(result).not.toContain('嵌入模型未配置')
  })

  it('passes time filter and oversampled candidateK to FTS in hybrid mode', async () => {
    const searchSimilar = vi.fn().mockResolvedValue([])
    const searchFts = vi.fn().mockResolvedValue([])

    await tool.execute(
      { query: '旅行', start_date: '2024-01-01', mode: 'hybrid' },
      createContext({
        embeddingService: {
          isConfigured: true,
          embedQuery: vi.fn().mockResolvedValue([0.5, 0.5]),
          embedText: vi.fn()
        },
        vectorStore: { searchSimilar, searchFts, deleteBySource: vi.fn() }
      })
    )

    const expectedFilter = {
      startMs: new Date(2024, 0, 1).getTime(),
      endMs: undefined,
      vaultId: deriveLegacyVaultId('Personal')
    }
    expect(searchSimilar).toHaveBeenCalledWith([0.5, 0.5], 30, expectedFilter)
    expect(searchFts).toHaveBeenCalledWith('旅行', 30, expectedFilter)
  })

  it('should use rag_top_k from userConfig and clamp above 200', async () => {
    const searchSimilar = vi.fn().mockResolvedValue([])

    await tool.execute(
      { query: '主题', mode: 'vector' },
      createContext({
        userConfig: { rag_top_k: 200 },
        embeddingService: {
          isConfigured: true,
          embedQuery: vi.fn().mockResolvedValue([0.1]),
          embedText: vi.fn()
        },
        vectorStore: { searchSimilar, deleteBySource: vi.fn() }
      })
    )
    expect(searchSimilar).toHaveBeenCalledWith([0.1], 200, expect.any(Object))

    searchSimilar.mockClear()
    await tool.execute(
      { query: '主题', mode: 'vector' },
      createContext({
        userConfig: { rag_top_k: 500 },
        embeddingService: {
          isConfigured: true,
          embedQuery: vi.fn().mockResolvedValue([0.1]),
          embedText: vi.fn()
        },
        vectorStore: { searchSimilar, deleteBySource: vi.fn() }
      })
    )
    expect(searchSimilar).toHaveBeenCalledWith([0.1], 200, expect.any(Object))
  })

  it('prints memory_id in hybrid mode and strips chunk suffix', async () => {
    const result = await tool.execute(
      { query: '香菜', mode: 'hybrid' },
      createContext({
        embeddingService: {
          isConfigured: true,
          embedQuery: vi.fn().mockResolvedValue([0.1]),
          embedText: vi.fn()
        },
        vectorStore: {
          searchSimilar: vi.fn().mockResolvedValue([
            {
              sourceType: 'memory',
              sourceId: 'mem_coriander_123',
              groupId: 'memory',
              chunkText: '不喜欢吃香菜',
              distance: 0.1,
              createdAt: Date.parse('2026-08-01T12:00:00Z')
            }
          ]),
          searchFts: vi.fn().mockResolvedValue([
            {
              messageId: 'mem_coriander_123_chunk_0',
              sourceId: 'mem_coriander_123',
              sessionId: 'memory',
              snippet: '不喜欢吃香菜',
              createdAt: Date.parse('2026-08-01T12:00:00Z'),
              sourceType: 'memory'
            }
          ]),
          deleteBySource: vi.fn()
        }
      })
    )

    expect(result).toContain('类型: memory')
    expect(result).toContain('memory_id: mem_coriander_123')
    expect(result).not.toContain('memory_id: mem_coriander_123_chunk_0')
    expect(result).toContain('不喜欢吃香菜')
  })

  it('formats memory_id for manual source type', async () => {
    const result = await tool.execute(
      { query: '咖啡', mode: 'vector' },
      createContext({
        embeddingService: {
          isConfigured: true,
          embedQuery: vi.fn().mockResolvedValue([0.1]),
          embedText: vi.fn()
        },
        vectorStore: {
          searchSimilar: vi.fn().mockResolvedValue([
            {
              sourceType: 'manual',
              sourceId: 'mem_manual_coffee',
              groupId: 'memory',
              chunkText: '每天喝一杯拿铁',
              distance: 0.1,
              createdAt: Date.parse('2026-08-01T12:00:00Z')
            }
          ]),
          deleteBySource: vi.fn()
        }
      })
    )

    expect(result).toContain('类型: manual')
    expect(result).toContain('memory_id: mem_manual_coffee')
    expect(result).toContain('每天喝一杯拿铁')
  })

  it('keeps keyword-only hits in hybrid mode even below the vector similarity threshold', async () => {
    const result = await tool.execute(
      { query: '工具测试 记忆 日记', mode: 'hybrid' },
      createContext({
        embeddingService: {
          isConfigured: true,
          embedQuery: vi.fn().mockResolvedValue([0.1]),
          embedText: vi.fn()
        },
        vectorStore: {
          searchSimilar: vi.fn().mockResolvedValue([]),
          searchFts: vi.fn().mockResolvedValue([
            {
              messageId: 'mem_tools_1',
              sourceId: 'mem_tools_1',
              sessionId: 'memory',
              snippet: '工具测试记忆：今天把所有工具过了一遍',
              createdAt: Date.parse('2026-10-18T22:13:00Z'),
              sourceType: 'memory'
            }
          ]),
          deleteBySource: vi.fn()
        }
      })
    )

    expect(result).toContain('工具测试记忆')
    expect(result).toContain('[FTS]')
    expect(result).toContain('匹配方式: 关键词')
    expect(result).toContain('memory_id: mem_tools_1')
  })

  it('still filters low-similarity vector hits before merging', async () => {
    const result = await tool.execute(
      { query: '不相关的内容', mode: 'hybrid' },
      createContext({
        embeddingService: {
          isConfigured: true,
          embedQuery: vi.fn().mockResolvedValue([0.1]),
          embedText: vi.fn()
        },
        vectorStore: {
          searchSimilar: vi.fn().mockResolvedValue([
            {
              sourceType: 'chat',
              sourceId: 'msg_low',
              groupId: 'sess-1',
              chunkText: '低相似度内容',
              distance: 0.7,
              createdAt: Date.parse('2026-10-18T22:11:00Z')
            }
          ]),
          searchFts: vi.fn().mockResolvedValue([]),
          deleteBySource: vi.fn()
        }
      })
    )

    expect(result).toContain('向量相似度过滤')
    expect(result).toContain('没有找到语义相关的历史消息')
    expect(result).not.toContain('低相似度内容')
  })

  it('falls back automatically to local FTS5 (vectorStore + diarySearcher) when embedding model is not configured (P2-2)', async () => {
    const searchFts = vi.fn().mockResolvedValue([
      {
        embeddingId: 'mem-fts-1',
        messageId: 'mem-fts-1',
        sourceId: 'mem-fts-1',
        sessionId: 'memory',
        snippet: 'Alice 喜欢危地马拉手冲咖啡',
        createdAt: Date.parse('2026-10-01T10:00:00Z'),
        sourceType: 'memory'
      }
    ])
    const diarySearchFts = vi.fn().mockResolvedValue([
      {
        date: '2026-10-02',
        contentSnippet: '下午去咖啡馆喝了危地马拉单品',
        tags: '咖啡',
        rankScore: -1.5
      }
    ])

    const result = await tool.execute(
      { query: '危地马拉咖啡', start_date: '2026-10-01', end_date: '2026-10-31' },
      createContext({
        embeddingService: { isConfigured: false, embedQuery: vi.fn(), embedText: vi.fn() },
        vectorStore: { searchSimilar: vi.fn(), searchFts, deleteBySource: vi.fn() },
        diarySearcher: { searchFTS: diarySearchFts }
      })
    )

    expect(result).toContain('未配置嵌入模型，已自动降级为本地 FTS5 全文检索')
    expect(result).toContain('Alice 喜欢危地马拉手冲咖啡')
    expect(result).toContain('下午去咖啡馆喝了危地马拉单品')
    expect(result).toContain('memory_id: mem-fts-1')
    expect(searchFts).toHaveBeenCalledTimes(1)
    expect(diarySearchFts).toHaveBeenCalledWith(
      '危地马拉咖啡',
      30,
      expect.objectContaining({ startDate: '2026-10-01', endDate: '2026-10-31' })
    )
  })
})
