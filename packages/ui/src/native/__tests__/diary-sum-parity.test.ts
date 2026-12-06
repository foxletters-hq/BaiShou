import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  Platform: {
    OS: 'ios',
    Version: 0,
    select: <T>(spec: { ios?: T; default?: T }) => spec.ios ?? spec.default
  },
  StyleSheet: {
    create: <T>(styles: T): T => styles,
    hairlineWidth: 1,
    absoluteFill: {},
    absoluteFillObject: {}
  },
  View: 'View',
  Text: 'Text',
  Pressable: 'Pressable',
  Modal: 'Modal',
  ScrollView: 'ScrollView'
}))

vi.mock('lucide-react-native', () => ({
  X: 'X',
  ChevronDown: 'ChevronDown',
  CircleAlert: 'CircleAlert',
  CircleCheck: 'CircleCheck',
  Info: 'Info',
  TriangleAlert: 'TriangleAlert'
}))

vi.mock('react-native-safe-area-context', () => ({
  SafeAreaInsetsContext: { _currentValue: { top: 0, right: 0, bottom: 0, left: 0 } },
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 })
}))

vi.mock('react-native-reanimated', () => ({
  default: {
    View: 'AnimatedView'
  },
  Easing: {
    out: (fn: (v: number) => number) => fn,
    in: (fn: (v: number) => number) => fn,
    cubic: (v: number) => v
  },
  useSharedValue: (initial: number) => ({ value: initial }),
  useAnimatedStyle: (updater: () => Record<string, unknown>) => updater(),
  withTiming: (toValue: number) => toValue
}))

import {
  clampSharedMemoryLookbackMonths,
  DEFAULT_SHARED_MEMORY_LOOKBACK_MONTHS,
  parseDateStr,
  SHARED_MEMORY_LOOKBACK_MIN
} from '@baishou/shared'
import { buildActivityHeatmapColumnsAndMonths } from '../ActivityHeatmap/ActivityHeatmap'
import {
  buildPickerMonthDate,
  resolveInitialPickerViewYear
} from '../YearMonthPicker/YearMonthPickerModal'
import { YEAR_MONTH_TRIGGER_HEIGHT } from '../YearMonthPicker/year-month-picker.styles'
import { isNonCurrentMonthSelected } from '../YearMonthPicker/year-month-picker.utils'
import { composeDiaryEditorContent, countDiaryNetWords } from '@baishou/shared'
import { extractDiaryCardMeta } from '../../shared/diary-card-meta.util'
import { getCachedDiaryCardDerived } from '../DiaryCard/diary-card-cache.util'
import {
  DEFAULT_MARKDOWN_TOOLBAR_ORDER,
  MARKDOWN_TOOLBAR_TOOL_IDS,
  normalizeMarkdownToolbarOrder
} from '../MarkdownToolbar/markdown-toolbar.types'
import {
  buildDiaryHeadingColorWebViewScript,
  normalizeDiaryHeadingColors
} from '../../shared/diary-heading-colors.util'
import { buildDiaryCmThemeFromNative } from '../DiaryEditor/diary-cm-theme.util'
import { buildSharedMemoryPreviewChips } from '../../shared/shared-memory-preview.util'

const MONTH_LABELS = [
  '1月',
  '2月',
  '3月',
  '4月',
  '5月',
  '6月',
  '7月',
  '8月',
  '9月',
  '10月',
  '11月',
  '12月'
] as const

