import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { countDiaryNetWords, DIARY_HISTORY_MAX_SNAPSHOTS_OPTIONS } from '@baishou/shared'
import {
  collectSelectableBatchIds,
  executeBatchDeleteVersions,
  filterDeletableHistoryVersionItems,
  pruneStaleBatchSelectionIds,
  toggleBatchSelectionId
} from '../diary-history-batch.util'
import {
  computeDiaryLineDiff,
  formatHistoryByteSize,
  formatHistoryTimestamp,
  hasLocalHistorySource,
  isDeletableHistoryVersionItem,
  isProtectedCloudHeadVersionItem,
  isProtectedHistoryVersionItem,
  pickAdjacentVersionIdAfterRemoval,
  resolveHistoryVersionSources,
  type DiaryHistoryVersionItem
} from '../diary-history.types'

describe('native DiaryEditor history helpers & retention/delete chrome', () => {
  it('counts net prose words excluding dedicated tag lines, timestamps, and markdown symbols', () => {
    expect(countDiaryNetWords('  #工作 \n##### 09:20\n今天 写了　三行代码 Swarm\r\n')).toBe(9)
  })

  it('computes line-level diff from current content to target snapshot', () => {
    const current = '#日常\n第一段保持不变\n当前误改的一行\n结尾段落'
    const snapshot = '#日常\n第一段保持不变\n历史快照里的原句\n结尾段落'
    const diff = computeDiaryLineDiff(current, snapshot)
    expect(diff).toEqual([
      { type: 'same', text: '#日常' },
      { type: 'same', text: '第一段保持不变' },
      { type: 'remove', text: '当前误改的一行' },
      { type: 'add', text: '历史快照里的原句' },
      { type: 'same', text: '结尾段落' }
    ])
  })

  it('formats byte sizes and localized timestamps cleanly', () => {
    expect(formatHistoryByteSize(0)).toBe('0 B')
    expect(formatHistoryByteSize(512)).toBe('512 B')
    expect(formatHistoryByteSize(2048)).toBe('2.0 KB')

    const now = new Date('2026-04-17T15:00:00')
    expect(
      formatHistoryTimestamp('2026-04-17T09:05:06', { today: 'Today', yesterday: 'Yesterday' }, now)
    ).toBe('Today 09:05:06')
    expect(
      formatHistoryTimestamp('2026-04-16T21:10:00', { today: 'Today', yesterday: 'Yesterday' }, now)
    ).toBe('Yesterday 21:10:00')
  })

  it('detects protected cloud-head version items and allows regular archive/local items', () => {
    const headById: DiaryHistoryVersionItem = {
      id: 'cloud:Personal%2FJournals%2F2026%2F04%2F2026-04-17.md::cloud-head:Personal/Journals/2026/04/2026-04-17.md',
      source: 'cloud',
      createdAt: '2026-04-17T12:00:00.000Z',
      sizeBytes: 512
    }
    const headByFlag: DiaryHistoryVersionItem = {
      id: 'cloud:Personal%2FJournals%2F2026%2F04%2F2026-04-17.md::ver_head',
      source: 'cloud',
      createdAt: '2026-04-17T12:00:00.000Z',
      sizeBytes: 512,
      isProtectedHead: true
    }
    const archiveCloud: DiaryHistoryVersionItem = {
      id: 'cloud:Personal%2FJournals%2F2026%2F04%2F2026-04-17.md::ver_archive_01',
      source: 'cloud',
      createdAt: '2026-04-17T10:00:00.000Z',
      sizeBytes: 480
    }
    const localItem: DiaryHistoryVersionItem = {
      id: 'local:1713340000000-abcd1234',
      source: 'local',
      createdAt: '2026-04-17T09:00:00.000Z',
      sizeBytes: 320
    }

    expect(isProtectedCloudHeadVersionItem(headById)).toBe(true)
    expect(isProtectedCloudHeadVersionItem(headByFlag)).toBe(true)
    expect(isProtectedCloudHeadVersionItem(archiveCloud)).toBe(false)
    expect(isProtectedCloudHeadVersionItem(localItem)).toBe(false)
    expect(isProtectedCloudHeadVersionItem(null)).toBe(false)

    // Latest version (index 0 or isLatest: true) is always protected from direct deletion
    expect(isProtectedHistoryVersionItem(localItem, 0)).toBe(true)
    expect(isProtectedHistoryVersionItem({ ...localItem, isLatest: true }, 2)).toBe(true)
    expect(isProtectedHistoryVersionItem(localItem, 1)).toBe(false)
    expect(isProtectedHistoryVersionItem(archiveCloud, 1)).toBe(false)
    expect(isProtectedHistoryVersionItem(headById, 2)).toBe(true)

    // Merged local + cloud item resolves dual sources
    const mergedItem: DiaryHistoryVersionItem = {
      id: 'local:1713340000000-abcd1234',
      source: 'local',
      sources: ['local', 'cloud'],
      localVersionId: 'local:1713340000000-abcd1234',
      cloudVersionId: 'cloud:Personal%2FJournals%2F2026%2F04%2F2026-04-17.md::ver_archive_01',
      createdAt: '2026-04-17T10:00:00.000Z',
      sizeBytes: 480
    }
    expect(resolveHistoryVersionSources(mergedItem)).toEqual(['local', 'cloud'])
    expect(hasLocalHistorySource(mergedItem)).toBe(true)
    expect(hasLocalHistorySource(archiveCloud)).toBe(false)
  })

  it('selects adjacent version IDs cleanly after single or bulk removal', () => {
    const items: DiaryHistoryVersionItem[] = [
      { id: 'v1', source: 'local', createdAt: '2026-04-17T12:00:00Z', sizeBytes: 100 },
      { id: 'v2', source: 'local', createdAt: '2026-04-17T11:00:00Z', sizeBytes: 100 },
      { id: 'v3', source: 'cloud', createdAt: '2026-04-17T10:00:00Z', sizeBytes: 100 }
    ]

    expect(pickAdjacentVersionIdAfterRemoval(items, 0)).toBe('v1')
    expect(pickAdjacentVersionIdAfterRemoval(items, 1)).toBe('v2')
    expect(pickAdjacentVersionIdAfterRemoval(items, 5)).toBe('v3')
    expect(pickAdjacentVersionIdAfterRemoval([], 0)).toBeNull()
  })

  it('filters, toggles, prunes, and batch-deletes only unprotected snapshots including skipping local:current and cloud-head', async () => {
    const currentItem: DiaryHistoryVersionItem = {
      id: 'local:current',
      source: 'local',
      createdAt: '2026-04-17T12:30:00.000Z',
      sizeBytes: 512,
      isLatest: true
    }
    const cloudHeadItem: DiaryHistoryVersionItem = {
      id: 'cloud:Personal%2FJournals%2F2026%2F04%2F2026-04-17.md::cloud-head:Personal/Journals/2026/04/2026-04-17.md',
      source: 'cloud',
      createdAt: '2026-04-17T12:00:00.000Z',
      sizeBytes: 512,
      isCloudHead: true,
      isProtectedHead: true
    }
    const oldLocal: DiaryHistoryVersionItem = {
      id: 'local:1713340000000-abcd1234',
      source: 'local',
      createdAt: '2026-04-17T09:00:00.000Z',
      sizeBytes: 320
    }
    const oldCloud: DiaryHistoryVersionItem = {
      id: 'cloud:Personal%2FJournals%2F2026%2F04%2F2026-04-17.md::ver_archive_01',
      source: 'cloud',
      createdAt: '2026-04-17T08:00:00.000Z',
      sizeBytes: 280
    }

    const timeline = [currentItem, cloudHeadItem, oldLocal, oldCloud]
    expect(isProtectedHistoryVersionItem({ ...currentItem, isLatest: false }, 2)).toBe(true)
    expect(isDeletableHistoryVersionItem(currentItem, 0)).toBe(false)
    expect(isDeletableHistoryVersionItem(cloudHeadItem, 1)).toBe(false)
    expect(isDeletableHistoryVersionItem(oldLocal, 2)).toBe(true)

    expect(filterDeletableHistoryVersionItems(timeline).map((item) => item.id)).toEqual([
      oldLocal.id,
      oldCloud.id
    ])
    expect([...collectSelectableBatchIds(timeline)]).toEqual([oldLocal.id, oldCloud.id])

    let selected = new Set<string>()
    selected = toggleBatchSelectionId(selected, currentItem, 0)
    selected = toggleBatchSelectionId(selected, cloudHeadItem, 1)
    selected = toggleBatchSelectionId(selected, oldLocal, 2)
    expect([...selected]).toEqual([oldLocal.id])
    selected = toggleBatchSelectionId(selected, oldLocal, 2)
    expect([...selected]).toEqual([])

    const pruned = pruneStaleBatchSelectionIds(
      new Set([currentItem.id, oldLocal.id, 'local:missing']),
      timeline
    )
    expect([...pruned]).toEqual([oldLocal.id])

    const batchDeletedIds: string[] = []
    const batchResult = await executeBatchDeleteVersions({
      versions: [currentItem, cloudHeadItem, oldLocal],
      date: new Date('2026-04-17'),
      onDeleteVersions: async (versions) => {
        batchDeletedIds.push(...versions.map((v) => v.id))
      }
    })
    expect(batchDeletedIds).toEqual([oldLocal.id])
    expect(batchResult.map((v) => v.id)).toEqual([oldLocal.id])

    const fallbackDeletedIds: string[] = []
    await executeBatchDeleteVersions({
      versions: [currentItem, oldLocal, oldCloud],
      date: new Date('2026-04-17'),
      onDeleteVersion: async (version) => {
        fallbackDeletedIds.push(version.id)
      }
    })
    expect(fallbackDeletedIds).toEqual([oldLocal.id, oldCloud.id])
  })

  it('wires batch management, protected lock hint, batch delete Modal, and zero hardcoded colors in native UI', () => {
    expect(DIARY_HISTORY_MAX_SNAPSHOTS_OPTIONS).toEqual([3, 5, 10, 20, 30, 50, 100])
    const dir = path.resolve(__dirname, '..')
    const files = [
      'DiaryHistoryModal.tsx',
      'useNativeDiaryHistoryModalState.ts',
      'diary-history-batch.util.ts',
      'DiaryHistoryBatchDeleteModal.tsx',
      'DiaryHistoryRetentionBar.tsx',
      'DiaryHistoryPreviewPane.tsx',
      'DiaryHistoryTimelinePane.tsx',
      'diary-history-modal.styles.ts'
    ]

    for (const name of files) {
      const src = fs.readFileSync(path.join(dir, name), 'utf8')
      expect(src.split('\n').length).toBeLessThan(450)
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
      expect(src).not.toMatch(/\brgba?\s*\(/)
    }

    const retentionSrc = fs.readFileSync(path.join(dir, 'DiaryHistoryRetentionBar.tsx'), 'utf8')
    expect(retentionSrc).toContain('DIARY_HISTORY_MAX_SNAPSHOTS_OPTIONS')
    expect(retentionSrc).toContain('diary.history_batch_manage')
    expect(retentionSrc).toContain('diary.history_batch_select_all')
    expect(retentionSrc).toContain('diary.history_batch_deselect_all')
    expect(retentionSrc).toContain('diary.history_batch_delete_selected')
    expect(retentionSrc).toContain('diary.history_batch_done')
    expect(retentionSrc).not.toContain('diary.history_clear_local')

    const batchModalSrc = fs.readFileSync(
      path.join(dir, 'DiaryHistoryBatchDeleteModal.tsx'),
      'utf8'
    )
    expect(batchModalSrc).toContain('diary.history_batch_delete_confirm_title')
    expect(batchModalSrc).toContain('diary.history_batch_delete_confirm_desc')
    expect(batchModalSrc).toContain('diary.history_batch_delete_confirm_action')

    const timelineSrc = fs.readFileSync(path.join(dir, 'DiaryHistoryTimelinePane.tsx'), 'utf8')
    expect(timelineSrc).toContain('diary.history_latest_badge')
    expect(timelineSrc).toContain('diary.history_source_local')
    expect(timelineSrc).toContain('diary.history_source_cloud')
    expect(timelineSrc).toContain('diary.history_current_protected_hint')
    expect(timelineSrc).toContain('Checkbox')
    expect(timelineSrc).toContain('Lock')

    const hookSrc = fs.readFileSync(path.join(dir, 'useNativeDiaryHistoryModalState.ts'), 'utf8')
    expect(hookSrc).toContain('diary.history_batch_deleted_toast')

    const previewSrc = fs.readFileSync(path.join(dir, 'DiaryHistoryPreviewPane.tsx'), 'utf8')
    expect(previewSrc).toContain('diary.history_latest_badge')
    expect(previewSrc).toContain('diary.history_delete_action')
    expect(previewSrc).toContain('diary.history_delete_confirm')
    expect(previewSrc).toContain('!isProtected')
    expect(previewSrc).toContain('const canRenderRestore = Boolean(selectedVersion && !isLatest)')
    expect(previewSrc).toContain('nestedScrollEnabled')
    expect(previewSrc).toContain('color={colors.primary}')
    expect(previewSrc).not.toContain('color={colors.textOnPrimary}')
    expect(previewSrc).not.toContain("t('common.close'")
    expect(previewSrc).toContain('isChanged ? styles.diffLineRow : styles.diffLineRowSame')

    const hookSrcFull = fs.readFileSync(
      path.join(dir, 'useNativeDiaryHistoryModalState.ts'),
      'utf8'
    )
    expect(hookSrcFull).toContain(
      'if (!selectedVersion || !activePreview || isModalBusy || isSelectedLatest) return'
    )

    const modalSrc = fs.readFileSync(path.join(dir, 'DiaryHistoryModal.tsx'), 'utf8')
    expect(modalSrc).toContain('hasWorkspace ? { height: maxCardHeight } : null')
    expect(modalSrc).not.toContain('stopPropagation')

    const stylesSrc = fs.readFileSync(path.join(dir, 'diary-history-modal.styles.ts'), 'utf8')
    expect(stylesSrc).toContain('minHeight: 120')
    expect(stylesSrc).toContain('diffLineRowSame')
  })
})
