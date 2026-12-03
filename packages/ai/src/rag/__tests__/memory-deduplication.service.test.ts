import { describe, expect, it, vi, beforeEach } from 'vitest'
import {
  hasTier1SemanticConflict,
  MemoryDeduplicationServiceImpl
} from '../memory-deduplication.service'
import type { IAIProvider } from '../../providers/provider.interface'
import type { ToolEmbeddingService, ToolVectorStore } from '../../tools/agent.tool'

const { mockGenerateText } = vi.hoisted(() => ({
  mockGenerateText: vi.fn()
}))

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>()
  return {
    ...actual,
    generateText: mockGenerateText
  }
})

const mockLanguageModel = {
  specificationVersion: 'v3',
  provider: 'openai',
  modelId: 'gpt-4o-mini',
  supportedUrls: {},
  doGenerate: vi.fn(),
  doStream: vi.fn()
}

describe('MemoryDeduplicationServiceImpl', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('detects numeric and polarity conflicts in Tier 1 guard', () => {
    expect(hasTier1SemanticConflict('喜欢吃甜食', '戒糖生酮，不再吃甜食')).toBe(true)
    expect(hasTier1SemanticConflict('计划去海边旅行', '已取消去海边旅行')).toBe(true)
    expect(hasTier1SemanticConflict('体重 94kg', '体重 75kg')).toBe(true)
    expect(hasTier1SemanticConflict('不喜欢吃香菜', '不喜欢吃香菜')).toBe(false)
    expect(hasTier1SemanticConflict('每天喝 2 杯拿铁', '每天固定喝 2 杯拿铁')).toBe(false)
  })

  it('restricts similarity search to memory/manual sources and ignores diary/chat rows', async () => {
    const searchSimilar = vi.fn().mockResolvedValue([
      {
        embeddingId: 'emb-diary-1',
        sourceType: 'diary',
        sourceId: 'v1#12',
        groupId: 'diary',
        chunkText: '今天决定开始跑步',
        distance: 0.01
      }
    ])
    const deleteBySource = vi.fn()
    const svc = new MemoryDeduplicationServiceImpl(
      {
        isConfigured: true,
        embedQuery: vi.fn().mockResolvedValue([1, 0, 0]),
        embedText: vi.fn()
      } as ToolEmbeddingService,
      { searchSimilar, deleteBySource } as ToolVectorStore,
      {
        config: { id: 'p1', type: 'openai' },
        getLanguageModel: vi.fn().mockReturnValue(mockLanguageModel)
      } as unknown as IAIProvider,
      'gpt-4o-mini'
    )

    const result = await svc.checkAndMerge({
      newMemoryContent: '今天决定开始跑步',
      sessionId: 'sess-1',
      vaultId: 'vlt_1'
    })

    expect(searchSimilar).toHaveBeenCalledWith([1, 0, 0], 5, {
      vaultId: 'vlt_1',
      sourceTypes: ['memory', 'manual']
    })
    expect(result.action).toBe('stored')
    expect(deleteBySource).not.toHaveBeenCalled()
  })

  it('falls through to Tier 2 LLM instead of Tier 1 skip on polarity reversal, and never deletes old vectors prematurely', async () => {
    mockGenerateText.mockResolvedValue({
      text: JSON.stringify({
        action: 'merge',
        merge_target_ids: ['mem-old-1'],
        merged_content: '用户过去喜欢吃甜食，现在改为戒糖生酮'
      })
    })
    const deleteBySource = vi.fn()
    const svc = new MemoryDeduplicationServiceImpl(
      {
        isConfigured: true,
        embedQuery: vi.fn().mockResolvedValue([1, 0, 0]),
        embedText: vi.fn()
      } as ToolEmbeddingService,
      {
        searchSimilar: vi.fn().mockResolvedValue([
          {
            embeddingId: 'mem-old-1_chunk_0',
            sourceType: 'memory',
            sourceId: 'mem-old-1',
            groupId: 'memory',
            chunkText: '用户喜欢吃甜食',
            distance: 0.03
          }
        ]),
        deleteBySource
      } as ToolVectorStore,
      {
        config: { id: 'p1', type: 'openai' },
        getLanguageModel: vi.fn().mockReturnValue(mockLanguageModel)
      } as unknown as IAIProvider,
      'gpt-4o-mini'
    )

    const result = await svc.checkAndMerge({
      newMemoryContent: '用户现在戒糖生酮，不再吃甜食',
      sessionId: 'sess-1',
      vaultId: 'vlt_1'
    })

    expect(mockGenerateText).toHaveBeenCalledTimes(1)
    expect(result.action).toBe('merged')
    expect(result.removedIds).toEqual(['mem-old-1'])
    expect(deleteBySource).not.toHaveBeenCalled()
  })
})