describe('ActivityHeatmap day-of-week and month alignment', () => {
  it.each([
    { year: 2023, expectedDays: 365, desc: 'Sunday-start common year' },
    { year: 2024, expectedDays: 366, desc: 'Monday-start leap year' },
    { year: 2026, expectedDays: 365, desc: 'ISO week-53 boundary year 2026' },
    { year: 2027, expectedDays: 365, desc: 'post-week-53 boundary year 2027' }
  ])(
    'aligns every date row to Sunday..Saturday (0..6) in $desc ($year)',
    ({ year, expectedDays }) => {
      const sampleDate = `${year}-06-15`
      const { columns, monthIndices } = buildActivityHeatmapColumnsAndMonths(
        [{ date: sampleDate, count: 3 }],
        year,
        MONTH_LABELS
      )

      let nonNullCount = 0
      let matchedSampleCount = 0

      for (let colIdx = 0; colIdx < columns.length; colIdx++) {
        const col = columns[colIdx]!
        expect(col).toHaveLength(7)
        for (let rowIdx = 0; rowIdx < 7; rowIdx++) {
          const cell = col[rowIdx]
          if (!cell) continue
          nonNullCount += 1
          const parsed = parseDateStr(cell.date)
          expect(parsed.getFullYear()).toBe(year)
          expect(parsed.getDay()).toBe(rowIdx)
          if (cell.date === sampleDate) {
            matchedSampleCount = cell.count
          }
        }
      }

      expect(nonNullCount).toBe(expectedDays)
      expect(matchedSampleCount).toBe(3)
      expect(monthIndices).toHaveLength(12)

      for (let m = 0; m < 12; m++) {
        const { index, label } = monthIndices[m]!
        expect(label).toBe(MONTH_LABELS[m])
        if (m > 0) {
          expect(index).toBeGreaterThanOrEqual(monthIndices[m - 1]!.index)
        }
        const firstDateStr = `${year}-${String(m + 1).padStart(2, '0')}-01`
        const firstDow = new Date(year, m, 1).getDay()
        expect(columns[index]?.[firstDow]?.date).toBe(firstDateStr)
      }
    }
  )
})

describe('YearMonthPickerModal two-pane helpers', () => {
  it('resets viewYear to selectedMonth year or current year when null', () => {
    const fallbackNow = new Date(2026, 10, 15)
    expect(resolveInitialPickerViewYear(new Date(2024, 2, 1), fallbackNow)).toBe(2024)
    expect(resolveInitialPickerViewYear(null, fallbackNow)).toBe(2026)
  })

  it('builds local first-of-month Date for 1-based month selection', () => {
    const picked = buildPickerMonthDate(2025, 8)
    expect(picked.getFullYear()).toBe(2025)
    expect(picked.getMonth()).toBe(7)
    expect(picked.getDate()).toBe(1)
  })

  it('uses 36px trigger height and eliminates murky bgSurfaceHighest fills in YearMonthPickerModal', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const modalSrc = readFileSync(join(here, '../YearMonthPicker/YearMonthPickerModal.tsx'), 'utf8')
    const triggerSrc = readFileSync(join(here, '../YearMonthPicker/YearMonthPicker.tsx'), 'utf8')
    expect(YEAR_MONTH_TRIGGER_HEIGHT).toBe(36)
    expect(modalSrc).not.toContain('bgSurfaceHighest')
    expect(triggerSrc).toContain('ChevronDown')
    expect(triggerSrc).toContain('isNonCurrentMonthSelected(selectedMonth)')
  })

  it('does not highlight YearMonthPicker trigger when current month or null is selected', () => {
    const now = new Date(2026, 10, 29)
    expect(isNonCurrentMonthSelected(null, now)).toBe(false)
    expect(isNonCurrentMonthSelected(new Date(2026, 10, 1), now)).toBe(false)
    expect(isNonCurrentMonthSelected(new Date(2026, 9, 1), now)).toBe(true)
    expect(isNonCurrentMonthSelected(new Date(2025, 10, 1), now)).toBe(true)
  })
})

