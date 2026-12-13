/**
 * MemoryStoreTool — 存储重要信息为长期记忆
 *
 * - 已配置嵌入模型：去重判定（严格隔离 memory/manual）→ Memory JSONL 落盘 → 向量嵌入 → 成功后清理被合并旧项
 * - 未配置嵌入模型（P2-2 离线降级）：Memory JSONL 落盘 → 写入本地 memories_fts 全文索引
 */

import { z } from 'zod'
import {
  MEMORY_EMBED_GROUP_ID,
  MEMORY_SOURCE_TYPE,
  buildMemoryMetadataJson,
  hashEmbedSourceContent,
  truncateTextSafe,
  type MemoryRawRecord,
  type ToolRawDataSourceManager
} from '@baishou/shared'
import { AgentTool } from './agent.tool'
import type { ToolContext, ToolConfigParam, VectorSearchTimeFilter } from './agent.tool'

const MEMORY_DEDUP_SOURCE_TYPES: string[] = [MEMORY_SOURCE_TYPE, 'manual']

type MemoryDedupSearchFilter = VectorSearchTimeFilter & { sourceTypes?: string[] }
type FtsCapableVectorStore = NonNullable<ToolContext['vectorStore']> & {
  upsertMemoryFts?: (params: {
    id: string
    vaultId: string
    sourceType?: string
    text: string
    createdAt?: number
  }) => Promise<void>
}

const memoryStoreParams = z.object({
  content: z.string().describe('Self-contained text content to store as a long-term memory.'),
  tags: z.string().optional().describe('Optional comma-separated category tags.')
})

function newMemoryId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `mem_${Date.now()}_${Math.random().toString(16).slice(2)}`
}

export class MemoryStoreTool extends AgentTool<typeof memoryStoreParams> {
  readonly name = 'memory_store'

  readonly description =
    'Store important information as long-term memory for later semantic search retrieval. ' +
    'Use this tool when the user expresses preferences, makes decisions, ' +
    'or when you encounter information worth remembering. ' +
    'Stored memories are vectorized and can be retrieved via the vector_search tool. ' +
    'The returned id is the unique key required by memory_delete.'

  readonly parameters = memoryStoreParams

  get category(): string {
    return 'memory'
  }
  get icon(): string {
    return 'save'
  }

  get configurableParams(): ToolConfigParam[] {
    return [
      {
        key: 'memory_dedup_threshold',
        label: 'Deduplication Strictness (0-1.0)',
        type: 'number',
        defaultValue: 0.9
      }
    ]
  }

