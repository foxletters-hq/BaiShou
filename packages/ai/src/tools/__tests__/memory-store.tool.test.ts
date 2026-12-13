import { describe, it, expect, vi } from 'vitest'
import { deriveLegacyVaultId, MEMORY_SOURCE_TYPE } from '@baishou/shared'
import { MemoryStoreTool } from '../memory-store.tool'
import type { ToolContext } from '../agent.tool'

function mockRawManager() {
  return {
    writeRecord: vi.fn().mockResolvedValue({
      shardPath: '/tmp/Memory/2026-07.jsonl',
      relativePath: '2026-07.jsonl',
      contentHash: 'abc'
    }),
    tombstone: vi.fn().mockResolvedValue(undefined),
    getMemoryManager: () => ({
      commitIndexed: vi.fn().mockResolvedValue(undefined)
    })
  }
}

describe('MemoryStoreTool', () => {
  it('should intercept and return skipped message if deduplicationService returns "skipped"', async () => {
    const tool = new MemoryStoreTool()
    const mockDedup = {
      checkAndMerge: vi.fn().mockResolvedValue({
        action: 'skipped',
        highestSimilarity: 0.95,
        removedIds: []
      })
    }

    const context: ToolContext = {
      sessionId: 'sess-1',
      vaultId: deriveLegacyVaultId('default'),
      vaultName: 'default',
      embeddingService: { isConfigured: true } as ToolContext['embeddingService'],
      deduplicationService: mockDedup,
      rawDataSourceManager: mockRawManager()
    }

    const result = await tool.execute({ content: 'Test deduplication' }, context)

    expect(mockDedup.checkAndMerge).toHaveBeenCalledWith({
      newMemoryContent: 'Test deduplication',
      sessionId: 'sess-1',
      vaultId: deriveLegacyVaultId('default'),
      vaultName: 'default'
    })
    expect(result).toContain('[MemoryDeduplication Intercept]')
    expect(result).toContain('0.950')
  })

  it('should write JSONL and embed BEFORE deleting old merged memories, and never delete chat vectors', async () => {
    const tool = new MemoryStoreTool()
    const callOrder: string[] = []
    const raw = mockRawManager()
    raw.writeRecord.mockImplementation(async () => {
      callOrder.push('writeRecord')
      return {
        shardPath: '/tmp/Memory/2026-07.jsonl',
        relativePath: '2026-07.jsonl',
        contentHash: 'abc'
      }
    })
    raw.tombstone.mockImplementation(async () => {
      callOrder.push('tombstone')
    })
    const mockDedup = {
      checkAndMerge: vi.fn().mockResolvedValue({
        action: 'merged',
        mergedContent: 'Merged content!',
        removedIds: ['old-id'],
        highestSimilarity: 0.85
      })
    }
    const mockEmbedService = {
      isConfigured: true,
      embedQuery: vi.fn(),
      embedText: vi.fn().mockImplementation(async () => {
        callOrder.push('embedText')
      })
    }
    const deleteBySource = vi.fn().mockImplementation(async (sourceType: string) => {
      callOrder.push(`delete:${sourceType}`)
    })

    const context: ToolContext = {
      sessionId: 'sess-1',
      vaultId: deriveLegacyVaultId('default'),
      vaultName: 'default',
      embeddingService: mockEmbedService,
      deduplicationService: mockDedup,
      rawDataSourceManager: raw,
      vectorStore: { searchSimilar: vi.fn(), deleteBySource }
    }

    const result = await tool.execute({ content: 'Test merge' }, context)

    expect(callOrder).toEqual([
      'writeRecord',
      'embedText',
      'tombstone',
      'delete:memory',
      'delete:manual'
    ])
    expect(deleteBySource).not.toHaveBeenCalledWith('chat', expect.anything())
    expect(result).toContain('记忆已成功存储并建立向量索引')
  })

  it('should fix fallback cosine distance sign (P0-10) and isolate sourceTypes to memory/manual (P0-9)', async () => {
    const tool = new MemoryStoreTool()
    const raw = mockRawManager()
    const searchSimilar = vi.fn().mockResolvedValue([
      {
        embeddingId: 'emb-unrelated',
        sourceType: 'memory',
        sourceId: 'mem-other',
        groupId: 'memory',
        chunkText: '完全无关的旧记忆',
        distance: 0.95 // similarity = 0.05 << threshold 0.90 -> NOT duplicate!
      }
    ])
    const embedText = vi.fn().mockResolvedValue(undefined)

    const context: ToolContext = {
      sessionId: 'sess-1',
      vaultId: deriveLegacyVaultId('default'),
      vaultName: 'default',
      embeddingService: {
        isConfigured: true,
        embedQuery: vi.fn().mockResolvedValue([1, 0, 0]),
        embedText
      },
      vectorStore: { searchSimilar, deleteBySource: vi.fn() },
      rawDataSourceManager: raw
    }

    const result = await tool.execute({ content: 'Alice 喜欢早起散步' }, context)
    expect(searchSimilar).toHaveBeenCalledWith([1, 0, 0], 1, {
      vaultId: deriveLegacyVaultId('default'),
      sourceTypes: ['memory', 'manual']
    })
    expect(result).toContain('记忆已成功存储并建立向量索引')
    expect(embedText).toHaveBeenCalledTimes(1)

    // 高相似度（distance = 0.05 -> sim = 0.95 >= 0.90）正确拦截
    searchSimilar.mockResolvedValueOnce([
      {
        embeddingId: 'emb-dup',
        sourceType: 'memory',
        sourceId: 'mem-dup',
        groupId: 'memory',
        chunkText: 'Alice 喜欢早起散步',
        distance: 0.05
      }
    ])
    const dupeResult = await tool.execute({ content: 'Alice 喜欢早起散步' }, context)
    expect(dupeResult).toContain('[MemoryDeduplication Intercept]')
  })

  it('should store normally when deduplicationService returns "stored"', async () => {
    const tool = new MemoryStoreTool()
    const raw = mockRawManager()
    const mockDedup = {
      checkAndMerge: vi.fn().mockResolvedValue({
        action: 'stored',
        removedIds: [],
        highestSimilarity: 0.3
      })
    }
    const mockEmbedService = {
      isConfigured: true,
      embedQuery: vi.fn(),
      embedText: vi.fn().mockResolvedValue(undefined)
    }

    const context: ToolContext = {
      sessionId: 'sess-1',
      vaultId: deriveLegacyVaultId('default'),
      vaultName: 'default',
      embeddingService: mockEmbedService,
      deduplicationService: mockDedup,
      rawDataSourceManager: raw
    }

    const result = await tool.execute({ content: 'Brand new info' }, context)

    expect(mockDedup.checkAndMerge).toHaveBeenCalled()
    expect(raw.writeRecord).toHaveBeenCalledWith(
      'memory',
      expect.objectContaining({
        content: 'Brand new info',
        vaultName: 'default',
        schemaVersion: 1
      })
    )
    expect(mockEmbedService.embedText).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceType: MEMORY_SOURCE_TYPE,
        text: 'Brand new info',
        contentHash: expect.any(String)
      })
    )
    expect(result).toContain('记忆已成功存储并建立向量索引')
  })

  it('should persist to JSONL and call upsertMemoryFts when embedding service is not configured (P2-2)', async () => {
    const tool = new MemoryStoreTool()
    const raw = mockRawManager()
    const upsertMemoryFts = vi.fn().mockResolvedValue(undefined)

    const context: ToolContext = {
      sessionId: 'sess-1',
      vaultId: deriveLegacyVaultId('default'),
      vaultName: 'default',
      embeddingService: { isConfigured: false, embedQuery: vi.fn(), embedText: vi.fn() },
      vectorStore: { searchSimilar: vi.fn(), deleteBySource: vi.fn(), upsertMemoryFts },
      rawDataSourceManager: raw
    }

    const result = await tool.execute({ content: 'Alice 偏好低因拿铁', tags: '饮食' }, context)
    expect(raw.writeRecord).toHaveBeenCalledWith(
      'memory',
      expect.objectContaining({ content: 'Alice 偏好低因拿铁\n[标签: 饮食]' })
    )
    expect(upsertMemoryFts).toHaveBeenCalledWith(
      expect.objectContaining({
        vaultId: deriveLegacyVaultId('default'),
        sourceType: MEMORY_SOURCE_TYPE,
        text: 'Alice 偏好低因拿铁\n[标签: 饮食]'
      })
    )
    expect(result).toContain('本地全文索引')
  })

  it('should require rawDataSourceManager', async () => {
    const tool = new MemoryStoreTool()
    const mockEmbedService = {
      isConfigured: true,
      embedQuery: vi.fn(),
      embedText: vi.fn().mockResolvedValue(undefined)
    }

    const context: ToolContext = {
      sessionId: 'sess-1',
      vaultId: deriveLegacyVaultId('default'),
      vaultName: 'default',
      embeddingService: mockEmbedService
    }

    const result = await tool.execute({ content: 'Test fallback' }, context)
    expect(result).toContain('原始数据源管理器未就绪')
    expect(mockEmbedService.embedText).not.toHaveBeenCalled()
  })

  it('should reject empty content', async () => {
    const tool = new MemoryStoreTool()
    const context: ToolContext = {
      sessionId: 'sess-1',
      vaultId: deriveLegacyVaultId('default'),
      vaultName: 'default'
    }

    const result = await tool.execute({ content: '   ' }, context)
    expect(result).toContain('请提供要存储的记忆内容')
  })
})
