import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  Platform: { select: (obj: Record<string, unknown>) => obj.default ?? {} },
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: {
    create: <T extends Record<string, unknown>>(s: T) => s,
    hairlineWidth: 1,
    absoluteFill: {}
  },
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  View: 'View',
  useWindowDimensions: () => ({ width: 390, height: 844 })
}))

vi.mock('lucide-react-native', () => ({
  Check: 'Check',
  X: 'X'
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_k: string, d?: string) => d ?? _k })
}))

vi.mock('../../FloatingModal', () => ({
  FloatingModal: 'FloatingModal'
}))

vi.mock('../../theme', () => ({
  scrollIndicatorStyle: () => 'default',
  useNativeTheme: () => ({ colors: {}, isDark: false })
}))

import { buildAttachmentFilterOptions } from '../AttachmentFilterSheet'

const here = dirname(fileURLToPath(import.meta.url))
const readLocal = (name: string) => readFileSync(join(here, '..', name), 'utf8')
const readNative = (relPath: string) => readFileSync(join(here, '..', '..', relPath), 'utf8')

const mockT = (_key: string, defaultValue?: string) => defaultValue ?? _key

describe('Native AttachmentManagementView modal, large-font wrap & dual pagination', () => {
  it('builds year, month, and orphan filter options with accurate active flags', () => {
    const yearOpts = buildAttachmentFilterOptions({
      mode: 'year',
      availableYears: ['2026', '2025'],
      diaryYear: '2026',
      diaryMonth: 'all',
      diaryOrphanOnly: false,
      t: mockT
    })
    expect(yearOpts).toEqual([
      { value: 'all', label: '全部年份', active: false },
      { value: '2026', label: '2026年', active: true },
      { value: '2025', label: '2025年', active: false }
    ])

    const monthOpts = buildAttachmentFilterOptions({
      mode: 'month',
      availableYears: [],
      diaryYear: 'all',
      diaryMonth: '05',
      diaryOrphanOnly: false,
      t: mockT
    })
    expect(monthOpts).toHaveLength(13)
    expect(monthOpts[0]).toEqual({ value: 'all', label: '全部月份', active: false })
    expect(monthOpts[5]).toEqual({ value: '05', label: '05月', active: true })

    const orphanOpts = buildAttachmentFilterOptions({
      mode: 'orphan',
      availableYears: [],
      diaryYear: 'all',
      diaryMonth: 'all',
      diaryOrphanOnly: true,
      t: mockT
    })
    expect(orphanOpts).toEqual([
      { value: 'all', label: '全部筛选', active: false },
      { value: 'orphan', label: '孤立附件', active: true }
    ])
  })

  it('renders AttachmentFilterSheet and PageSizeSelector as centered FloatingModals with radius.modal', () => {
    const filterSrc = readLocal('AttachmentFilterSheet.tsx')
    expect(filterSrc).toContain('<FloatingModal')
    expect(filterSrc).toContain('sharedTokens.radius.modal')
    expect(filterSrc).toContain('paddingRight: sharedTokens.spacing.mdTight')
    expect(filterSrc).toContain('colors.primaryLight')
    expect(filterSrc).toContain('<Check')
    expect(filterSrc).toContain("t('common.close'")
    expect(filterSrc).not.toContain("justifyContent: 'flex-end'")
    expect(filterSrc).not.toContain('borderTopLeftRadius')

    const pageSizeSrc = readNative('PageSizeSelector/PageSizeSelector.tsx')
    const pageSizeStylesSrc = readNative('PageSizeSelector/page-size-selector.styles.ts')
    expect(pageSizeSrc).toContain('<FloatingModal')
    expect(pageSizeSrc).not.toContain("justifyContent: 'flex-end'")
    expect(pageSizeStylesSrc).toContain('sharedTokens.radius.modal')
    expect(pageSizeStylesSrc).toContain('minHeight: mobileControlTokens.compactHeight')
  })

  it('wraps filter chips under large font scale without truncating to ellipsis', () => {
    const stylesSrc = readLocal('attachment-management.styles.ts')
    const diaryPaneSrc = readLocal('DiaryAttachmentPane.tsx')
    const overviewSrc = readLocal('OverviewCard.tsx')

    const filterRowBlock = stylesSrc.match(/filterRow:\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(filterRowBlock).toContain("flexDirection: 'row'")
    expect(filterRowBlock).toContain("flexWrap: 'wrap'")

    const filterChipBlock = stylesSrc.match(/filterChip:\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(filterChipBlock).not.toContain('flex: 1')
    expect(filterChipBlock).not.toContain('minWidth: 0')
    expect(filterChipBlock).toContain('minHeight: mobileControlTokens.compactHeight')

    // Filter chip labels must never truncate short text into "全部..."
    expect(diaryPaneSrc).not.toContain('numberOfLines={1}')
    expect(diaryPaneSrc).not.toContain('ellipsizeMode="tail"')

    // OverviewCard values scale cleanly on narrow/large-font screens
    expect(overviewSrc).toContain('adjustsFontSizeToFit')
  })

  it('renders top and bottom pagination bars with always-visible page buttons across all 3 panes', () => {
    const diaryPaneSrc = readLocal('DiaryAttachmentPane.tsx')
    const sessionPaneSrc = readLocal('SessionAttachmentPane.tsx')
    const emojiPaneSrc = readLocal('EmojiAttachmentPane.tsx')
    const paginationSrc = readLocal('AttachmentPaginationBar.tsx')
    const diaryGridSrc = readLocal('DiaryAttachmentGrid.tsx')
    const emojiGridSrc = readLocal('EmojiAttachmentGrid.tsx')

    // Pagination bar always renders both PageSizeSelector and Pagination (even when total <= 1)
    expect(paginationSrc).toContain('<PageSizeSelector')
    expect(paginationSrc).toContain('<Pagination')
    expect(paginationSrc).toContain('Math.max(1, total)')
    expect(paginationSrc).not.toContain('total > 1 ?')
    expect(paginationSrc).not.toContain('total <= 1')

    // Action rows do not duplicate standalone PageSizeSelector
    expect(diaryPaneSrc).not.toContain('<PageSizeSelector')
    expect(sessionPaneSrc).not.toContain('<PageSizeSelector')
    expect(emojiPaneSrc).not.toContain('<PageSizeSelector')

    // All three panes render both placement="top" and placement="bottom" pagination bars when items exist
    expect(diaryGridSrc).toContain('placement="top"')
    expect(diaryGridSrc).toContain('placement="bottom"')
    expect(sessionPaneSrc).toContain('displayList.length > 0')
    expect(sessionPaneSrc).toContain('placement="top"')
    expect(sessionPaneSrc).toContain('placement="bottom"')
    expect(emojiGridSrc).toContain('placement="top"')
    expect(emojiGridSrc).toContain('placement="bottom"')
  })
})
