import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  buildCloudHeadVersionId,
  computeDiaryMarkdownHashVariants,
  DiaryHistoryLatestProtectedError,
  isDiaryHistoryVersionDeletable,
  isDiaryHistoryVersionProtected,
  md5HexCrossPlatform,
  mergeDiaryHistoryVersions
} from '../../index'

describe('diary-history-merge.util', () => {
  it('computes RFC 1321 MD5 identically to node:crypto across empty, ASCII, and multi-block UTF-8 Chinese markdown', () => {
    const samples = [
      '',
      'abc',
      '---\ndate: 2026-11-15\nweather: sunny\n---\n\n今天下午整理了书架并备份了本地笔记，效率很高。\n'.repeat(
        6
      )
    ]
    for (const s of samples) {
      const expected = createHash('md5').update(s, 'utf8').digest('hex')
      expect(md5HexCrossPlatform(s)).toBe(expected)
    }
  })

  it('computes cross-platform CRLF/LF/trailing-newline MD5 + SHA-256 variants deterministically', () => {
    const lfDoc = '---\ndate: 2026-11-15\n---\n\n今天去散步了。\n'
    const crlfDoc = '---\r\ndate: 2026-11-15\r\n---\r\n\r\n今天去散步了。'
    const lfVariants = computeDiaryMarkdownHashVariants(lfDoc)
    const crlfVariants = computeDiaryMarkdownHashVariants(crlfDoc)

    expect(lfVariants).toContain(createHash('md5').update(lfDoc, 'utf8').digest('hex'))
    expect(lfVariants).toContain(createHash('sha256').update(lfDoc, 'utf8').digest('hex'))
    expect(lfVariants).toEqual(expect.arrayContaining(crlfVariants))
  })

  it('merges identical local + cloud versions by exact plainHash into dual-source items and keeps localVersionId as primary id', () => {
    const mdVariants = computeDiaryMarkdownHashVariants('# 2026-11-15\n\n第一版正文\n')
    const headVerId = buildCloudHeadVersionId('默认小窝/Journals/2026/11/2026-11-15.md', 4)
    const headCompositeId = `cloud:${encodeURIComponent('默认小窝/Journals/2026/11/2026-11-15.md')}::${headVerId}`

    const merged = mergeDiaryHistoryVersions(
      [
        {
          id: 'local:1731636000000-aaaa1111',
          createdAt: '2026-11-15T02:00:00.000Z',
          sizeBytes: 320,
          charCount: 120,
          summaryLabel: '保存前快照',
          reason: 'save',
          plainHashes: mdVariants
        },
        {
          id: 'local:1731632400000-bbbb2222',
          createdAt: '2026-11-15T01:00:00.000Z',
          sizeBytes: 180,
          charCount: 68,
          summaryLabel: '打开编辑前快照',
          reason: 'before-edit'
        }
      ],
      [
        {
          id: headCompositeId,
          createdAt: '2026-11-15T02:05:00.000Z',
          sizeBytes: 368,
          summaryLabel: 'r4 · Windows Desktop',
          plainHash: mdVariants[0],
          clientMtimeMs: Date.parse('2026-11-15T02:00:00.000Z'),
          isCloudHead: true
        },
        {
          id: 'cloud:Personal%2FJournals%2F2026-11-15.md::ver_old_cloud_only',
          createdAt: '2026-11-15T00:10:00.000Z',
          sizeBytes: 150,
          summaryLabel: 'r1 · Android Phone',
          plainHash: 'deadbeef00000000000000000000000000000000000000000000000000000001',
          clientMtimeMs: Date.parse('2026-11-15T00:10:00.000Z')
        }
      ]
    )

    expect(merged).toHaveLength(3)

    // Index 0: merged dual-source item (local + cloud head)
    expect(merged[0]).toMatchObject({
      id: 'local:1731636000000-aaaa1111',
      source: 'local',
      sources: ['local', 'cloud'],
      localVersionId: 'local:1731636000000-aaaa1111',
      cloudVersionId: headCompositeId,
      sizeBytes: 320,
      charCount: 120,
      summaryLabel: '保存前快照 · r4 · Windows Desktop',
      isLatest: true,
      isCloudHead: true
    })

    // Index 1: pure local item
    expect(merged[1]).toMatchObject({
      id: 'local:1731632400000-bbbb2222',
      source: 'local',
      sources: ['local'],
      localVersionId: 'local:1731632400000-bbbb2222',
      isLatest: false
    })
    expect(merged[1]?.cloudVersionId).toBeUndefined()

    // Index 2: pure cloud item
    expect(merged[2]).toMatchObject({
      id: 'cloud:Personal%2FJournals%2F2026-11-15.md::ver_old_cloud_only',
      source: 'cloud',
      sources: ['cloud'],
      cloudVersionId: 'cloud:Personal%2FJournals%2F2026-11-15.md::ver_old_cloud_only',
      isLatest: false
    })
    expect(merged[2]?.localVersionId).toBeUndefined()
  })

  it('pairs historical local save snapshots via tight clientMtimeMs proximity while refusing authoritative diskHash conflicts', () => {
    const tSave1 = Date.parse('2026-11-15T01:30:00.000Z')
    const tOfflineSave2 = Date.parse('2026-11-15T01:30:02.000Z')

    const merged = mergeDiaryHistoryVersions(
      [
        {
          // Newest offline save has known 32-char MD5 diskPlainHash that differs from cloud r2 MD5
          id: 'local:offline-latest',
          createdAt: new Date(tOfflineSave2).toISOString(),
          sizeBytes: 500,
          charCount: 220,
          reason: 'save',
          diskPlainHash: '11111111111111111111111111111111'
        },
        {
          // Historical local snapshot without diskPlainHash, saved 120ms after file mtime
          id: 'local:hist-save-1',
          createdAt: new Date(tSave1 + 120).toISOString(),
          sizeBytes: 300,
          charCount: 110,
          reason: 'save'
        }
      ],
      [
        {
          id: 'cloud:doc::ver_r2',
          createdAt: '2026-11-15T01:31:00.000Z',
          sizeBytes: 340,
          plainHash: '22222222222222222222222222222222',
          clientMtimeMs: tSave1
        }
      ]
    )

    expect(merged).toHaveLength(2)
    expect(merged[0]).toMatchObject({
      id: 'local:offline-latest',
      sources: ['local'],
      isLatest: true
    })
    expect(merged[1]).toMatchObject({
      id: 'local:hist-save-1',
      sources: ['local', 'cloud'],
      localVersionId: 'local:hist-save-1',
      cloudVersionId: 'cloud:doc::ver_r2',
      isLatest: false
    })
  })

  it('enforces latest-version and cloud-head deletion protection rules consistently', () => {
    const headVerId = buildCloudHeadVersionId('默认小窝/Journals/2026/11/2026-11-15.md', 2)
    const items = mergeDiaryHistoryVersions(
      [
        {
          id: 'local:newest',
          createdAt: '2026-11-15T03:00:00.000Z',
          sizeBytes: 400
        },
        {
          id: 'local:older',
          createdAt: '2026-11-15T01:00:00.000Z',
          sizeBytes: 200
        }
      ],
      [
        {
          id: `cloud:doc::${headVerId}`,
          createdAt: '2026-11-15T02:00:00.000Z',
          sizeBytes: 350,
          isCloudHead: true
        }
      ]
    )

    // items[0] is local:newest (isLatest: true) -> protected!
    expect(items[0]?.isLatest).toBe(true)
    expect(isDiaryHistoryVersionProtected(items[0])).toBe(true)
    expect(isDiaryHistoryVersionDeletable(items[0])).toBe(false)

    // items[1] is cloud head (isLatest: false, isCloudHead: true) -> protected!
    expect(items[1]?.isLatest).toBe(false)
    expect(items[1]?.isCloudHead).toBe(true)
    expect(isDiaryHistoryVersionProtected(items[1])).toBe(true)
    expect(isDiaryHistoryVersionDeletable(items[1])).toBe(false)

    // items[2] is older local snapshot -> deletable!
    expect(items[2]?.isLatest).toBe(false)
    expect(isDiaryHistoryVersionProtected(items[2])).toBe(false)
    expect(isDiaryHistoryVersionDeletable(items[2])).toBe(true)

    const err = new DiaryHistoryLatestProtectedError()
    expect(err.code).toBe('DIARY_HISTORY_LATEST_PROTECTED')
  })

  it('degrades merged items cleanly to pure cloud items after clearing local snapshots', () => {
    const afterClear = mergeDiaryHistoryVersions(
      [],
      [
        {
          id: 'cloud:doc::ver_2',
          createdAt: '2026-11-15T02:00:00.000Z',
          sizeBytes: 310
        },
        {
          id: 'cloud:doc::ver_1',
          createdAt: '2026-11-15T01:00:00.000Z',
          sizeBytes: 200
        }
      ]
    )

    expect(afterClear).toHaveLength(2)
    expect(afterClear[0]).toMatchObject({
      id: 'cloud:doc::ver_2',
      sources: ['cloud'],
      isLatest: true
    })
    expect(afterClear[1]).toMatchObject({
      id: 'cloud:doc::ver_1',
      sources: ['cloud'],
      isLatest: false
    })
  })

  it('keeps local:current + cloudHead r4 single at index 0 above same-second before-edit + r3 (564B vs 661B)', () => {
    const r3Raw =
      '---\ndate: 2026-11-16\nupdated_at: 2026-11-14T05:15:00.000Z\n---\n\n正文243字内容'
    const r4Raw =
      '---\ndate: 2026-11-16\nupdated_at: 2026-11-16T01:26:47.000Z\n---\n\n正文243字内容'
    const r3Hash = md5HexCrossPlatform(new TextEncoder().encode(r3Raw))
    const r4Hash = md5HexCrossPlatform(new TextEncoder().encode(r4Raw))

    const items = mergeDiaryHistoryVersions(
      [
        {
          id: 'local:current',
          createdAt: '2026-11-16T01:26:47.200Z',
          sizeBytes: 661,
          charCount: 243,
          summaryLabel: '当前已保存状态',
          reason: 'save',
          plainHashes: computeDiaryMarkdownHashVariants(r4Raw),
          diskPlainHash: r4Hash,
          timestampMs: Date.parse('2026-11-16T01:26:47.200Z'),
          isCurrentDisk: true
        },
        {
          id: 'local:before-edit-r3',
          createdAt: '2026-11-16T01:26:47.500Z',
          sizeBytes: 564,
          charCount: 243,
          summaryLabel: '打开编辑前快照',
          reason: 'before-edit',
          plainHashes: computeDiaryMarkdownHashVariants('正文243字内容'),
          timestampMs: Date.parse('2026-11-16T01:26:47.500Z')
        }
      ],
      [
        {
          id: 'cloud:doc::head~r4',
          createdAt: '2026-11-16T01:26:47.200Z',
          sizeBytes: 661,
          summaryLabel: 'r4',
          plainHash: r4Hash,
          clientMtimeMs: Date.parse('2026-11-16T01:26:47.200Z'),
          isCloudHead: true,
          revision: 4
        },
        {
          id: 'cloud:doc::ver-r3',
          createdAt: '2026-11-16T01:26:47.500Z',
          sizeBytes: 661,
          summaryLabel: 'r3 · desktop-54b448c6',
          plainHash: r3Hash,
          clientMtimeMs: Date.parse('2026-11-16T01:26:47.500Z'),
          revision: 3
        }
      ]
    )

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      id: 'local:current',
      localVersionId: 'local:current',
      cloudVersionId: 'cloud:doc::head~r4',
      sources: ['local', 'cloud'],
      sizeBytes: 661,
      isLatest: true,
      isCloudHead: true
    })
    expect(items[1]).toMatchObject({
      id: 'local:before-edit-r3',
      cloudVersionId: 'cloud:doc::ver-r3',
      sources: ['local', 'cloud'],
      isLatest: false
    })
    expect(items[1]?.isCloudHead).toBeUndefined()
  })

  it('orders cloudHead r4 strictly ahead of before-edit + r3 within the same second even without isCurrentDisk', () => {
    const items = mergeDiaryHistoryVersions(
      [
        {
          id: 'local:before-edit-r3',
          createdAt: '2026-11-16T01:26:47.900Z',
          sizeBytes: 564,
          summaryLabel: '打开编辑前快照',
          reason: 'before-edit',
          timestampMs: Date.parse('2026-11-16T01:26:47.900Z')
        }
      ],
      [
        {
          id: 'cloud:doc::head~r4',
          createdAt: '2026-11-16T01:26:47.100Z',
          sizeBytes: 661,
          summaryLabel: 'r4',
          plainHash: 'a'.repeat(32),
          clientMtimeMs: Date.parse('2026-11-16T01:26:47.100Z'),
          isCloudHead: true,
          revision: 4
        },
        {
          id: 'cloud:doc::ver-r3',
          createdAt: '2026-11-16T01:26:47.850Z',
          sizeBytes: 661,
          summaryLabel: 'r3 · desktop-54b448c6',
          plainHash: 'b'.repeat(32),
          clientMtimeMs: Date.parse('2026-11-16T01:26:47.850Z'),
          revision: 3
        }
      ]
    )

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      id: 'cloud:doc::head~r4',
      isLatest: true,
      isCloudHead: true
    })
    expect(items[1]).toMatchObject({
      id: 'local:before-edit-r3',
      cloudVersionId: 'cloud:doc::ver-r3',
      isLatest: false
    })
    expect(items[1]?.isCloudHead).toBeUndefined()
  })
})