  async execute(args: z.infer<typeof memoryStoreParams>, context: ToolContext): Promise<string> {
    if (args.content.trim().length === 0) {
      return '请提供要存储的记忆内容。'
    }

    const rawManager = context.rawDataSourceManager as ToolRawDataSourceManager | undefined
    if (!rawManager) {
      return '原始数据源管理器未就绪，无法落盘记忆。请重启应用或检查 Vault。'
    }

    const embeddingService = context.embeddingService
    const hasEmbedding = Boolean(embeddingService && embeddingService.isConfigured)

    const fullContent = args.tags ? `${args.content}\n[标签: ${args.tags}]` : args.content
    const tags = args.tags
      ? args.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      : []

    try {
      const vaultId = context.vaultId
      let contentToStore = fullContent
      let mergedRemovedIds: string[] = []

      if (hasEmbedding && embeddingService) {
        if (context.deduplicationService) {
          const dedupResult = await context.deduplicationService.checkAndMerge({
            newMemoryContent: fullContent,
            sessionId: context.sessionId,
            vaultId,
            vaultName: context.vaultName
          })

          switch (dedupResult.action) {
            case 'skipped':
              return `[MemoryDeduplication Intercept]: Content is too similar to an existing memory (similarity=${dedupResult.highestSimilarity?.toFixed(3) ?? 'N/A'}). Operation cancelled to prevent duplication!`
            case 'merged':
              contentToStore = dedupResult.mergedContent ?? fullContent
              mergedRemovedIds = [...new Set(dedupResult.removedIds)]
              break
            case 'stored':
            default:
              break
          }
        } else if (context.vectorStore) {
          const embArray = await embeddingService.embedQuery(fullContent)
          if (embArray) {
            const searchFilter: MemoryDedupSearchFilter = {
              vaultId,
              sourceTypes: [...MEMORY_DEDUP_SOURCE_TYPES]
            }
            const similarRows = await context.vectorStore.searchSimilar(embArray, 1, searchFilter)
            const threshold =
              (context.userConfig?.['memory_dedup_threshold'] as number | undefined) ?? 0.9
            const firstSimilar = similarRows.find(
              (r) => !r.sourceType || MEMORY_DEDUP_SOURCE_TYPES.includes(r.sourceType)
            )
            if (firstSimilar) {
              const theDiffDistance = firstSimilar.distance ?? 0
              const isDupe = 1 - theDiffDistance >= threshold
              if (isDupe) {
                return `[MemoryDeduplication Intercept]: Content is too similar to an existing memory (diff=${theDiffDistance.toFixed(3)}). Operation cancelled to prevent duplication!`
              }
            }
          }
        }
      }

      const now = Date.now()
      const id = newMemoryId()
      const record: MemoryRawRecord = {
        id,
        schemaVersion: 1,
        vaultId,
        vaultName: context.vaultName,
        content: contentToStore,
        tags,
        sourceSessionId: context.sessionId,
        createdAt: now,
        updatedAt: now,
        deletedAt: null
      }

      const written = await rawManager.writeRecord('memory', record)

      if (hasEmbedding && embeddingService) {
        await embeddingService.embedText({
          text: contentToStore,
          sourceType: MEMORY_SOURCE_TYPE,
          sourceId: id,
          groupId: MEMORY_EMBED_GROUP_ID,
          vaultId,
          metadataJson: buildMemoryMetadataJson(record),
          sourceCreatedAt: now,
          contentHash: hashEmbedSourceContent(contentToStore)
        })

        const memoryMgr = rawManager.getMemoryManager?.()
        if (memoryMgr) {
          await memoryMgr.commitIndexed(written.relativePath, written.contentHash)
        }

        // 新记录落盘与向量入库全部成功后，再清理被合并旧项（绝不误删 chat 向量）
        for (const removedId of mergedRemovedIds) {
          try {
            await rawManager.tombstone('memory', removedId, {})
          } catch {
            // legacy ids may not exist in JSONL yet
          }
          await context.vectorStore?.deleteBySource(MEMORY_SOURCE_TYPE, removedId)
          await context.vectorStore?.deleteBySource('manual', removedId)
        }

        const preview =
          args.content.length > 100 ? truncateTextSafe(args.content, 100, '...') : args.content
        return (
          `记忆已成功存储并建立向量索引。\n内容: ${preview}` +
          (args.tags ? `\n标签: ${args.tags}` : '') +
          `\nid: ${id}`
        )
      }

      // P2-2 无 Embedding 离线模式：正常落盘 JSONL 并建立本地 FTS5 全文索引
      const ftsStore = context.vectorStore as FtsCapableVectorStore | undefined
      await ftsStore?.upsertMemoryFts?.({
        id,
        vaultId,
        sourceType: MEMORY_SOURCE_TYPE,
        text: contentToStore,
        createdAt: now
      })

      const preview =
        args.content.length > 100 ? truncateTextSafe(args.content, 100, '...') : args.content
      return (
        `记忆已成功存储并建立本地全文索引（当前未配置嵌入模型，后续配置后可自动补齐向量）。\n内容: ${preview}` +
        (args.tags ? `\n标签: ${args.tags}` : '') +
        `\nid: ${id}`
      )
    } catch (e) {
      return `存储记忆失败: ${e instanceof Error ? e.message : String(e)}`
    }
  }
}