describe('extractDiaryCardMeta net word count & media counts', () => {
  it('strips frontmatter, timestamp headings, dedicated tag lines, URLs, and counts media', () => {
    const markdown = [
      '---',
      'date: 2026-05-12',
      'weather: sunny',
      '---',
      '#日常 #旅行',
      '##### 09:20',
      '今天早上去了公园散步，walked 2 miles.',
      '![清晨风景](Attachments/park.jpg)',
      '[录音备忘](Attachments/memo.m4a)',
      '[外部参考](https://example.com/article)',
      '##### 21:05',
      '```md',
      '![代码块内示例图不计入媒体](Attachments/ignored.png)',
      'const note = 123',
      '```'
    ].join('\n')

    const meta = extractDiaryCardMeta({ content: markdown })
    expect(meta.timeSlots).toEqual(['09:20', '21:05'])
    expect(meta.imageCount).toBe(1)
    expect(meta.attachmentCount).toBe(1)
    expect(meta.totalMediaCount).toBe(2)
    // "今天早上去了公园散步"(10) + "walked","2","miles"(3) + "录音备忘"(4) + "外部参考"(4) + "const","note","123"(3) = 24
    expect(meta.wordCount).toBe(24)
  })

  it('guarantees 100% exact wordCount parity on >2000-word diary between DiaryCard and mobile/desktop DiaryEditor', () => {
    const body = [
      '###### 00:53 - 凌晨架构复盘与多端字数验证',
      '#黄仁勋 #爸爸',
      '',
      ...Array.from(
        { length: 52 },
        (_, i) =>
          `第 ${i + 1} 段：深入复盘 Swarm 多代理编排、v2.0.0 构建门禁、16KB 页对齐与 \`Stripe\` 幂等对账机制，确保跨端状态读取完全一致。`
      ),
      '',
      '![清晨白板架构图](Attachments/2026-12-01_1.webp)',
      '###### 23:10',
      '睡前收尾记录：长文后半截超过一千二百字符后的时间段与图片 ![晚间截图](Attachments/2026-12-01_2.png) 均完整统计。'
    ].join('\n')

    const rawFileWithFrontmatter = [
      '---',
      'id: 1733011200000',
      'date: 2026-12-01',
      'weather: sunny',
      'mood: Happy',
      'tags: [黄仁勋, 爸爸]',
      '---',
      '',
      body
    ].join('\n')

    const truncatedPreview = body.slice(0, 1200)
    const cardDerived = getCachedDiaryCardDerived({
      id: 101,
      contentSnippet: truncatedPreview,
      fullContent: body,
      hasMedia: true
    })
    const cardFromRaw = extractDiaryCardMeta({ content: rawFileWithFrontmatter, hasMedia: true })
    const editorComposed = composeDiaryEditorContent(body, ['黄仁勋', '爸爸'])
    const editorTopBarCount = countDiaryNetWords(editorComposed)

    expect(cardDerived.meta.wordCount).toBeGreaterThan(2000)
    expect(cardDerived.meta.timeSlots).toEqual(['00:53', '23:10'])
    expect(cardDerived.meta.imageCount).toBe(2)
    expect(cardDerived.meta.wordCount).toBe(cardFromRaw.wordCount)
    expect(cardDerived.meta.wordCount).toBe(editorTopBarCount)
  })
})

