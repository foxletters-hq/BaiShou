import { describe, expect, it, vi } from 'vitest'
import { buildDiaryEmbeddingSourceId, filterUnindexedDiaries } from '@baishou/shared'
import { loadEmbeddedDiaryIndex } from '../mobile-rag-core.helpers'

describe('loadEmbeddedDiaryIndex zero-chunk empty diary settlement', () => {
  it('treats empty diaries recorded as embedded with chunk_count=0 in embed_ledger as indexed until content hash changes', async () => {
    const vaultId = 'vlt_demo_001'
    const emptyHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    const execute = vi.fn(async (query: { sql: string }) => {
      if (query.sql.includes('FROM embed_ledger')) {
        return {
          rows: [
            {
              sourceId: `${vaultId}#1002`,
              contentHash: emptyHash,
              updatedAt: 1700000000000
            }
          ]
        }
      }
      return {
        rows: [
          {
            sourceId: `${vaultId}#1001`,
            maxUpdatedAt: 1700000000000,
            contentHash: 'hash_normal_1001',
            diaryDate: '2026-10-29'
          }
        ]
      }
    })

    const deps = {
      hsRepo: {},
      rawSqlClient: { execute }
    } as never

    const index = await loadEmbeddedDiaryIndex(deps, vaultId, { skipReconcile: true })
    const diaries = [
      { id: 1001, date: new Date('2026-10-29'), contentHash: 'hash_normal_1001' },
      { id: 1002, date: new Date('2026-10-30'), contentHash: emptyHash }
    ]

    const pendingWhenEmpty = filterUnindexedDiaries(
      diaries,
      index.embeddedIds,
      index.embeddedUpdatedAtMap,
      {
        resolveSourceId: (meta) => buildDiaryEmbeddingSourceId(vaultId, meta.id),
        embeddedContentHashMap: index.embeddedContentHashMap,
        embeddedDateMap: index.embeddedDateMap
      }
    )
    expect(pendingWhenEmpty).toHaveLength(0)

    // 一旦用户给原本空白的日记补写了新正文，哈希变化后必须重新被识别为待嵌入
    const editedSha256 = 'a'.repeat(64)
    const pendingAfterEdited = filterUnindexedDiaries(
      [
        { id: 1001, date: new Date('2026-10-29'), contentHash: 'hash_normal_1001' },
        { id: 1002, date: new Date('2026-10-30'), contentHash: editedSha256 }
      ],
      index.embeddedIds,
      index.embeddedUpdatedAtMap,
      {
        resolveSourceId: (meta) => buildDiaryEmbeddingSourceId(vaultId, meta.id),
        embeddedContentHashMap: index.embeddedContentHashMap,
        embeddedDateMap: index.embeddedDateMap
      }
    )
    expect(pendingAfterEdited).toHaveLength(1)
    expect(pendingAfterEdited[0]?.id).toBe(1002)
  })
})
