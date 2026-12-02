import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DiaryEditorHeader } from '../DiaryEditorHeader'
import { DiaryHistoryModal } from '../DiaryHistoryModal'
import {
  computeDiaryLineDiff,
  type DiaryHistoryPreviewResult,
  type DiaryHistoryVersionItem
} from '../diary-history.types'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (
        _key: string,
        fallback?: string | Record<string, unknown>,
        opts?: Record<string, unknown>
      ) => {
        const text = typeof fallback === 'string' ? fallback : _key
        const params = (typeof fallback === 'object' ? fallback : opts) ?? {}
        return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(params[k] ?? ''))
      }
    })
  }
})

const testDir = dirname(fileURLToPath(import.meta.url))
const diaryEditorCss = readFileSync(join(testDir, '../DiaryEditor.css'), 'utf8')
const timelineCss = readFileSync(join(testDir, '../DiaryTimelineOutline.module.css'), 'utf8')
const historyModalCss = readFileSync(join(testDir, '../DiaryHistoryModal.module.css'), 'utf8')
const historySidebarCss = readFileSync(join(testDir, '../DiaryHistorySidebar.module.css'), 'utf8')
const previewPaneCss = readFileSync(join(testDir, '../DiaryHistoryPreviewPane.module.css'), 'utf8')
const cssVariablesCss = readFileSync(join(testDir, '../../../theme/css-variables.css'), 'utf8')
const codeMirrorTsx = readFileSync(join(testDir, '../CodeMirrorEditor.tsx'), 'utf8')

