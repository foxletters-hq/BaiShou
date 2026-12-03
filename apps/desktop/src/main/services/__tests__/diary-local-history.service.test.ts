import * as crypto from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DiaryLocalHistoryService } from '../diary-local-history.service'

describe('DiaryLocalHistoryService', () => {
  let tempRoot = ''
  let historyDir = ''
  let fakeVaultDir = ''

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-diary-history-'))
    historyDir = path.join(tempRoot, 'appData_diary_history')
    fakeVaultDir = path.join(tempRoot, 'vault_personal')
    await fs.mkdir(fakeVaultDir, { recursive: true })
  })

  afterEach(async () => {
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true })
    }
  })

  it('deduplicates identical saves, coalesces rapid burst saves while preserving before-edit baseline, and never pollutes vault directory', async () => {
    const service = new DiaryLocalHistoryService({
      baseDirResolver: () => historyDir,
      maxSnapshots: 5
    })
    const t0 = new Date('2026-08-13T08:00:00.000Z')

    // 1. Pre-edit baseline
    const base = await service.captureSnapshot({
      vaultId: 'vault_01',
      dateStr: '2026-08-13',
      content: '##### 08:00\n今天早起喝了一杯埃塞俄比亚手冲。',
      tags: ['日常', '咖啡'],
      weather: 'sunny',
      mood: 'happy',
      reason: 'before-edit',
      createdAt: t0
    })
    expect(base).not.toBeNull()

    // 2. Duplicate save with exact same content/meta is skipped
    const dup = await service.captureSnapshot({
      vaultId: 'vault_01',
      dateStr: '2026-08-13',
      content: '##### 08:00\n今天早起喝了一杯埃塞俄比亚手冲。',
      tags: '日常,咖啡',
      weather: 'sunny',
      mood: 'happy',
      reason: 'save',
      createdAt: new Date(t0.getTime() + 5_000)
    })
    expect(dup).toBeNull()

    // 3. First real edit save does NOT overwrite the 'before-edit' baseline
    const save1 = await service.captureSnapshot({
      vaultId: 'vault_01',
      dateStr: '2026-08-13',
      content: '##### 08:00\n今天早起喝了一杯埃塞俄比亚手冲，加了一点冰块。',
      tags: ['日常', '咖啡'],
      weather: 'sunny',
      mood: 'happy',
      reason: 'save',
      createdAt: new Date(t0.getTime() + 10_000)
    })
    expect(save1).not.toBeNull()

    // 4. Rapid small tweak 8 seconds later coalesces into save1 instead of spamming list
    const save2 = await service.captureSnapshot({
      vaultId: 'vault_01',
      dateStr: '2026-08-13',
      content: '##### 08:00\n今天早起喝了一杯埃塞俄比亚手冲，加了两块冰！',
      tags: ['日常', '咖啡'],
      weather: 'sunny',
      mood: 'happy',
      reason: 'save',
      createdAt: new Date(t0.getTime() + 18_000)
    })
    expect(save2).not.toBeNull()

    const list = await service.listSnapshots({
      vaultId: 'vault_01',
      dateStr: '2026-08-13',
      legacyVaultPath: fakeVaultDir
    })
    expect(list).toHaveLength(2)
    expect(list[0]?.summaryLabel).toBe('保存前快照')
    expect(list[1]?.summaryLabel).toBe('打开编辑前快照')

    const previewLatest = await service.getSnapshotPreview({
      vaultId: 'vault_01',
      dateStr: '2026-08-13',
      id: list[0]!.id
    })
    expect(previewLatest?.editorContent).toContain('#日常 #咖啡')
    expect(previewLatest?.editorContent).toContain('加了两块冰！')

    // User vault folder remains 100% clean (zero hidden snapshot files written inside fakeVaultDir)
    const vaultEntries = await fs.readdir(fakeVaultDir)
    expect(vaultEntries).toEqual([])
  })

  it('enforces maxSnapshots cap across local snapshots and legacy .versions backups while keeping legacy preview compatible within cap', async () => {
    const service = new DiaryLocalHistoryService({
      baseDirResolver: () => historyDir,
      maxSnapshots: 3
    })
    const baseMs = Date.parse('2026-08-13T09:00:00.000Z')

    // 1. When local JSON snapshots have 2 items (< cap 3), 1 legacy .versions backup fills the 3rd slot and remains previewable
    for (let i = 1; i <= 2; i += 1) {
      await service.captureSnapshot({
        vaultId: 'vault_cap',
        dateStr: '2026-08-13',
        content: `第 ${i} 版完整段落，包含足够长的内容变化以避免短间隔合并 ${'字'.repeat(i * 25)}`,
        reason: 'save',
        createdAt: new Date(baseMs + i * 60_000)
      })
    }

    const legacyDir = path.join(
      fakeVaultDir,
      '.versions',
      'Journals',
      '2026',
      '08',
      '2026-08-13.md'
    )
    await fs.mkdir(legacyDir, { recursive: true })
    const legacyTs = baseMs - 120_000
    await fs.writeFile(
      path.join(legacyDir, `${legacyTs}.md`),
      ['---', 'date: 2026-08-13', 'weather: cloudy', '---', '', '#旧版\n旧版遗留快照正文'].join(
        '\n'
      ),
      'utf8'
    )

    const listWithinCap = await service.listSnapshots({
      vaultId: 'vault_cap',
      dateStr: '2026-08-13',
      legacyVaultPath: fakeVaultDir
    })
    expect(listWithinCap).toHaveLength(3)
    expect(listWithinCap[2]?.summaryLabel).toBe('历史备份文件')

    const legacyPreview = await service.getSnapshotPreview({
      vaultId: 'vault_cap',
      dateStr: '2026-08-13',
      id: listWithinCap[2]!.id,
      legacyVaultPath: fakeVaultDir
    })
    expect(legacyPreview?.editorContent).toContain('#旧版')
    expect(legacyPreview?.editorContent).toContain('旧版遗留快照正文')
    expect(legacyPreview?.weather).toBe('cloudy')

    // 2. Once local JSON snapshots reach 5 (pruned to cap 3), older .versions backups must NOT overflow past maxSnapshots (3)
    for (let i = 3; i <= 5; i += 1) {
      await service.captureSnapshot({
        vaultId: 'vault_cap',
        dateStr: '2026-08-13',
        content: `第 ${i} 版完整段落，包含足够长的内容变化以避免短间隔合并 ${'字'.repeat(i * 25)}`,
        reason: 'save',
        createdAt: new Date(baseMs + i * 60_000)
      })
    }

    const listCapped = await service.listSnapshots({
      vaultId: 'vault_cap',
      dateStr: '2026-08-13',
      legacyVaultPath: fakeVaultDir
    })
    expect(listCapped).toHaveLength(3)
    expect(listCapped.every((item) => item.id.startsWith('local:'))).toBe(true)
  })

  it('defaults to 5 snapshots, persists _settings.json, and prunes all vaults plus legacy .versions when lowered', async () => {
    const service = new DiaryLocalHistoryService({
      baseDirResolver: () => historyDir
    })
    expect(await service.getMaxSnapshots()).toBe(5)
    await service.setMaxSnapshots({ maxSnapshots: 30, vaultId: 'vault_ret' })

    const baseMs = Date.parse('2026-09-01T08:00:00.000Z')
    for (let i = 1; i <= 8; i += 1) {
      await service.captureSnapshot({
        vaultId: 'vault_ret',
        dateStr: '2026-09-01',
        content: `09-01 第 ${i} 版 ${'甲'.repeat(i * 25)}`,
        reason: 'save',
        createdAt: new Date(baseMs + i * 60_000)
      })
    }
    for (let i = 1; i <= 6; i += 1) {
      await service.captureSnapshot({
        vaultId: 'vault_other',
        dateStr: '2026-09-02',
        content: `09-02 第 ${i} 版 ${'乙'.repeat(i * 25)}`,
        reason: 'save',
        createdAt: new Date(baseMs + i * 60_000)
      })
    }

    // Populate 6 legacy .versions backup files under fakeVaultDir
    const legacyDir = path.join(
      fakeVaultDir,
      '.versions',
      'Journals',
      '2026',
      '09',
      '2026-09-01.md'
    )
    await fs.mkdir(legacyDir, { recursive: true })
    for (let i = 1; i <= 6; i += 1) {
      const ts = baseMs + i * 10_000
      await fs.writeFile(path.join(legacyDir, `${ts}.md`), `legacy ${i}`, 'utf8')
      await fs.writeFile(path.join(legacyDir, `${ts}.json`), JSON.stringify({ id: ts }), 'utf8')
    }

    const updated = await service.setMaxSnapshots({
      maxSnapshots: 3,
      vaultId: 'vault_ret',
      pruneAllVaults: true,
      legacyVaultPaths: [fakeVaultDir]
    })
    // vault_ret: 8 -> 3 (-5), vault_other: 6 -> 3 (-3), legacy .versions: 6 -> 2 (-4) => total 12
    expect(updated).toEqual({ maxSnapshots: 3, prunedCount: 12 })

    const reloadedService = new DiaryLocalHistoryService({
      baseDirResolver: () => historyDir
    })
    expect(await reloadedService.getMaxSnapshots()).toBe(3)

    const sep01 = await reloadedService.listSnapshots({
      vaultId: 'vault_ret',
      dateStr: '2026-09-01'
    })
    const sep02 = await reloadedService.listSnapshots({
      vaultId: 'vault_other',
      dateStr: '2026-09-02'
    })
    expect(sep01).toHaveLength(3)
    expect(sep02).toHaveLength(3)

    const remainingLegacy = (await fs.readdir(legacyDir)).filter((n) => n.endsWith('.md'))
    expect(remainingLegacy).toHaveLength(2)
  })

  it('deletes single local/legacy snapshots and clears all local snapshots for a single date', async () => {
    const service = new DiaryLocalHistoryService({
      baseDirResolver: () => historyDir
    })
    const baseMs = Date.parse('2026-10-04T10:00:00.000Z')

    await service.captureSnapshot({
      vaultId: 'vault_del',
      dateStr: '2026-10-04',
      content: `第一版 ${'春'.repeat(30)}`,
      reason: 'save',
      createdAt: new Date(baseMs)
    })
    await service.captureSnapshot({
      vaultId: 'vault_del',
      dateStr: '2026-10-04',
      content: `第二版 ${'秋'.repeat(60)}`,
      reason: 'save',
      createdAt: new Date(baseMs + 60_000)
    })
    await service.captureSnapshot({
      vaultId: 'vault_del',
      dateStr: '2026-10-05',
      content: `次日保留日记 ${'冬'.repeat(30)}`,
      reason: 'save',
      createdAt: new Date(baseMs + 120_000)
    })

    const legacyDir = path.join(
      fakeVaultDir,
      '.versions',
      'Journals',
      '2026',
      '10',
      '2026-10-04.md'
    )
    await fs.mkdir(legacyDir, { recursive: true })
    await fs.writeFile(
      path.join(legacyDir, `${baseMs - 60_000}.md`),
      '---\ndate: 2026-10-04\n---\n\n旧版备份内容',
      'utf8'
    )

    const initial = await service.listSnapshots({
      vaultId: 'vault_del',
      dateStr: '2026-10-04',
      legacyVaultPath: fakeVaultDir
    })
    expect(initial).toHaveLength(3)

    const deletedFirst = await service.deleteSnapshot({
      vaultId: 'vault_del',
      dateStr: '2026-10-04',
      id: initial[0]!.id,
      legacyVaultPath: fakeVaultDir
    })
    expect(deletedFirst).toBe(true)

    const afterSingleDelete = await service.listSnapshots({
      vaultId: 'vault_del',
      dateStr: '2026-10-04',
      legacyVaultPath: fakeVaultDir
    })
    expect(afterSingleDelete).toHaveLength(2)

    const clearedCount = await service.clearSnapshots({
      vaultId: 'vault_del',
      dateStr: '2026-10-04',
      legacyVaultPath: fakeVaultDir
    })
    expect(clearedCount).toBe(2)

    const afterClear = await service.listSnapshots({
      vaultId: 'vault_del',
      dateStr: '2026-10-04',
      legacyVaultPath: fakeVaultDir
    })
    expect(afterClear).toHaveLength(0)

    const untouchedOtherDay = await service.listSnapshots({
      vaultId: 'vault_del',
      dateStr: '2026-10-05'
    })
    expect(untouchedOtherDay).toHaveLength(1)
  })

  it('captures new save revision when frontmatter diskPlainHash changes, preserves metadata-change saves inside burst window, and isolates before-edit from active disk hashes', async () => {
    const body = '今日散步记录，天气转凉后走完湖边一圈。'
    const r3Raw = [
      '---',
      'id: 1',
      'date: 2026-11-16',
      'updated_at: 2026-11-14T05:15:00.000Z',
      '---',
      '',
      body
    ].join('\n')
    const r4Raw = [
      '---',
      'id: 1',
      'date: 2026-11-16',
      'updated_at: 2026-11-16T01:26:47.000Z',
      '---',
      '',
      body
    ].join('\n')
    const r3Md5 = crypto.createHash('md5').update(r3Raw, 'utf8').digest('hex')
    const r4Md5 = crypto.createHash('md5').update(r4Raw, 'utf8').digest('hex')

    let activeRaw = r3Raw
    let activeMtimeMs = Date.parse('2026-11-14T05:15:00.000Z')
    const service = new DiaryLocalHistoryService({
      baseDirResolver: () => historyDir,
      maxSnapshots: 10,
      diskJournalProbe: async () => ({
        rawMarkdown: activeRaw,
        mtimeMs: activeMtimeMs
      })
    })

    const beforeEdit = await service.captureSnapshot({
      vaultId: 'vault_fm',
      dateStr: '2026-11-16',
      content: body,
      reason: 'before-edit',
      createdAt: new Date('2026-11-16T01:26:47.000Z')
    })
    expect(beforeEdit?.diskPlainHash).toBe(r3Md5)
    expect(beforeEdit?.sizeBytes).toBe(Buffer.byteLength(r3Raw, 'utf8'))

    activeRaw = r4Raw
    activeMtimeMs = Date.parse('2026-11-16T01:26:47.500Z')
    const frontmatterSave = await service.captureSnapshot({
      vaultId: 'vault_fm',
      dateStr: '2026-11-16',
      content: body,
      reason: 'save',
      createdAt: new Date('2026-11-16T01:26:47.500Z')
    })
    expect(frontmatterSave).not.toBeNull()
    expect(frontmatterSave?.diskPlainHash).toBe(r4Md5)
    expect(frontmatterSave?.sizeBytes).toBe(Buffer.byteLength(r4Raw, 'utf8'))

    // Metadata change 5s later must not coalesce away frontmatterSave
    const metadataSave = await service.captureSnapshot({
      vaultId: 'vault_fm',
      dateStr: '2026-11-16',
      content: body,
      weather: 'rainy',
      reason: 'save',
      createdAt: new Date('2026-11-16T01:26:52.500Z')
    })
    expect(metadataSave).not.toBeNull()

    const list = await service.listSnapshots({
      vaultId: 'vault_fm',
      dateStr: '2026-11-16',
      activeDiskJournal: {
        rawMarkdown: r4Raw,
        mtimeMs: Date.parse('2026-11-16T01:26:47.500Z')
      }
    })
    expect(list).toHaveLength(3)
    const oldBeforeEditItem = list.find((x) => x.reason === 'before-edit')!
    expect(oldBeforeEditItem.diskPlainHash).toBe(r3Md5)
    expect(oldBeforeEditItem.plainHashes).not.toContain(r4Md5)
  })

  it('backfills cloud snapshots into local cache respecting maxSnapshots without duplicating', async () => {
    const service = new DiaryLocalHistoryService({
      baseDirResolver: () => historyDir,
      maxSnapshots: 3
    })
    const mkRaw = (ts: string, text: string) =>
      ['---', 'date: 2026-11-14', `updated_at: ${ts}`, '---', '', text].join('\n')

    const r1Raw = mkRaw('2026-11-14T05:10:52.000Z', '第一版早起散步')
    const r2Raw = mkRaw('2026-11-14T05:11:59.000Z', '第二版补充咖啡细节')
    const r3Raw = mkRaw('2026-11-14T05:15:00.000Z', '第三版完整总结')
    const r4Raw = mkRaw('2026-11-16T01:26:47.000Z', '第四版最新定稿')

    const changed = await service.cacheCloudSnapshots({
      vaultId: 'vault_cache',
      dateStr: '2026-11-14',
      items: [
        {
          rawMarkdown: r1Raw,
          createdAt: '2026-11-14T05:10:52.000Z',
          clientMtimeMs: Date.parse('2026-11-14T05:10:52.000Z')
        },
        {
          rawMarkdown: r2Raw,
          createdAt: '2026-11-14T05:11:59.000Z',
          clientMtimeMs: Date.parse('2026-11-14T05:11:59.000Z')
        },
        {
          rawMarkdown: r3Raw,
          createdAt: '2026-11-14T05:15:00.000Z',
          clientMtimeMs: Date.parse('2026-11-14T05:15:00.000Z')
        },
        {
          rawMarkdown: r4Raw,
          createdAt: '2026-11-16T01:26:47.000Z',
          clientMtimeMs: Date.parse('2026-11-16T01:26:47.000Z')
        }
      ]
    })
    expect(changed).toBe(4)

    // Capped to maxSnapshots = 3 most recent entries
    const listed = await service.listSnapshots({
      vaultId: 'vault_cache',
      dateStr: '2026-11-14'
    })
    expect(listed).toHaveLength(3)
    expect(listed.map((x) => x.sizeBytes)).toEqual([
      Buffer.byteLength(r4Raw, 'utf8'),
      Buffer.byteLength(r3Raw, 'utf8'),
      Buffer.byteLength(r2Raw, 'utf8')
    ])

    // Duplicate re-cache is idempotent
    const secondChanged = await service.cacheCloudSnapshots({
      vaultId: 'vault_cache',
      dateStr: '2026-11-14',
      items: [{ rawMarkdown: r4Raw, createdAt: '2026-11-16T01:26:47.000Z' }]
    })
    expect(secondChanged).toBe(0)

    const preview = await service.getSnapshotPreview({
      vaultId: 'vault_cache',
      dateStr: '2026-11-14',
      id: listed[1]!.id
    })
    expect(preview?.bodyContent).toBe('第三版完整总结')
  })
})
