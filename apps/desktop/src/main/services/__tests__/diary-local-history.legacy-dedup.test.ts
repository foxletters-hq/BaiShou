import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DiaryLocalHistoryService } from '../diary-local-history.service'

describe('DiaryLocalHistoryService legacy .versions deduplication', () => {
  let tempRoot = ''
  let historyDir = ''
  let fakeVaultDir = ''

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-diary-history-legacy-'))
    historyDir = path.join(tempRoot, 'appData_diary_history')
    fakeVaultDir = path.join(tempRoot, 'vault_personal')
    await fs.mkdir(fakeVaultDir, { recursive: true })
  })

  afterEach(async () => {
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true })
    }
  })

  it('prevents legacy .versions backups from resurfacing after deleting shadowed local snapshots or duplicating activeDiskJournal', async () => {
    const service = new DiaryLocalHistoryService({
      baseDirResolver: () => historyDir
    })
    const legacyDir = path.join(
      fakeVaultDir,
      '.versions',
      'Journals',
      '2026',
      '11',
      '2026-11-13.md'
    )
    await fs.mkdir(legacyDir, { recursive: true })

    // 1. Old version exists in BOTH local JSON snapshot and .versions legacy backup
    const oldBody = '旧版正文内容（带套娃备份）'
    const oldSnap = await service.captureSnapshot({
      vaultId: 'vault_nodup',
      dateStr: '2026-11-13',
      content: oldBody,
      tags: ['记录'],
      reason: 'before-edit',
      createdAt: new Date('2026-11-13T18:00:00.000Z')
    })
    expect(oldSnap).not.toBeNull()
    await fs.writeFile(
      path.join(legacyDir, `${Date.parse('2026-11-13T18:00:00.000Z')}.md`),
      [
        '---',
        'date: 2026-11-13',
        'updated_at: 2026-11-13T18:00:00.000Z',
        '---',
        '',
        '#记录',
        '',
        oldBody
      ].join('\n'),
      'utf8'
    )

    // 2. Active disk journal has the latest saved content, AND .versions also has a frontmatter-shifted copy of it
    const activeBody = '试了一下往日记里贴图，粉色狐耳女孩。'
    const activeRaw = [
      '---',
      'date: 2026-11-13',
      'updated_at: 2026-11-15T19:06:49.500Z',
      '---',
      '',
      '#记录 #图片',
      '',
      activeBody
    ].join('\n')
    const legacySameAsActiveRaw = [
      '---',
      'date: 2026-11-13',
      'updated_at: 2026-11-15T19:06:49.000Z',
      '---',
      '',
      '#记录 #图片',
      '',
      activeBody
    ].join('\n')
    await fs.writeFile(
      path.join(legacyDir, `${Date.parse('2026-11-15T19:06:49.000Z')}.md`),
      legacySameAsActiveRaw,
      'utf8'
    )

    const beforeDelete = await service.listSnapshots({
      vaultId: 'vault_nodup',
      dateStr: '2026-11-13',
      legacyVaultPath: fakeVaultDir,
      activeDiskJournal: {
        rawMarkdown: activeRaw,
        mtimeMs: Date.parse('2026-11-15T19:06:49.500Z')
      }
    })
    // Only the old version appears; legacy copy of activeDiskJournal is suppressed and old legacy is shadowed
    expect(beforeDelete).toHaveLength(1)
    expect(beforeDelete[0]?.id).toBe(`local:${oldSnap!.id}`)

    // Deleting the visible local snapshot also unlinks the shadowed .versions file
    const deleted = await service.deleteSnapshot({
      vaultId: 'vault_nodup',
      dateStr: '2026-11-13',
      id: `local:${oldSnap!.id}`,
      legacyVaultPath: fakeVaultDir
    })
    expect(deleted).toBe(true)

    const afterDelete = await service.listSnapshots({
      vaultId: 'vault_nodup',
      dateStr: '2026-11-13',
      legacyVaultPath: fakeVaultDir,
      activeDiskJournal: {
        rawMarkdown: activeRaw,
        mtimeMs: Date.parse('2026-11-15T19:06:49.500Z')
      }
    })
    // Neither the deleted old .versions file nor the active-matching .versions file pops up!
    expect(afterDelete).toHaveLength(0)
  })
})