describe('MarkdownToolbar 22-tool normalization & H1-H6 heading colors', () => {
  it('places image immediately after timestamp and before hash in the default 22-tool order', () => {
    const expectedDefaultOrder = [
      'timestamp',
      'image',
      'hash',
      'undo',
      'redo',
      'h1',
      'h2',
      'h3',
      'h5',
      'h6',
      'bold',
      'italic',
      'strikethrough',
      'code',
      'link',
      'list',
      'orderedList',
      'todoList',
      'quote',
      'codeBlock',
      'table',
      'hr'
    ]
    expect(MARKDOWN_TOOLBAR_TOOL_IDS).toEqual(expectedDefaultOrder)
    expect(DEFAULT_MARKDOWN_TOOLBAR_ORDER).toEqual(expectedDefaultOrder)
    expect(normalizeMarkdownToolbarOrder(null)).toEqual(expectedDefaultOrder)
  })

  it('preserves user custom order while appending all 10 newly added tools and stripping legacy ids', () => {
    const legacySaved = ['bold', 'divider_1', 'italic', 'readAloud', 'h5', 'image']
    const normalized = normalizeMarkdownToolbarOrder(legacySaved)

    expect(normalized.slice(0, 4)).toEqual(['bold', 'italic', 'h5', 'image'])
    expect(normalized).toHaveLength(MARKDOWN_TOOLBAR_TOOL_IDS.length)
    for (const requiredTool of [
      'timestamp',
      'h1',
      'h2',
      'h3',
      'orderedList',
      'todoList',
      'codeBlock',
      'link',
      'table',
      'hr'
    ] as const) {
      expect(normalized).toContain(requiredTool)
    }
    expect(normalizeMarkdownToolbarOrder(null)).toEqual(DEFAULT_MARKDOWN_TOOLBAR_ORDER)
  })

  it('normalizes H1-H6 hex colors, builds WebView CSS variable script, and attaches to CM theme', () => {
    const normalized = normalizeDiaryHeadingColors({
      h1: '#ABC',
      h2: ' #2563EB ',
      h3: 'not-a-color',
      h5: '#0d9488'
    })
    expect(normalized).toEqual({
      h1: '#aabbcc',
      h2: '#2563eb',
      h5: '#0d9488'
    })

    const script = buildDiaryHeadingColorWebViewScript(normalized)
    expect(script).toContain('setProperty("--diary-h1-color","#aabbcc")')
    expect(script).toContain('setProperty("--diary-h2-color","#2563eb")')
    expect(script).toContain('removeProperty("--diary-h3-color")')
    expect(script).toContain('setProperty("--diary-h5-color","#0d9488")')

    const cmTheme = buildDiaryCmThemeFromNative(
      false,
      {
        textPrimary: '#111111',
        textSecondary: '#555555',
        textTertiary: '#888888',
        textOnPrimary: '#ffffff',
        bgSurface: '#ffffff',
        bgSurfaceHigh: '#f5f5f5',
        bgSurfaceRaised: '#fafafa',
        borderSubtle: '#e5e5e5',
        borderMuted: '#eeeeee',
        borderControl: '#cccccc',
        borderStrong: '#999999',
        primary: '#2563eb',
        primaryRgb: '37, 99, 235',
        error: '#dc2626',
        accentBlue: '#2563eb',
        accentGreen: '#16a34a',
        warning: '#d97706',
        accentPurple: '#7c3aed'
      } as never,
      1,
      normalized
    )
    expect(cmTheme.headingColors).toEqual(normalized)
  })
})

describe('SharedMemory lookback clamp & details breakdown', () => {
  it('clamps invalid/non-positive lookback months, rounds decimals, and builds non-zero category chips', () => {
    expect(clampSharedMemoryLookbackMonths(0)).toBe(SHARED_MEMORY_LOOKBACK_MIN)
    expect(clampSharedMemoryLookbackMonths(-5)).toBe(SHARED_MEMORY_LOOKBACK_MIN)
    expect(clampSharedMemoryLookbackMonths(4.6)).toBe(5)
    expect(clampSharedMemoryLookbackMonths(999)).toBe(999)
    expect(clampSharedMemoryLookbackMonths(Number.NaN)).toBe(DEFAULT_SHARED_MEMORY_LOOKBACK_MONTHS)

    const chips = buildSharedMemoryPreviewChips(
      {
        lookbackMonths: 6,
        diary: 12,
        weekly: 3,
        monthly: 1,
        quarterly: 0,
        yearly: 0,
        total: 16,
        estimatedChars: 8400,
        estimatedTokens: 4200
      },
      (_k, fallback) => fallback
    )
    expect(chips).toEqual([
      { key: 'diary', label: '日记', count: 12 },
      { key: 'monthly', label: '月总结', count: 1 },
      { key: 'weekly', label: '周总结', count: 3 }
    ])
  })
})
