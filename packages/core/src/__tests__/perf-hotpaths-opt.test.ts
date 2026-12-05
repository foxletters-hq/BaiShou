import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import { md5Hex } from '../fs/md5'
import { parseJournalMarkdown, splitJournalFrontmatter } from '../diary/journal-markdown.parser'
import { GraphRagService } from '../graph/graph-rag.service'
import { SessionSyncService } from '../session/session-sync.service'
import { buildSharedContextText, computeSharedMemoryCopyPreview } from '../summary/summary-context'

/** 原版逐块切片 MD5 参考实现，用于验证零切片优化版 100% 逐位等价 */
function referenceMd5Hex(content: string): string {
  const add32 = (a: number, b: number) => (a + b) & 0xffffffff
  const cmn = (q: number, a: number, b: number, x: number, s: number, t: number) => {
    a = add32(add32(a, q), add32(x, t))
    return add32((a << s) | (a >>> (32 - s)), b)
  }
  const ff = (a: number, b: number, c: number, d: number, x: number, s: number, t: number) =>
    cmn((b & c) | (~b & d), a, b, x, s, t)
  const gg = (a: number, b: number, c: number, d: number, x: number, s: number, t: number) =>
    cmn((b & d) | (c & ~d), a, b, x, s, t)
  const hh = (a: number, b: number, c: number, d: number, x: number, s: number, t: number) =>
    cmn(b ^ c ^ d, a, b, x, s, t)
  const ii = (a: number, b: number, c: number, d: number, x: number, s: number, t: number) =>
    cmn(c ^ (b | ~d), a, b, x, s, t)
  const cycle = (x: number[], k: number[]) => {
    let [a, b, c, d] = x as [number, number, number, number]
    a = ff(a, b, c, d, k[0]!, 7, -680876936)
    d = ff(d, a, b, c, k[1]!, 12, -389564586)
    c = ff(c, d, a, b, k[2]!, 17, 606105819)
    b = ff(b, c, d, a, k[3]!, 22, -1044525330)
    a = ff(a, b, c, d, k[4]!, 7, -176418897)
    d = ff(d, a, b, c, k[5]!, 12, 1200080426)
    c = ff(c, d, a, b, k[6]!, 17, -1473231341)
    b = ff(b, c, d, a, k[7]!, 22, -45705983)
    a = ff(a, b, c, d, k[8]!, 7, 1770035416)
    d = ff(d, a, b, c, k[9]!, 12, -1958414417)
    c = ff(c, d, a, b, k[10]!, 17, -42063)
    b = ff(b, c, d, a, k[11]!, 22, -1990404162)
    a = ff(a, b, c, d, k[12]!, 7, 1804603682)
    d = ff(d, a, b, c, k[13]!, 12, -40341101)
    c = ff(c, d, a, b, k[14]!, 17, -1502002290)
    b = ff(b, c, d, a, k[15]!, 22, 1236535329)
    a = gg(a, b, c, d, k[1]!, 5, -165796510)
    d = gg(d, a, b, c, k[6]!, 9, -1069501632)
    c = gg(c, d, a, b, k[11]!, 14, 643717713)
    b = gg(b, c, d, a, k[0]!, 20, -373897302)
    a = gg(a, b, c, d, k[5]!, 5, -701558691)
    d = gg(d, a, b, c, k[10]!, 9, 38016083)
    c = gg(c, d, a, b, k[15]!, 14, -660478335)
    b = gg(b, c, d, a, k[4]!, 20, -405537848)
    a = gg(a, b, c, d, k[9]!, 5, 568446438)
    d = gg(d, a, b, c, k[14]!, 9, -1019803690)
    c = gg(c, d, a, b, k[3]!, 14, -187363961)
    b = gg(b, c, d, a, k[8]!, 20, 1163531501)
    a = gg(a, b, c, d, k[13]!, 5, -1444681467)
    d = gg(d, a, b, c, k[2]!, 9, -51403784)
    c = gg(c, d, a, b, k[7]!, 14, 1735328473)
    b = gg(b, c, d, a, k[12]!, 20, -1926607734)
    a = hh(a, b, c, d, k[5]!, 4, -378558)
    d = hh(d, a, b, c, k[8]!, 11, -2022574463)
    c = hh(c, d, a, b, k[11]!, 16, 1839030562)
    b = hh(b, c, d, a, k[14]!, 23, -35309556)
    a = hh(a, b, c, d, k[1]!, 4, -1530992060)
    d = hh(d, a, b, c, k[4]!, 11, 1272893353)
    c = hh(c, d, a, b, k[7]!, 16, -155497632)
    b = hh(b, c, d, a, k[10]!, 23, -1094730640)
    a = hh(a, b, c, d, k[13]!, 4, 681279174)
    d = hh(d, a, b, c, k[0]!, 11, -358537222)
    c = hh(c, d, a, b, k[3]!, 16, -722521979)
    b = hh(b, c, d, a, k[6]!, 23, 76029189)
    a = hh(a, b, c, d, k[9]!, 4, -640364487)
    d = hh(d, a, b, c, k[12]!, 11, -421815835)
    c = hh(c, d, a, b, k[15]!, 16, 530742520)
    b = hh(b, c, d, a, k[2]!, 23, -995338651)
    a = ii(a, b, c, d, k[0]!, 6, -198630844)
    d = ii(d, a, b, c, k[7]!, 10, 1126891415)
    c = ii(c, d, a, b, k[14]!, 15, -1416354905)
    b = ii(b, c, d, a, k[5]!, 21, -57434055)
    a = ii(a, b, c, d, k[12]!, 6, 1700485571)
    d = ii(d, a, b, c, k[3]!, 10, -1894986606)
    c = ii(c, d, a, b, k[10]!, 15, -1051523)
    b = ii(b, c, d, a, k[1]!, 21, -2054922799)
    a = ii(a, b, c, d, k[8]!, 6, 1873313359)
    d = ii(d, a, b, c, k[15]!, 10, -30611744)
    c = ii(c, d, a, b, k[6]!, 15, -1560198380)
    b = ii(b, c, d, a, k[13]!, 21, 1309151649)
    a = ii(a, b, c, d, k[4]!, 6, -145523070)
    d = ii(d, a, b, c, k[11]!, 10, -1120210379)
    c = ii(c, d, a, b, k[2]!, 15, 718787259)
    b = ii(b, c, d, a, k[9]!, 21, -343485551)
    x[0] = add32(a, x[0]!)
    x[1] = add32(b, x[1]!)
    x[2] = add32(c, x[2]!)
    x[3] = add32(d, x[3]!)
  }
  const n = content.length
  const state = [1732584193, -271733879, -1732584194, 271733878]
  let i: number
  for (i = 64; i <= n; i += 64) {
    const sub = content.substring(i - 64, i)
    const blks: number[] = []
    for (let j = 0; j < 64; j += 4) {
      blks[j >> 2] =
        sub.charCodeAt(j) +
        (sub.charCodeAt(j + 1) << 8) +
        (sub.charCodeAt(j + 2) << 16) +
        (sub.charCodeAt(j + 3) << 24)
    }
    cycle(state, blks)
  }
  const rem = content.substring(i - 64)
  const tail = new Array<number>(16).fill(0)
  for (i = 0; i < rem.length; i += 1) {
    tail[i >> 2] = tail[i >> 2]! | (rem.charCodeAt(i) << ((i % 4) << 3))
  }
  tail[i >> 2] = tail[i >> 2]! | (0x80 << ((i % 4) << 3))
  if (i > 55) {
    cycle(state, tail)
    tail.fill(0)
  }
  tail[14] = n * 8
  cycle(state, tail)
  const hex = '0123456789abcdef'
  return state
    .map((v) => {
      let out = ''
      for (let j = 0; j < 4; j += 1) {
        out += hex.charAt((v >> (j * 8 + 4)) & 0x0f) + hex.charAt((v >> (j * 8)) & 0x0f)
      }
      return out
    })
    .join('')
}

