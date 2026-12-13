import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DiaryLocalHistoryService } from '../diary-local-history.service'

describe('DiaryLocalHistoryService before-delete snapshot retention', () => {
  let tempRoot = ''
  let historyDir = ''

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-diary-before-del-'))
    historyDir = path.join(tempRoot, 'appData_diary_history')
  })

  afterEach(async () => {
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true })
    }
  })

  it('retains a before-delete snapshot labeled 删除前保护快照 so deleted diaries remain recoverable', async () => {
    const service = new DiaryLocalHistoryService({
      baseDirResolver: () => historyDir
    })
    const snap = await service.captureSnapshot({
      vaultId: 'vault_before_del',
      dateStr: '2026-11-23',
      content: '删除前最后保存的一段珍贵记录',
      tags: ['回忆'],
      weather: 'sunny',
      mood: 'calm',
      reason: 'before-delete',
      createdAt: new Date('2026-11-23T10:00:00.000Z')
    })
    expect(snap).not.toBeNull()
    expect(snap?.reason).toBe('before-delete')

    const listed = await service.listSnapshots({
      vaultId: 'vault_before_del',
      dateStr: '2026-11-23'
    })
    expect(listed).toHaveLength(1)
    expect(listed[0]?.summaryLabel).toBe('删除前保护快照')

    const preview = await service.getSnapshotPreview({
      vaultId: 'vault_before_del',
      dateStr: '2026-11-23',
      id: listed[0]!.id
    })
    expect(preview?.bodyContent).toBe('删除前最后保存的一段珍贵记录')
  })

  it('captures raw markdown sync-conflict snapshots across vaults so users can recover overwritten local diaries', async () => {
    const service = new DiaryLocalHistoryService({
      baseDirResolver: () => historyDir
    })
    const rawMarkdown = '---\ndate: 2026-11-13\nweather: sunny\nmood: calm\n---\n\n本地冲突前原文'
    const snap = await service.captureRawMarkdownSnapshot({
      vaultId: 'vault_demo_2',
      dateStr: '2026-11-13',
      rawMarkdown,
      fileMtimeMs: 1_763_000_000_000,
      reason: 'sync-conflict'
    })
    expect(snap).not.toBeNull()
    expect(snap?.reason).toBe('sync-conflict')
    expect(snap?.diskPlainHash).toBeTruthy()

    const listed = await service.listSnapshots({
      vaultId: 'vault_demo_2',
      dateStr: '2026-11-13'
    })
    expect(listed).toHaveLength(1)
    expect(listed[0]?.summaryLabel).toBe('同步冲突覆盖前备份')

    const preview = await service.getSnapshotPreview({
      vaultId: 'vault_demo_2',
      dateStr: '2026-11-13',
      id: listed[0]!.id
    })
    expect(preview?.bodyContent).toBe('本地冲突前原文')
  })
})