describe('DiaryEditor symmetric centering layout & DiaryHistoryModal', () => {
  it('enforces symmetric 3-column grid centering, 980px wide container (~916px net text), and isolated top-level CM6 selectors', () => {
    expect(diaryEditorCss).toContain('--diary-editor-content-max-width: 980px;')
    expect(diaryEditorCss).toMatch(
      /\.de-editor-stage\s*\{[\s\S]*?display:\s*grid;[\s\S]*?minmax\(0,\s*1fr\)[\s\S]*?minmax\(0,\s*var\(--diary-editor-content-max-width,\s*980px\)\)[\s\S]*?minmax\(0,\s*1fr\)/
    )
    expect(diaryEditorCss).toContain('> .codemirror-editor-mount')
    expect(diaryEditorCss).toContain('justify-content: center;')
    expect(diaryEditorCss).toContain('margin-inline: auto;')
    expect(codeMirrorTsx).toContain('className="codemirror-editor-mount"')

    // Right timeline outline sits in grid column 3 instead of hardcoded left: calc(50% + 426px)
    expect(timelineCss).toContain('grid-column: 3;')
    expect(timelineCss).toContain('grid-row: 1;')
    expect(timelineCss).not.toContain('calc(50% + 426px)')

    // Modal outer shell inherits standard 12px --radius-modal without >=18px overrides, flush full-bleed workspace
    expect(historyModalCss).not.toMatch(/--radius-(?:lg|lg-plus|xl|2xl)/)
    expect(historyModalCss).toMatch(
      /\.historyModal\s*\{[\s\S]*?padding:\s*0;[\s\S]*?width:\s*clamp\(/
    )
    expect(historyModalCss).toMatch(
      /\.workspace\s*\{[\s\S]*?gap:\s*0;[\s\S]*?height:\s*clamp\([\s\S]*?border:\s*none;[\s\S]*?border-radius:\s*0;/
    )
    expect(historySidebarCss).toMatch(
      /\.sidebarCard\s*\{[\s\S]*?border-right:\s*1px solid var\(--border-muted\)/
    )
    expect(previewPaneCss).toMatch(
      /\.previewScroll\s*\{[\s\S]*?padding:\s*var\(--spacing-md-snug\)\s+var\(--spacing-md-plus\);/
    )

    // All CSS variables referenced in DiaryHistoryModal/Sidebar must exist in theme css-variables.css
    const usedVars = Array.from(
      `${historyModalCss}\n${historySidebarCss}`.matchAll(/var\((--[a-z0-9-]+)\)/g),
      (m) => m[1]!
    )
    for (const cssVar of new Set(usedVars)) {
      expect(cssVariablesCss).toContain(`${cssVar}:`)
    }
  })

  it('renders 历史版本 button in DiaryEditorHeader only when non-summary and onOpenHistory is provided', () => {
    const onOpenHistory = vi.fn()
    const baseProps = {
      selectedDate: new Date(2026, 7, 13),
      isSummaryMode: false,
      normalizedWeather: '',
      normalizedMood: '',
      isFavorite: false,
      isTtsPlaying: false,
      hasNonEmptyContent: true,
      bodyCharCount: 128,
      selectedCharCount: 0,
      isDirty: false,
      isSaving: false,
      savePhase: 'idle' as const,
      lastSavedAt: null as Date | null,
      saveShortcutChord: 'Mod-s',
      onDateChange: vi.fn(),
      onBackClick: vi.fn(),
      onSaveClick: vi.fn()
    }

    const { rerender } = render(<DiaryEditorHeader {...baseProps} onOpenHistory={onOpenHistory} />)
    const historyBtn = screen.getByRole('button', { name: '历史版本' })
    fireEvent.click(historyBtn)
    expect(onOpenHistory).toHaveBeenCalledTimes(1)

    rerender(<DiaryEditorHeader {...baseProps} isSummaryMode onOpenHistory={onOpenHistory} />)
    expect(screen.queryByRole('button', { name: '历史版本' })).toBeNull()
  })

  it('loads local & cloud versions, previews content, switches to diff view, and confirms before restoring', async () => {
    const sampleDate = new Date(2026, 7, 13)
    const versions: DiaryHistoryVersionItem[] = [
      {
        id: 'local:1755050000000-aaaa1111',
        source: 'local',
        createdAt: '2026-08-13T10:20:00.000Z',
        sizeBytes: 240,
        charCount: 32,
        summaryLabel: '保存快照'
      },
      {
        id: 'cloud:Personal%2FJournals%2F2026%2F08%2F2026-08-13.md::ver_01',
        source: 'cloud',
        createdAt: '2026-08-13T08:35:00.000Z',
        sizeBytes: 180,
        summaryLabel: 'r8 · Windows Desktop'
      }
    ]

    const previews: Record<string, DiaryHistoryPreviewResult> = {
      [versions[0]!.id]: {
        id: versions[0]!.id,
        source: 'local',
        createdAt: versions[0]!.createdAt,
        editorContent: '#日常\n##### 10:20\n上午修改后的第二版日记正文。',
        charCount: 22
      },
      [versions[1]!.id]: {
        id: versions[1]!.id,
        source: 'cloud',
        createdAt: versions[1]!.createdAt,
        editorContent: '#日常\n##### 08:35\n清晨第一版云端加密备份内容。',
        charCount: 21
      }
    }

    const onLoadVersions = vi.fn().mockResolvedValue(versions)
    const onPreviewVersion = vi.fn(async (item: DiaryHistoryVersionItem) => previews[item.id]!)
    const onRestoreVersion = vi.fn().mockResolvedValue(undefined)
    const onClose = vi.fn()

    render(
      <DiaryHistoryModal
        isOpen
        selectedDate={sampleDate}
        currentContent={'#日常\n##### 11:00\n当前正在编辑的最新草稿内容。'}
        onClose={onClose}
        onLoadVersions={onLoadVersions}
        onPreviewVersion={onPreviewVersion}
        onRestoreVersion={onRestoreVersion}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('本地快照')).toBeTruthy()
      expect(screen.getByText('云端快照')).toBeTruthy()
    })

    await waitFor(() => {
      expect(screen.getByText(/上午修改后的第二版日记正文/)).toBeTruthy()
    })

    // Select second (cloud) version
    fireEvent.click(screen.getByText('云端快照'))
    await waitFor(() => {
      expect(screen.getByText(/清晨第一版云端加密备份内容/)).toBeTruthy()
    })

    // Toggle to diff mode
    fireEvent.click(screen.getByRole('button', { name: '差异对比' }))
    expect(screen.getByText('+ 所选历史版本内容')).toBeTruthy()
    expect(screen.getByText('清晨第一版云端加密备份内容。')).toBeTruthy()

    // Click restore -> requires secondary confirmation first
    fireEvent.click(screen.getByRole('button', { name: '恢复此版本' }))
    expect(onRestoreVersion).not.toHaveBeenCalled()
    expect(screen.getByText(/恢复后当前编辑器内容将替换为该版本并保存/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '确认恢复' }))
    await waitFor(() => {
      expect(onRestoreVersion).toHaveBeenCalledTimes(1)
      expect(onRestoreVersion.mock.calls[0]?.[0]).toEqual(versions[1])
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  it('shows gentle empty state when current diary has no historical snapshots yet', async () => {
    render(
      <DiaryHistoryModal
        isOpen
        selectedDate={new Date(2026, 7, 13)}
        currentContent=""
        onClose={vi.fn()}
        onLoadVersions={vi.fn().mockResolvedValue([])}
        onPreviewVersion={vi.fn()}
        onRestoreVersion={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('暂无历史版本')).toBeTruthy()
    })
  })

  it('computes accurate line diffs between current text and historical snapshot', () => {
    const diff = computeDiaryLineDiff(
      '#日常\n第一行保留\n刚改错的句子\n结尾保留',
      '#日常\n第一行保留\n原来的句子\n结尾保留'
    )
    expect(diff).toEqual([
      { type: 'same', text: '#日常' },
      { type: 'same', text: '第一行保留' },
      { type: 'remove', text: '刚改错的句子' },
      { type: 'add', text: '原来的句子' },
      { type: 'same', text: '结尾保留' }
    ])
  })

  it('renders dual local+cloud badges on merged versions, protects local:current & cloud-head, and supports batch multi-select delete', async () => {
    const sampleDate = new Date(2026, 9, 4)
    const cloudHeadId =
      'cloud:Personal%2FJournals%2F2026%2F10%2F2026-10-04.md::head~r12~Personal%2FJournals%2F2026%2F10%2F2026-10-04.md'
    const mergedLatest: DiaryHistoryVersionItem = {
      id: 'local:current',
      source: 'local',
      sources: ['local', 'cloud'],
      localVersionId: 'local:current',
      cloudVersionId: cloudHeadId,
      createdAt: '2026-10-04T12:00:00.000Z',
      sizeBytes: 310,
      charCount: 14,
      summaryLabel: '当前已保存状态 · r12 · Windows Desktop',
      isLatest: true,
      isCloudHead: true
    }
    const mergedArchived: DiaryHistoryVersionItem = {
      id: 'local:1759570000000-bbbb2222',
      source: 'local',
      sources: ['local', 'cloud'],
      localVersionId: 'local:1759570000000-bbbb2222',
      cloudVersionId: 'cloud:Personal%2FJournals%2F2026%2F10%2F2026-10-04.md::ver_r11',
      createdAt: '2026-10-04T11:00:00.000Z',
      sizeBytes: 260,
      charCount: 12,
      summaryLabel: '保存快照 · r11',
      isLatest: false
    }
    const localOnlyOld: DiaryHistoryVersionItem = {
      id: 'local:1759560000000-cccc3333',
      source: 'local',
      sources: ['local'],
      localVersionId: 'local:1759560000000-cccc3333',
      createdAt: '2026-10-04T10:00:00.000Z',
      sizeBytes: 220,
      charCount: 12,
      summaryLabel: '修改前快照',
      isLatest: false
    }

    let currentList: DiaryHistoryVersionItem[] = [mergedLatest, mergedArchived, localOnlyOld]
    const previews: Record<string, DiaryHistoryPreviewResult> = {
      [mergedLatest.id]: {
        id: mergedLatest.id,
        source: 'local',
        createdAt: mergedLatest.createdAt,
        editorContent: '#纪念\n双端同步的最新主版本正文',
        charCount: 14
      },
      [cloudHeadId]: {
        id: cloudHeadId,
        source: 'cloud',
        createdAt: mergedLatest.createdAt,
        editorContent: '#纪念\n双端同步的最新主版本正文',
        charCount: 14
      },
      [mergedArchived.id]: {
        id: mergedArchived.id,
        source: 'local',
        createdAt: mergedArchived.createdAt,
        editorContent: '#纪念\n本机与云端归档第二版正文',
        charCount: 13
      },
      [localOnlyOld.id]: {
        id: localOnlyOld.id,
        source: 'local',
        createdAt: localOnlyOld.createdAt,
        editorContent: '#纪念\n仅本机第一版快照正文',
        charCount: 11
      }
    }

    const onLoadVersions = vi.fn(async () => [...currentList])
    const onPreviewVersion = vi.fn(async (item: DiaryHistoryVersionItem) => previews[item.id]!)
    const onGetSettings = vi.fn(async () => ({ maxSnapshots: 30 }))
    const onUpdateMaxSnapshots = vi.fn(async (maxSnapshots: number) => ({ maxSnapshots }))
    const onDeleteVersion = vi.fn(async (item: DiaryHistoryVersionItem) => {
      currentList = currentList.filter((v) => v.id !== item.id)
    })
    const onDeleteVersions = vi.fn(async (items: DiaryHistoryVersionItem[]) => {
      const dropIds = new Set(items.map((item) => item.id))
      currentList = currentList.filter((v) => !dropIds.has(v.id))
    })
    const onClose = vi.fn()

    render(
      <DiaryHistoryModal
        isOpen
        selectedDate={sampleDate}
        currentContent="#纪念\n最新草稿"
        onClose={onClose}
        onLoadVersions={onLoadVersions}
        onPreviewVersion={onPreviewVersion}
        onRestoreVersion={vi.fn()}
        onGetSettings={onGetSettings}
        onUpdateMaxSnapshots={onUpdateMaxSnapshots}
        onDeleteVersion={onDeleteVersion}
        onDeleteVersions={onDeleteVersions}
      />
    )

    // 1. Latest merged item shows BOTH 本地快照 & 云端快照, single 当前最新版 badge, no 清空本机快照 button
    await waitFor(() => {
      expect(screen.getByText(/双端同步的最新主版本正文/)).toBeTruthy()
    })
    expect(screen.queryByRole('button', { name: '清空本机快照' })).toBeNull()
    expect(screen.queryByRole('button', { name: '恢复此版本' })).toBeNull()
    expect(screen.getByText('当前已是最新保存版本，无需恢复')).toBeTruthy()
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(3)
    expect(options[0]!.textContent).toContain('本地快照')
    expect(options[0]!.textContent).toContain('云端快照')
    expect(options[0]!.textContent).toContain('当前最新版')
    expect(options[0]!.textContent).not.toContain('当前云端最新版')
    expect(screen.queryByRole('button', { name: '删除此版本' })).toBeNull()
    expect(screen.getByText('此版本 14 字')).toBeTruthy()
    expect(document.body.textContent).not.toContain('{{')

    // 2. Change retention cap to 10 via custom desktop Select
    const retentionTrigger = screen.getByRole('combobox', { name: '保留上限' })
    fireEvent.click(retentionTrigger)
    fireEvent.click(screen.getByRole('option', { name: '保留 10 份' }))
    await waitFor(() => {
      expect(onUpdateMaxSnapshots).toHaveBeenCalledWith(10)
    })

    // 3. Batch mode: protected local:current shows lock hint & still previews; select-all skips protected; Escape closes confirm then batch mode
    fireEvent.click(screen.getByRole('button', { name: '批量管理' }))
    expect(screen.getByText('当前状态不可删除')).toBeTruthy()
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: '全选' }))
    expect(screen.getByRole('button', { name: '删除 (2)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '取消全选' }))
    expect((screen.getByRole('button', { name: '删除 (0)' }) as HTMLButtonElement).disabled).toBe(
      true
    )

    // Select a single deletable row, open confirm modal, then verify Escape exits confirm -> batch mode -> main modal
    fireEvent.click(screen.getByText('保存快照 · r11'))
    fireEvent.click(screen.getByRole('button', { name: '删除 (1)' }))
    expect(screen.getByText('批量删除历史快照')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByText('批量删除历史快照')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '完成' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('button', { name: '完成' })).toBeNull()
    expect(onClose).not.toHaveBeenCalled()

    // Re-enter batch mode, select-all (only 2 deletable items), confirm batch delete
    fireEvent.click(screen.getByRole('button', { name: '批量管理' }))
    // Clicking protected item in batch mode switches preview without selecting it for deletion
    fireEvent.click(screen.getByText(/当前已保存状态/))
    fireEvent.click(screen.getByRole('button', { name: '全选' }))
    fireEvent.click(screen.getByRole('button', { name: '删除 (2)' }))
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))

    await waitFor(() => {
      expect(onDeleteVersions).toHaveBeenCalledTimes(1)
      expect(onDeleteVersions.mock.calls[0]?.[0].map((v) => v.id)).toEqual([
        mergedArchived.id,
        localOnlyOld.id
      ])
    })
    await waitFor(() => {
      expect(screen.getAllByRole('option')).toHaveLength(1)
      expect((screen.getByRole('button', { name: '批量管理' }) as HTMLButtonElement).disabled).toBe(
        true
      )
    })
    expect(onDeleteVersion).not.toHaveBeenCalled()
  })

  it('falls back to sequential onDeleteVersion during batch delete when onDeleteVersions is omitted', async () => {
    let items: DiaryHistoryVersionItem[] = [
      {
        id: 'local:current',
        source: 'local',
        createdAt: '2026-10-04T12:00:00.000Z',
        sizeBytes: 120,
        summaryLabel: '当前已保存状态',
        isLatest: true
      },
      {
        id: 'local:old-1',
        source: 'local',
        createdAt: '2026-10-04T09:00:00.000Z',
        sizeBytes: 100,
        summaryLabel: '保存快照'
      }
    ]
    const onDeleteVersion = vi.fn(async (target: DiaryHistoryVersionItem) => {
      items = items.filter((v) => v.id !== target.id)
    })
    render(
      <DiaryHistoryModal
        isOpen
        selectedDate={new Date(2026, 9, 4)}
        currentContent="最新"
        onClose={vi.fn()}
        onLoadVersions={vi.fn(async () => [...items])}
        onPreviewVersion={vi.fn(async (item) => ({
          id: item.id,
          source: 'local' as const,
          createdAt: item.createdAt,
          editorContent: item.id,
          charCount: item.id.length
        }))}
        onRestoreVersion={vi.fn()}
        onDeleteVersion={onDeleteVersion}
      />
    )

    await waitFor(() => {
      expect(screen.getAllByRole('option')).toHaveLength(2)
    })
    fireEvent.click(screen.getByRole('button', { name: '批量管理' }))
    fireEvent.click(screen.getByRole('button', { name: '全选' }))
    fireEvent.click(screen.getByRole('button', { name: '删除 (1)' }))
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
    await waitFor(() => {
      expect(onDeleteVersion).toHaveBeenCalledTimes(1)
      expect(onDeleteVersion.mock.calls[0]?.[0]?.id).toBe('local:old-1')
    })
  })

  it('renders only one 当前最新版 badge on merged cloudHead + local latest and dual badges across retained versions', async () => {
    const items: DiaryHistoryVersionItem[] = [
      {
        id: 'local:current',
        source: 'local',
        sources: ['local', 'cloud'],
        localVersionId: 'local:current',
        cloudVersionId: 'cloud:doc::head~r4',
        createdAt: '2026-11-16T01:26:47.100Z',
        sizeBytes: 661,
        charCount: 243,
        summaryLabel: '当前已保存状态 · r4',
        isLatest: true,
        isCloudHead: true
      },
      {
        id: 'local:before-edit-r3',
        source: 'local',
        sources: ['local', 'cloud'],
        localVersionId: 'local:before-edit-r3',
        cloudVersionId: 'cloud:doc::ver-r3',
        createdAt: '2026-11-16T01:26:47.000Z',
        sizeBytes: 661,
        charCount: 243,
        summaryLabel: '打开编辑前快照 · r3 · desktop-54b448c6',
        isLatest: false
      },
      {
        id: 'local:cache-r2',
        source: 'local',
        sources: ['local', 'cloud'],
        localVersionId: 'local:cache-r2',
        cloudVersionId: 'cloud:doc::ver-r2',
        createdAt: '2026-11-14T05:11:59.000Z',
        sizeBytes: 663,
        summaryLabel: '云端同步快照 · r2 · desktop-54b448c6',
        isLatest: false
      },
      {
        id: 'local:cache-r1',
        source: 'local',
        sources: ['local', 'cloud'],
        localVersionId: 'local:cache-r1',
        cloudVersionId: 'cloud:doc::ver-r1',
        createdAt: '2026-11-14T05:10:52.000Z',
        sizeBytes: 663,
        summaryLabel: '云端同步快照 · r1 · desktop-54b448c6',
        isLatest: false
      }
    ]

    render(
      <DiaryHistoryModal
        isOpen
        selectedDate={new Date(2026, 10, 16)}
        currentContent="最新"
        onClose={vi.fn()}
        onLoadVersions={vi.fn(async () => items)}
        onPreviewVersion={vi.fn(async (item) => ({
          id: item.id,
          source: 'local' as const,
          createdAt: item.createdAt,
          editorContent: item.summaryLabel ?? item.id,
          charCount: item.charCount ?? 100
        }))}
        onRestoreVersion={vi.fn()}
        onDeleteVersion={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(screen.getAllByRole('option')).toHaveLength(4)
    })

    expect(screen.getAllByText('当前最新版')).toHaveLength(1)
    expect(screen.queryByText('当前云端最新版')).toBeNull()
    expect(screen.getAllByText('本地快照')).toHaveLength(4)
    expect(screen.getAllByText('云端快照')).toHaveLength(4)
  })
})