describe('Core performance optimizations correctness & property invariants', () => {
  it('md5Hex matches reference implementation bit-for-bit across arbitrary strings and block boundaries', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 300 }), (input) => {
        expect(md5Hex(input)).toBe(referenceMd5Hex(input))
      }),
      { numRuns: 150 }
    )
    for (const boundaryLen of [0, 55, 56, 63, 64, 65, 119, 120, 128]) {
      const sample = 'x'.repeat(boundaryLen)
      expect(md5Hex(sample)).toBe(referenceMd5Hex(sample))
    }
  })

  it('computeSharedMemoryCopyPreview estimatedChars equals built text length for arbitrary summaries & diaries', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            dayOffset: fc.integer({ min: 0, max: 90 }),
            rawContent: fc.string({ minLength: 0, maxLength: 80 })
          }),
          { minLength: 0, maxLength: 20 }
        ),
        fc.option(fc.string({ minLength: 0, maxLength: 30 }), { nil: undefined }),
        fc.constantFrom('zh', 'en', 'ja', 'zh-TW'),
        async (diaryInputs, userCopyPrefix, locale) => {
          const refDate = new Date('2026-06-25T00:00:00.000Z')
          const summaries = [
            {
              type: 'monthly',
              startDate: '2026-04-01',
              endDate: '2026-04-30',
              content: 'April summary recap.'
            },
            {
              type: 'weekly',
              startDate: '2026-06-01',
              endDate: '2026-06-07',
              content: 'Early June weekly recap.'
            }
          ]
          const diaries = diaryInputs.map((d) => {
            const dt = new Date(Date.UTC(2026, 3, 1 + d.dayOffset))
            return { date: dt.toISOString().slice(0, 10), rawContent: d.rawContent }
          })
          const preview = computeSharedMemoryCopyPreview(summaries, diaries, 6, {
            referenceDate: refDate,
            locale,
            userCopyPrefix
          })
          const text = await buildSharedContextText(summaries, 6, locale, {
            diaries,
            referenceDate: refDate,
            userCopyPrefix
          })
          expect(preview.estimatedChars).toBe(text.length)
        }
      ),
      { numRuns: 50 }
    )
  })

  it('GraphRagService reuses prefetched space-separated pair hits and batch-hydrates paths in one DB call', async () => {
    const searchNodesByName = vi.fn(async (_v: string, query: string) => {
      if (query === 'Alice')
        return [
          {
            id: 'n-alice',
            name: 'Alice',
            nodeType: 'person',
            reviewStatus: 'approved',
            summary: ''
          }
        ]
      if (query === 'Bob')
        return [
          { id: 'n-bob', name: 'Bob', nodeType: 'person', reviewStatus: 'approved', summary: '' }
        ]
      return []
    })
    const findShortestPath = vi.fn(async () => ({
      nodeIds: ['n-alice', 'n-carol', 'n-dave', 'n-bob'],
      edges: [
        { id: 'e1', fromId: 'n-alice', toId: 'n-carol', edgeType: 'knows', isCurrent: true },
        { id: 'e2', fromId: 'n-carol', toId: 'n-dave', edgeType: 'knows', isCurrent: true },
        { id: 'e3', fromId: 'n-dave', toId: 'n-bob', edgeType: 'knows', isCurrent: true }
      ]
    }))
    const getNodesByIds = vi.fn(async (_v: string, ids: string[]) =>
      ids.map((id) => ({
        id,
        name: id === 'n-carol' ? 'Carol' : 'Dave',
        nodeType: 'person',
        reviewStatus: 'approved',
        summary: ''
      }))
    )

    const rag = new GraphRagService({
      searchNodesByName,
      findShortestPath,
      getNodesByIds
    } as never)

    const result = await rag.recallRelations({
      vaultId: 'v1',
      entity: 'Alice Bob',
      mode: 'network',
      depth: 3
    })

    // 双实体空格查询仅各查 1 次（不再重复查 4 次）
    expect(searchNodesByName).toHaveBeenCalledTimes(2)
    expect(getNodesByIds).toHaveBeenCalledTimes(1)
    expect(result.paths?.[0]?.nodeNames).toEqual(['Alice', 'Carol', 'Dave', 'Bob'])
  })

  it('SessionSyncService prefers lightweight listSessionSyncMetadata over full findAllSessionsAcrossVaults', async () => {
    const listSessionSyncMetadata = vi
      .fn()
      .mockResolvedValue([
        { id: 's1', vaultId: 'vlt_demo', updatedAt: new Date('2026-06-01T10:00:00.000Z') }
      ])
    const findAllSessionsAcrossVaults = vi.fn()
    const repo = {
      listSessionSyncMetadata,
      findAllSessionsAcrossVaults,
      upsertAggregate: vi.fn(),
      deleteSessions: vi.fn()
    } as never
    const fileService = {
      listSessionsAcrossVaults: vi
        .fn()
        .mockResolvedValue([
          { id: 's1', fullPath: '/Personal/Sessions/s1.json', vaultName: 'Personal' }
        ]),
      getSessionFileStat: vi
        .fn()
        .mockResolvedValue({ mtimeMs: Date.parse('2026-06-01T10:00:00.000Z'), size: 128 }),
      readSession: vi.fn()
    } as never

    const service = new SessionSyncService(repo, fileService)
    await service.reconcileFromDisks({ activeVaultName: 'Personal', diskVaultNames: ['Personal'] })

    expect(listSessionSyncMetadata).toHaveBeenCalledTimes(1)
    expect(findAllSessionsAcrossVaults).not.toHaveBeenCalled()
    expect((fileService as any).readSession).not.toHaveBeenCalled()
  })

  it('splitJournalFrontmatter linear scanner handles CRLF, inline close, empty body, and body horizontal rules', () => {
    const crlf =
      '---\r\ndate: 2026-06-01\r\ntags:\r\n  - "a"\r\n---\r\nBody line\r\n---\r\nAfter rule'
    const parsedCrlf = parseJournalMarkdown(crlf, '2026-01-01')
    expect(parsedCrlf?.date).toBe('2026-06-01')
    expect(parsedCrlf?.tags).toEqual(['a'])
    expect(parsedCrlf?.content).toBe('Body line\r\n---\r\nAfter rule')

    const inlineClose = '---\ndate: 2026-06-02\n---Direct inline body'
    expect(splitJournalFrontmatter(inlineClose)).toEqual({
      metaBlock: 'date: 2026-06-02',
      body: 'Direct inline body'
    })

    const emptyBody = '---\ndate: 2026-06-03\n---   '
    expect(splitJournalFrontmatter(emptyBody)).toEqual({
      metaBlock: 'date: 2026-06-03',
      body: ''
    })
  })
})
