import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@baishou/ui/native', () => ({
  PageSizeSelector: () => null,
  Pagination: () => null,
  ShimmerLoadingText: () => null,
  StoragePermissionPrompt: () => null,
  useNativeTheme: () => ({ colors: {} })
}))

vi.mock('lucide-react-native', () => ({
  FolderOpen: () => null,
  FolderX: () => null,
  Edit3: () => null
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn()
  }
}))

import { shouldShowDiaryListStatusView } from '../DiaryListStates'

const componentsDir = dirname(fileURLToPath(import.meta.url))
const diaryListSrc = readFileSync(join(componentsDir, '..', 'DiaryList.tsx'), 'utf8')
const diaryListStatesSrc = readFileSync(join(componentsDir, '..', 'DiaryListStates.tsx'), 'utf8')
const diaryEditorScreenSrc = readFileSync(
  join(componentsDir, '..', '..', 'DiaryEditorScreen.tsx'),
  'utf8'
)

describe('shouldShowDiaryListStatusView & DiaryList JSX usage', () => {
  it('returns false when entries exist and no blocking status applies', () => {
    expect(
      shouldShowDiaryListStatusView({
        entriesCount: 3,
        totalCount: 10,
        loading: false
      })
    ).toBe(false)
  })

  it('returns true for empty list, initial loading, vaultSwitching, storagePending, and storagePermission', () => {
    expect(
      shouldShowDiaryListStatusView({
        entriesCount: 0,
        totalCount: 0,
        loading: false
      })
    ).toBe(true)

    expect(
      shouldShowDiaryListStatusView({
        entriesCount: 0,
        totalCount: 5,
        loading: true
      })
    ).toBe(true)

    expect(
      shouldShowDiaryListStatusView({
        entriesCount: 3,
        totalCount: 5,
        loading: true
      })
    ).toBe(false)

    expect(
      shouldShowDiaryListStatusView({
        entriesCount: 3,
        totalCount: 5,
        loading: false,
        vaultSwitching: true
      })
    ).toBe(true)

    expect(
      shouldShowDiaryListStatusView({
        entriesCount: 0,
        totalCount: 5,
        loading: false,
        storagePending: true
      })
    ).toBe(true)

    expect(
      shouldShowDiaryListStatusView({
        entriesCount: 3,
        totalCount: 5,
        loading: false,
        showStoragePermission: true,
        onRequestStoragePermission: vi.fn()
      })
    ).toBe(true)

    // 冷启动或切仓后台扫描期间：即便列表首查已完成（loading=false）且暂时 0 条，仍必须展示索引动画而非“暂无日记”
    expect(
      shouldShowDiaryListStatusView({
        entriesCount: 0,
        totalCount: 0,
        loading: false,
        storageIndexing: true
      })
    ).toBe(true)

    // 已有日记可展示时，后台索引不应遮挡列表
    expect(
      shouldShowDiaryListStatusView({
        entriesCount: 3,
        totalCount: 3,
        loading: false,
        storageIndexing: true
      })
    ).toBe(false)
  })

  it('renders DiaryListStatusView via JSX in DiaryList instead of calling it directly as a function', () => {
    expect(diaryListSrc).toContain('<DiaryListStatusView')
    expect(diaryListSrc).not.toMatch(/\bDiaryListStatusView\s*\(/)
  })

  it('uses centered ShimmerLoadingText for diary list, diary editor loading, and indexing recovery states', () => {
    expect(diaryListStatesSrc).toContain('<ShimmerLoadingText')
    expect(diaryListStatesSrc).toContain("t('diary.loading_diary'")
    expect(diaryListStatesSrc).toContain("label={t('storage.indexing_title'")
    expect(diaryEditorScreenSrc).toContain('<ShimmerLoadingText')
    expect(diaryEditorScreenSrc).toContain("t('diary.loading_diary'")
    expect(diaryEditorScreenSrc).toContain('useState(true)')

    const summaryScreenSrc = readFileSync(
      join(componentsDir, '..', '..', '..', 'SummaryScreen', 'SummaryScreen.tsx'),
      'utf8'
    )
    expect(summaryScreenSrc).toContain('<ShimmerLoadingText')
    expect(summaryScreenSrc).toContain("label={t('storage.indexing_title'")
    expect(summaryScreenSrc).not.toContain('<ActivityIndicator')
  })
})
