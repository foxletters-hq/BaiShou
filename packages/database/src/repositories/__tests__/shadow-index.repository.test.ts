import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { ShadowIndexConnectionManager } from '../../shadow-index.connection.manager'
import { ShadowIndexRepository, UpsertShadowIndexPayload } from '../shadow-index.repository'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as os from 'node:os'

const generateDummyPayload = (dateIso: string, text: string): UpsertShadowIndexPayload => ({
  date: dateIso,
  createdAt: dateIso,
  updatedAt: dateIso,
  contentHash: `hash-${dateIso}`,
  isFavorite: false,
  hasMedia: false,
  rawContent: text,
  tags: '',
  filePath: `journals/${dateIso.split('T')[0]}.md`
})

describe('ShadowIndexRepository', () => {
  let manager: ShadowIndexConnectionManager
  let repo: ShadowIndexRepository
  let tempDir: string
  const TEST_VAULT_NAME = 'test-vault'

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-shadowrepo-test-'))
    manager = new ShadowIndexConnectionManager()
    await manager.connect(tempDir)
    repo = new ShadowIndexRepository(manager.getDb(), TEST_VAULT_NAME)
  })

  afterEach(async () => {
    await manager.disconnect()
    try {
      await fs.rm(tempDir, { recursive: true, force: true })
    } catch (e) {
      // ignore
    }
  })

  describe('Diary Upsert & Retrieval', () => {
    it('upsert correctly inserts a new diary metadata and fulltext index', async () => {
      const dateIso = '2026-04-06T12:00:00.000Z'
      const dto = generateDummyPayload(
        dateIso,
        'Hello world! Today I am testing search capability.'
      )

      await repo.upsert(dto)

      const records = await repo.getAllRecords()
      expect(records).toHaveLength(1)
      expect(records[0]!.filePath).toBe(dto.filePath)
      expect(records[0]!.date).toBe(dateIso)
    })

    it('findByDate identifies standard daily note', async () => {
      const dateIso = '2026-04-07T12:00:00.000Z'
      await repo.upsert(generateDummyPayload(dateIso, 'content for April 7'))

      const found = await repo.findByDate(dateIso)
      expect(found).toBeDefined()
      expect(found!.date).toBe(dateIso)
    })

    it('upsert correctly overrides an existing diary block with the same id tracking', async () => {
      const dateIso = '2026-04-08T12:00:00.000Z'

      await repo.upsert(generateDummyPayload(dateIso, 'first text'))
      const initialId = (await repo.findByDate(dateIso))!.id

      await repo.upsert(generateDummyPayload(dateIso, 'second text'))

      const count = await repo.count()
      expect(count).toBe(1)

      const updated = await repo.findByDate(dateIso)
      expect(updated!.id).toBe(initialId)
    })

    it('batchUpsert avoids primary key collision when two files share the same frontmatter id', async () => {
      const sharedId = 1772890741147
      const first = {
        ...generateDummyPayload('2024-10-22T00:00:00.000Z', 'first diary'),
        id: sharedId,
        filePath: 'Journals/2024/10/2024-10-22.md'
      }
      const second = {
        ...generateDummyPayload('2024-10-23T00:00:00.000Z', 'second diary'),
        id: sharedId,
        filePath: 'Journals/2024/10/2024-10-23.md'
      }

      const rowIds = await repo.batchUpsert([first, second])

      expect(rowIds).toHaveLength(2)
      expect(rowIds[0]).toBe(sharedId)
      expect(rowIds[1]).not.toBe(sharedId)

      const records = await repo.getAllRecords()
      expect(records).toHaveLength(2)
      expect(records.map((r) => r.filePath).sort()).toEqual([
        'Journals/2024/10/2024-10-22.md',
        'Journals/2024/10/2024-10-23.md'
      ])
    })

    it('upsert updates by file_path when frontmatter id belongs to another row', async () => {
      const sharedId = 1779839668027
      await repo.upsert({
        ...generateDummyPayload('2024-01-01T00:00:00.000Z', 'other diary'),
        id: sharedId,
        filePath: 'Journals/2024/01/other.md'
      })

      const rowId = await repo.upsert({
        ...generateDummyPayload('2026-05-27T00:00:00.000Z', 'bbq diary'),
        id: sharedId,
        filePath: 'Journals/2026/05/2026-05-27.md'
      })

      expect(rowId).not.toBe(sharedId)
      expect(await repo.count()).toBe(2)

      const updated = await repo.findByDate('2026-05-27T00:00:00.000Z')
      expect(updated?.rawContent).toBe('bbq diary')
    })

    it('upsert updates existing row when file_path already indexed with a different id', async () => {
      const dateIso = '2026-05-27T00:00:00.000Z'
      const indexedId = await repo.upsert({
        ...generateDummyPayload(dateIso, 'original'),
        filePath: 'Journals/2026/05/2026-05-27.md'
      })

      const rowId = await repo.upsert({
        ...generateDummyPayload(dateIso, 'updated content'),
        id: 1779839668027,
        filePath: 'Journals/2026/05/2026-05-27.md'
      })

      expect(rowId).toBe(indexedId)
      expect(await repo.count()).toBe(1)
      expect((await repo.findByDate(dateIso))?.rawContent).toBe('updated content')
    })

    it('count excludes shadow rows under Archives summary directories', async () => {
      await repo.upsert({
        ...generateDummyPayload('2026-04-01T00:00:00.000Z', 'diary'),
        filePath: 'Journals/2026/04/2026-04-01.md'
      })
      await repo.upsert({
        ...generateDummyPayload('2026-04-01T00:00:00.000Z', 'weekly summary'),
        filePath: 'Journals/Archives/Weekly/2026/2026-04-01.md'
      })

      expect(await repo.count()).toBe(1)
    })

    it('getHashesByDates 返回 contentHash 与 mtime/size 指纹', async () => {
      const day = '2026-07-01'
      await repo.upsert({
        ...generateDummyPayload(day, 'fingerprint diary'),
        contentHash: 'abc123',
        fileMtimeMs: 1_700_000_000_000,
        fileSize: 42
      })

      const map = await repo.getHashesByDates([day])
      expect(map.get(day)).toEqual({
        filePath: 'journals/2026-07-01.md',
        contentHash: 'abc123',
        fileMtimeMs: 1_700_000_000_000,
        fileSize: 42
      })
    })

    it('updateFileStat 仅更新 mtime/size 而不改 contentHash', async () => {
      const day = '2026-07-02'
      await repo.upsert({
        ...generateDummyPayload(day, 'stat update'),
        contentHash: 'keep-hash',
        fileMtimeMs: 100,
        fileSize: 10
      })

      await repo.updateFileStat(day, 999, 20)

      const map = await repo.getHashesByDates([day])
      expect(map.get(day)).toEqual({
        filePath: 'journals/2026-07-02.md',
        contentHash: 'keep-hash',
        fileMtimeMs: 999,
        fileSize: 20
      })
    })

    it('updateFileStat 支持同步更新挂载迁移后的 filePath', async () => {
      const day = '2026-10-19'
      await repo.upsert({
        ...generateDummyPayload(day, 'external diary'),
        filePath: '2.日记/2026/10/2026-10-19.md',
        contentHash: 'same-hash',
        fileMtimeMs: 100,
        fileSize: 10
      })

      await repo.updateFileStat(day, 200, 10, 'Journals/2026/10/2026-10-19.md')

      const map = await repo.getHashesByDates([day])
      expect(map.get(day)).toEqual({
        filePath: 'Journals/2026/10/2026-10-19.md',
        contentHash: 'same-hash',
        fileMtimeMs: 200,
        fileSize: 10
      })
    })

    it('跨 Vault 相同 frontmatter id 不会互相覆盖或劫持', async () => {
      const conn = manager.getDb()
      const repoVaultB = new ShadowIndexRepository(conn, 'vault-b')

      const idA = await repo.upsert({
        ...generateDummyPayload('2026-10-01T00:00:00.000Z', 'vault A diary'),
        id: 1,
        filePath: 'Journals/2026/10/2026-10-01.md'
      })
      const idB = await repoVaultB.upsert({
        ...generateDummyPayload('2026-10-01T00:00:00.000Z', 'vault B diary'),
        id: 1,
        filePath: 'Journals/2026/10/2026-10-01.md'
      })

      expect(idA).toBe(1)
      expect(idB).not.toBe(1)
      expect(await repo.count()).toBe(1)
      expect(await repoVaultB.count()).toBe(1)
      expect((await repo.findById(idA))?.rawContent).toBe('vault A diary')
      expect((await repoVaultB.findById(idB))?.rawContent).toBe('vault B diary')
    })
  })

  describe('Full Text Search (FTS5)', () => {
    it('searchFTS handles basic token matching correctly', async () => {
      await repo.upsert(generateDummyPayload('2026-01-01T00:00:00.000Z', 'Alpha Beta Gamma'))
      await repo.upsert(generateDummyPayload('2026-01-02T00:00:00.000Z', 'Delta Epsilon Zeta'))

      const results = await repo.searchFTS('Beta')
      expect(results).toHaveLength(1)

      // FTS snippet 高亮标签会在 cleanSegmentedSnippet 中移除
      expect(results[0]!.contentSnippet).toContain('Beta')
    })

    it('searchFTS returns hits ordered by date descending', async () => {
      await repo.upsert(generateDummyPayload('2026-01-01T00:00:00.000Z', 'shared keyword older'))
      await repo.upsert(generateDummyPayload('2026-01-03T00:00:00.000Z', 'shared keyword newest'))
      await repo.upsert(generateDummyPayload('2026-01-02T00:00:00.000Z', 'shared keyword middle'))

      const results = await repo.searchFTS('keyword')
      expect(results.map((r) => r.indexRow?.date)).toEqual([
        '2026-01-03T00:00:00.000Z',
        '2026-01-02T00:00:00.000Z',
        '2026-01-01T00:00:00.000Z'
      ])
    })

    it('searchFTS gracefully returns empty arrays for garbage queries', async () => {
      await repo.upsert(generateDummyPayload('2026-01-03T00:00:00.000Z', 'something normal'))

      const res = await repo.searchFTS('?@!$&*()_++')
      expect(res).toBeInstanceOf(Array)
      expect(res).toHaveLength(0)
    })

    it('searchFTS matches alphanumeric prefixes correctly (e.g. searching 1 matches 10)', async () => {
      await repo.upsert(generateDummyPayload('2026-01-04T00:00:00.000Z', 'Time is 10:35:30.'))

      const res = await repo.searchFTS('1')
      expect(res).toHaveLength(1)
      expect(res[0]!.contentSnippet.replace(/<\/?b>/g, '')).toContain('10:35:30')
    })

    it('searchFTS handles Chinese token matching and snippet cleanup correctly', async () => {
      await repo.upsert(
        generateDummyPayload('2026-01-10T00:00:00.000Z', '今天的天气真好，我爱写日记。')
      )
      await repo.upsert(generateDummyPayload('2026-01-11T00:00:00.000Z', '明天要下雨。'))

      // 1. 测试搜索“的”字
      const resultsOf = await repo.searchFTS('的')
      expect(resultsOf).toHaveLength(1)
      expect(resultsOf[0]!.contentSnippet).toContain('今天')
      expect(resultsOf[0]!.contentSnippet).toContain('天气')

      // 2. 测试搜索中文词组“天气”
      const resultsWeather = await repo.searchFTS('天气')
      expect(resultsWeather).toHaveLength(1)
      expect(resultsWeather[0]!.contentSnippet).toContain('天气')

      // 3. 测试搜索中文词组“日记”
      const resultsDiary = await repo.searchFTS('日记')
      expect(resultsDiary).toHaveLength(1)
      expect(resultsDiary[0]!.contentSnippet).toContain('日记')

      // 4. 验证 listAllWithFTS 不会被分词的空格破坏
      const list = await repo.listAllWithFTS()
      const match = list.find((item) => item.date === '2026-01-10T00:00:00.000Z')
      expect(match).toBeDefined()
      expect(match!.rawContent).toBe('今天的天气真好，我爱写日记。') // 无多余空格
    })

    it('searchFTS handles multi-word AND search and LIKE substring fallback correctly', async () => {
      await repo.upsert(
        generateDummyPayload('2026-02-01T00:00:00.000Z', '今天天气晴朗，Marcus 决定去打篮球。')
      )
      await repo.upsert(
        generateDummyPayload('2026-02-02T00:00:00.000Z', '明天可能要下雨，我们在家写代码。')
      )

      // 1. 多词非连续 AND 搜索："天气 篮球"
      const res1 = await repo.searchFTS('天气 篮球')
      expect(res1).toHaveLength(1)
      expect(res1[0]!.contentSnippet).toContain('天气')
      expect(res1[0]!.contentSnippet).toContain('篮球')

      // 2. 混合子串 LIKE 兜底匹配："rcu" (匹配 "Marcus" 子串，FTS 通常不支持纯子串，需要 LIKE 兜底)
      const res2 = await repo.searchFTS('rcu')
      expect(res2).toHaveLength(1)
      expect(res2[0]!.contentSnippet).toContain('Ma<b>rcu</b>s')

      // 3. 多词混合："代码 下雨"
      const res3 = await repo.searchFTS('代码 下雨')
      expect(res3).toHaveLength(1)
      expect(res3[0]!.contentSnippet).toContain('下雨')
      expect(res3[0]!.contentSnippet).toContain('代码')
    })

    it('searchFTS matches numeric substrings, dates, versions, reserved words, tags, and pushed-down filters', async () => {
      await repo.upsert({
        ...generateDummyPayload(
          '2026-03-01T00:00:00.000Z',
          'Recording time 00.05.49 today. Release v2.0.0 on 2026-11-28, TODO OR DONE, NOT OK.'
        ),
        tags: '学习 笔记,工作',
        isFavorite: true
      })
      await repo.upsert({
        ...generateDummyPayload('2026-04-10T00:00:00.000Z', '日本語テスト 한국어日记 foo_bar'),
        tags: '日常',
        isFavorite: false
      })

      const byZero = await repo.searchFTS('0')
      expect(byZero.length).toBeGreaterThan(0)
      expect(byZero[0]!.contentSnippet).toContain('00.05.49')

      const byPartial = await repo.searchFTS('00.05')
      expect(byPartial).toHaveLength(1)

      // Date / version / identifier / FTS5 reserved keywords must not crash or return 0 hits
      expect(await repo.searchFTS('2026-11-28')).toHaveLength(1)
      expect(await repo.searchFTS('v2.0.0')).toHaveLength(1)
      expect(await repo.searchFTS('TODO OR DONE')).toHaveLength(1)
      expect(await repo.searchFTS('NOT OK')).toHaveLength(1)
      expect(await repo.searchFTS('foo_bar')).toHaveLength(1)
      expect(await repo.searchFTS('日本語')).toHaveLength(1)
      expect(await repo.searchFTS('한국어')).toHaveLength(1)

      // Original tags must NOT be corrupted by cleanSegmentedSnippet
      const tagRes = await repo.searchFTS('Release')
      expect(tagRes[0]!.tags).toBe('学习 笔记,工作')

      // SQL pushdown filters (startDate/endDate/favorite/operator/sortBy)
      const orRange = await repo.searchFTS('Release foo_bar', 10, 0, {
        operator: 'OR',
        sortBy: 'relevance',
        startDate: '2026-03-01',
        endDate: '2026-03-31',
        favorite: true
      })
      expect(orRange).toHaveLength(1)
      expect(orRange[0]!.indexRow?.date).toContain('2026-03-01')
    })
  })

  describe('Deletion', () => {
    it('deleteById correctly cascades removal of main record and fts row', async () => {
      const dateIso = '2026-01-04T00:00:00.000Z'
      await repo.upsert(generateDummyPayload(dateIso, 'delete me now'))

      const record = await repo.findByDate(dateIso)
      expect(record).toBeDefined()

      await repo.deleteById(record!.id)

      const afterDel = await repo.findByDate(dateIso)
      expect(afterDel).toBeNull()

      const ftsRes = await repo.searchFTS('delete')
      expect(ftsRes).toHaveLength(0)
    })

    it('deleteById ignores rows from other vaults', async () => {
      const otherRepo = new ShadowIndexRepository(manager.getDb(), 'other-vault')
      const dateIso = '2026-01-05T00:00:00.000Z'
      await otherRepo.upsert(generateDummyPayload(dateIso, 'other vault diary'))

      const record = await otherRepo.findByDate(dateIso)
      expect(record).toBeDefined()

      await repo.deleteById(record!.id)

      expect(await otherRepo.findByDate(dateIso)).not.toBeNull()
    })

    it('deleteAllForVault removes only the current vault data', async () => {
      const otherRepo = new ShadowIndexRepository(manager.getDb(), 'other-vault')
      await repo.upsert(generateDummyPayload('2026-01-06T00:00:00.000Z', 'vault a'))
      await otherRepo.upsert(generateDummyPayload('2026-01-07T00:00:00.000Z', 'vault b'))

      expect(await repo.count()).toBe(1)
      expect(await otherRepo.count()).toBe(1)

      await repo.deleteAllForVault()

      expect(await repo.count()).toBe(0)
      expect(await otherRepo.count()).toBe(1)
    })

    it('listFiltered matches mood by canonical id and legacy label', async () => {
      await repo.upsert({
        ...generateDummyPayload('2026-06-09T15:12:00.000Z', 'happy diary'),
        mood: 'Happy',
        filePath: 'Journals/2026/06/2026-06-09.md'
      })
      await repo.upsert({
        ...generateDummyPayload('2026-06-10T10:00:00.000Z', 'legacy mood diary'),
        mood: '开心',
        filePath: 'Journals/2026/06/2026-06-10.md'
      })
      await repo.upsert({
        ...generateDummyPayload('2026-06-11T10:00:00.000Z', 'no mood diary'),
        filePath: 'Journals/2026/06/2026-06-11.md'
      })

      const happyRows = await repo.listFiltered({ moods: ['Happy'], year: 2026, month: 6 })
      expect(happyRows).toHaveLength(2)

      const peacefulRows = await repo.listFiltered({ moods: ['Peaceful'], year: 2026, month: 6 })
      expect(peacefulRows).toHaveLength(0)

      const count = await repo.countFiltered({ moods: ['Happy'], year: 2026, month: 6 })
      expect(count).toBe(2)
    })

    it('listFiltered and searchFTS preserve full rawContent > 2000 words without 1200-char truncation', async () => {
      const longBody = [
        '###### 00:53 - 凌晨架构复盘与多端字数验证',
        '#黄仁勋 #爸爸',
        '',
        ...Array.from(
          { length: 50 },
          (_, i) =>
            `第 ${i + 1} 段：验证 Swarm 协作编排、v2.0.0 版本门禁、16KB 对齐及 \`Stripe\` 支付回调幂等性，确保长文索引零截断。`
        ),
        '',
        '###### 23:15',
        '尾部段落：超过一千二百字符边界后的收尾正文与内嵌图片 ![尾部图](Attachments/tail.webp)'
      ].join('\n')
      expect(longBody.length).toBeGreaterThan(1500)

      await repo.upsert({
        ...generateDummyPayload('2026-12-01T00:00:00.000Z', longBody),
        hasMedia: true,
        tags: '黄仁勋,爸爸',
        filePath: 'Journals/2026/12/2026-12-01.md'
      })

      const listRows = await repo.listFiltered({ year: 2026, month: 12, limit: 20, offset: 0 })
      expect(listRows).toHaveLength(1)
      expect(listRows[0]!.rawContent).toBe(longBody)
      expect(listRows[0]!.rawContent!.length).toBe(longBody.length)
      expect(listRows[0]!.rawContent).toContain('![尾部图](Attachments/tail.webp)')

      const ftsHits = await repo.searchFTS('Swarm', 20, 0)
      expect(ftsHits).toHaveLength(1)
      expect(ftsHits[0]!.indexRow?.rawContent).toBe(longBody)
    })

    it('strips embedded Base64 data URI from FTS index, caps oversized rawContent in listFiltered, and matches legacy ISO dates in getHashesByDates', async () => {
      const hugeBase64 = 'Q'.repeat(300_000)
      const oversizedBody = `今日回忆关键字星河漫步\n![photo](data:image/png;base64,${hugeBase64})\n尾部文字`
      await repo.upsert({
        ...generateDummyPayload('2026-11-28T00:00:00.000Z', oversizedBody),
        filePath: 'external-workspace/diary/2026-11-28.md'
      })

      // 1. 普通正文仍能被 FTS 精准召回
      const ftsHits = await repo.searchFTS('星河漫步', 10, 0)
      expect(ftsHits).toHaveLength(1)

      // 2. listFiltered 对超 256K 字符的畸形巨型正文做安全截断保护，避免 OOM
      const listRows = await repo.listFiltered({ year: 2026, month: 11, limit: 20, offset: 0 })
      expect(listRows).toHaveLength(1)
      expect(listRows[0]!.rawContent!.length).toBeLessThanOrEqual(262_144)
      expect(listRows[0]!.rawContent).toContain('今日回忆关键字星河漫步')

      // 3. getHashesByDates(['2026-11-28']) 能匹配旧库 ISO8601 格式并返回真实子目录 filePath
      const fingerprints = await repo.getHashesByDates(['2026-11-28'])
      expect(fingerprints.get('2026-11-28')?.filePath).toBe(
        'external-workspace/diary/2026-11-28.md'
      )
    })
  })
})
