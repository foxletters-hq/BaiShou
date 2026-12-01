import { describe, expect, it } from 'vitest'
import { deriveRagEntryPreviewMeta, parseGraphPreviewAliases } from '../rag-entry-preview.util'

describe('deriveRagEntryPreviewMeta', () => {
  it('extracts diary date, modelId, charCount, and tags for diary entries', () => {
    const meta = deriveRagEntryPreviewMeta({
      embeddingId: 'vault-1:2026-06-15',
      sourceId: 'vault-1:2026-06-15',
      text: '[2026-06-15日记:]\n今天天气很好，散步了很久。',
      modelId: 'Qwen/Qwen3-Embedding-8B',
      createdAt: Date.parse('2026-06-15T20:15:00'),
      sourceType: 'diary',
      tags: ['散步', '日常']
    })

    expect(meta.kind).toBe('diary')
    expect(meta.diaryDate).toBe('2026-06-15')
    expect(meta.headline).toBe('2026-06-15')
    expect(meta.recordedAtText).toBeNull()
    expect(meta.modelId).toBe('Qwen/Qwen3-Embedding-8B')
    expect(meta.charCount).toBeGreaterThan(15)
    expect(meta.tags).toEqual(['散步', '日常'])
    expect(meta.sourceRefText).toBeNull()
  })

  it('extracts node card name & summary, recorded time, similarity, and compact ref for graph_node', () => {
    const meta = deriveRagEntryPreviewMeta({
      embeddingId: 'graph-node:12345678-aaaa-bbbb-cccc-9876543210ab',
      sourceId: '12345678-aaaa-bbbb-cccc-9876543210ab',
      text: '线上公开课\n关于长上下文与长期记忆的分享。',
      modelId: 'Qwen/Qwen3-Embedding-8B',
      createdAt: Date.parse('2026-04-12T06:51:00'),
      sourceType: 'graph_node',
      similarity: 0.876
    })

    expect(meta.kind).toBe('graph_node')
    expect(meta.isGraphNode).toBe(true)
    expect(meta.headline).toBe('线上公开课')
    expect(meta.nodeCard).toEqual({
      name: '线上公开课',
      summary: '关于长上下文与长期记忆的分享。'
    })
    expect(meta.recordedAtText).toMatch(/^2026-04-12 /)
    expect(meta.similarityPct).toBe(88)
    expect(meta.sourceRefText).toBe('12345678…10ab')
  })

  it('parses graph node aliases from arrays, JSON strings, or comma-separated text', () => {
    expect(parseGraphPreviewAliases(['甲', ' 乙 '])).toEqual(['甲', '乙'])
    expect(parseGraphPreviewAliases('["A", "B"]')).toEqual(['A', 'B'])
    expect(parseGraphPreviewAliases('别名一，别名二')).toEqual(['别名一', '别名二'])
  })
})
