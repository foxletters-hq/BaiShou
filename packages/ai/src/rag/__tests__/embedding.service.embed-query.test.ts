import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EmbeddingService } from '../embedding.service'
import { IEmbeddingStorage, IEmbeddingConfig } from '../embedding.types'

const { mockEmbed, mockEmbedMany } = vi.hoisted(() => ({
  mockEmbed: vi.fn(),
  mockEmbedMany: vi.fn()
}))

vi.mock('ai', () => ({
  embed: mockEmbed,
  embedMany: mockEmbedMany
}))

const mockConfig: IEmbeddingConfig = {
  getGlobalEmbeddingModelId: vi.fn().mockReturnValue('Qwen/Qwen3-Embedding-4B'),
  getGlobalEmbeddingProviderId: vi.fn().mockReturnValue('siliconflow'),
  getGlobalEmbeddingDimension: vi.fn().mockReturnValue(2560),
  setGlobalEmbeddingDimension: vi.fn(),
  getProviderInstance: vi.fn().mockResolvedValue({
    getEmbeddingModel: vi.fn().mockReturnValue('mock-embedding-model')
  })
}

const mockStorage: IEmbeddingStorage = {
  initVectorIndex: vi.fn(),
  insertEmbedding: vi.fn(),
  deleteEmbeddingsBySource: vi.fn(),
  recordEmbedded: vi.fn(),
  recordEmbedFailure: vi.fn(),
  clearEmbeddings: vi.fn(),
  hasPendingMigration: vi.fn(),
  hasMigrationBackupTable: vi.fn().mockResolvedValue(true),
  hasMigrationRollbackTable: vi.fn().mockResolvedValue(false),
  countHeterogeneousEmbeddings: vi.fn(),
  createMigrationBackup: vi.fn(),
  dropMigrationBackup: vi.fn(),
  clearAndReinitEmbeddings: vi.fn(),
  getUnmigratedCount: vi.fn(),
  getUnmigratedBackupChunks: vi.fn(),
  markBackupChunkMigrated: vi.fn(),
  verifyMigrationComplete: vi.fn(),
  createRollbackSnapshot: vi.fn(),
  restoreRollbackSnapshot: vi.fn(),
  dropRollbackSnapshot: vi.fn(),
  hasRollbackSnapshot: vi.fn().mockResolvedValue(false),
  getCurrentEmbeddingMeta: vi.fn()
}

describe('EmbeddingService.embedQuery & Google/Vertex taskType (P2-3)', () => {
  let service: EmbeddingService

  beforeEach(() => {
    service = new EmbeddingService(mockConfig, mockStorage)
    vi.clearAllMocks()
    vi.mocked(mockConfig.getGlobalEmbeddingModelId).mockReturnValue('Qwen/Qwen3-Embedding-4B')
    vi.mocked(mockConfig.getGlobalEmbeddingProviderId).mockReturnValue('siliconflow')
    vi.mocked(mockConfig.getProviderInstance).mockResolvedValue({
      getEmbeddingModel: vi.fn().mockReturnValue('mock-embedding-model')
    })
  })

  it('should throw the provider balance message instead of returning null', async () => {
    mockEmbed.mockRejectedValue({
      message: 'Payment Required',
      statusCode: 402,
      responseBody:
        '{"code":30001,"message":"Sorry, your account balance is insufficient","data":null}'
    })

    await expect(service.embedQuery('天气')).rejects.toThrow(
      'Sorry, your account balance is insufficient'
    )
  })

  it('should return null when embedding is not configured', async () => {
    vi.mocked(mockConfig.getGlobalEmbeddingModelId).mockReturnValue('')
    await expect(service.embedQuery('天气')).resolves.toBeNull()
    expect(mockEmbed).not.toHaveBeenCalled()
  })

  it('passes RETRIEVAL_QUERY / RETRIEVAL_DOCUMENT providerOptions for Gemini/Vertex and omits for non-Google providers', async () => {
    mockEmbed.mockResolvedValue({ embedding: [3, 4] })
    mockEmbedMany.mockResolvedValue({
      embeddings: [
        [1, 0],
        [0, 1]
      ]
    })

    // 非 Google/Vertex 供应商不传 providerOptions
    await service.embedQuery('普通查询')
    expect(mockEmbed).toHaveBeenLastCalledWith({
      model: 'mock-embedding-model',
      value: '普通查询'
    })

    // Gemini / Vertex 供应商透传 taskType
    vi.mocked(mockConfig.getGlobalEmbeddingProviderId).mockReturnValue('gemini')
    vi.mocked(mockConfig.getGlobalEmbeddingModelId).mockReturnValue('gemini-embedding-001')

    await service.embedQuery('语义检索词')
    expect(mockEmbed).toHaveBeenLastCalledWith({
      model: 'mock-embedding-model',
      value: '语义检索词',
      providerOptions: {
        google: { taskType: 'RETRIEVAL_QUERY' },
        vertex: { taskType: 'RETRIEVAL_QUERY' }
      }
    })

    await service.embedTextsBatch([
      {
        text: '第一篇日记正文',
        sourceType: 'diary',
        sourceId: 'v1#1',
        groupId: 'diary',
        vaultId: 'v1',
        skipIndexPrep: true
      },
      {
        text: '第二篇日记正文',
        sourceType: 'diary',
        sourceId: 'v1#2',
        groupId: 'diary',
        vaultId: 'v1',
        skipIndexPrep: true
      }
    ])
    expect(mockEmbedMany).toHaveBeenCalledWith({
      model: 'mock-embedding-model',
      values: ['第一篇日记正文', '第二篇日记正文'],
      providerOptions: {
        google: { taskType: 'RETRIEVAL_DOCUMENT' },
        vertex: { taskType: 'RETRIEVAL_DOCUMENT' }
      }
    })
  })

  it('strips providerOptions and retries automatically when a compatible gateway rejects taskType', async () => {
    vi.mocked(mockConfig.getGlobalEmbeddingProviderId).mockReturnValue('gemini')
    vi.mocked(mockConfig.getGlobalEmbeddingModelId).mockReturnValue('text-embedding-004')

    mockEmbed
      .mockRejectedValueOnce({ statusCode: 400, message: 'Unknown field: taskType' })
      .mockResolvedValueOnce({ embedding: [0, 1] })

    const vec = await service.embedQuery('网关兼容回退测试')
    expect(vec).toEqual([0, 1])
    expect(mockEmbed).toHaveBeenCalledTimes(2)
    expect(mockEmbed).toHaveBeenNthCalledWith(1, {
      model: 'mock-embedding-model',
      value: '网关兼容回退测试',
      providerOptions: {
        google: { taskType: 'RETRIEVAL_QUERY' },
        vertex: { taskType: 'RETRIEVAL_QUERY' }
      }
    })
    expect(mockEmbed).toHaveBeenNthCalledWith(2, {
      model: 'mock-embedding-model',
      value: '网关兼容回退测试'
    })

    // 后续同模型调用直接跳过已标记不支持的 providerOptions
    mockEmbed.mockResolvedValueOnce({ embedding: [1, 0] })
    await service.embedQuery('第二次查询')
    expect(mockEmbed).toHaveBeenLastCalledWith({
      model: 'mock-embedding-model',
      value: '第二次查询'
    })
  })
})
