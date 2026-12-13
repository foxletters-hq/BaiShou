// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

const mockToast = {
  showSuccess: vi.fn(),
  showError: vi.fn(),
  showWarning: vi.fn(),
  showInfo: vi.fn()
}

const mockDialog = {
  confirm: vi.fn(),
  choose: vi.fn()
}

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, fallback?: string) => (typeof fallback === 'string' ? fallback : key)
    })
  }
})

vi.mock('@baishou/ui', async () => {
  const [baseline, headingColors] = await Promise.all([
    import('@baishou/ui/desktop/DiaryEditor/diary-editor-baseline.utils'),
    import('@baishou/ui/desktop/DiaryEditor/diary-editor-heading-colors')
  ])
  return {
    ...baseline,
    ...headingColors,
    useToast: () => mockToast,
    useDialog: () => mockDialog,
    Input: ({
      inputClassName,
      fieldSize: _fieldSize,
      ...rest
    }: React.InputHTMLAttributes<HTMLInputElement> & {
      inputClassName?: string
      fieldSize?: string
    }) => <input className={inputClassName} {...rest} />,
    YearMonthPicker: ({ titlePlaceholder }: { titlePlaceholder?: string }) => (
      <button type="button">{titlePlaceholder}</button>
    ),
    SegmentedControl: ({
      options,
      onChange
    }: {
      value: string
      options: ReadonlyArray<{ value: string; label: React.ReactNode }>
      onChange: (v: string) => void
    }) => (
      <div>
        {options.map((o) => (
          <button key={o.value} type="button" onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    ),
    Switch: ({
      checked,
      onChange,
      'aria-label': ariaLabel
    }: {
      checked?: boolean
      onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void
      'aria-label'?: string
    }) => (
      <input
        type="checkbox"
        role="switch"
        aria-label={ariaLabel}
        checked={Boolean(checked)}
        onChange={onChange}
      />
    ),
    Button: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
      <button type="button" onClick={onClick}>
        {children}
      </button>
    ),
    Modal: () => null,
    HelpTooltip: () => null,
    ColorPicker: () => null,
    SettingsHelpIconButton: () => null,
    SettingsPageChrome: ({ title, children }: { title: string; children: React.ReactNode }) => (
      <div>
        <h1>{title}</h1>
        {children}
      </div>
    ),
    DEFAULT_DIARY_EDITOR_SHORTCUTS: {},
    DIARY_SHORTCUT_ACTION_IDS: [],
    findShortcutConflicts: () => ({}),
    formatShortcutChordKeys: () => [],
    isMacPlatform: () => false,
    normalizeDiaryEditorShortcuts: (v: unknown) => v ?? {}
  }
})

import { useSettingsStore } from '@baishou/store'
import { useDiaryEditorPage } from '../hooks/useDiaryEditorPage'
import { DiaryAppBar } from '../components/DiaryAppBar'
import { DiaryEditorSettingsPane } from '../../settings/components/DiaryEditorSettingsPane'

interface SimulatedDiary {
  id: number
  date: string
  content: string
  tags?: string
  weather?: string
  mood?: string
  isFavorite?: boolean
  mediaPaths?: string[]
}

function createEditorHarness(initialEntry: string) {
  const stateBox: {
    latestHook: ReturnType<typeof useDiaryEditorPage> | null
    currentPath: string
  } = {
    latestHook: null,
    currentPath: initialEntry
  }

  function Probe() {
    const editor = useDiaryEditorPage()
    const loc = useLocation()
    const path = `${loc.pathname}${loc.search}`
    React.useEffect(() => {
      stateBox.latestHook = editor
      stateBox.currentPath = path
    })
    return (
      <div>
        <div data-testid="loading">{String(editor.isLoading)}</div>
        <div data-testid="content">{editor.content}</div>
        <div data-testid="phase">{editor.savePhase}</div>
        <div data-testid="remote">{String(editor.hasRemoteUpdate)}</div>
      </div>
    )
  }

  function DiaryListStub() {
    const loc = useLocation()
    const path = `${loc.pathname}${loc.search}`
    React.useEffect(() => {
      stateBox.currentPath = path
    })
    return <div data-testid="diary-list-page">Diary List</div>
  }

  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/diary" element={<DiaryListStub />} />
        <Route path="/diary/:dateStr" element={<Probe />} />
      </Routes>
    </MemoryRouter>
  )

  return {
    getHook: () => {
      if (!stateBox.latestHook) throw new Error('Hook not mounted yet')
      return stateBox.latestHook
    },
    getPath: () => stateBox.currentPath
  }
}

describe('Desktop diary editor P0 overwrite fix & focus fragment mode', () => {
  let diskDiary: SimulatedDiary | null
  let syncListener: ((event: { type?: string; date?: string }) => void) | null
  let saveMock: ReturnType<typeof vi.fn>
  let findByDateMock: ReturnType<typeof vi.fn>
  let saveDelayMs: number

  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    diskDiary = null
    syncListener = null
    saveDelayMs = 0

    saveMock = vi.fn(async (id: number | null, payload: SimulatedDiary) => {
      if (saveDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, saveDelayMs))
      }
      if (id === null && diskDiary) {
        diskDiary = {
          ...diskDiary,
          content: `${diskDiary.content.trimEnd()}\n\n${payload.content.trimEnd()}`,
          weather: payload.weather ?? diskDiary.weather,
          mood: payload.mood ?? diskDiary.mood,
          isFavorite: payload.isFavorite ?? diskDiary.isFavorite,
          mediaPaths: payload.mediaPaths ?? diskDiary.mediaPaths
        }
        return { ...diskDiary }
      }
      if (id === null) {
        diskDiary = {
          id: 501,
          date: payload.date,
          content: payload.content,
          weather: payload.weather,
          mood: payload.mood,
          isFavorite: Boolean(payload.isFavorite),
          mediaPaths: payload.mediaPaths ?? []
        }
        return { ...diskDiary }
      }
      diskDiary = {
        id,
        date: payload.date,
        content: payload.content,
        weather: payload.weather,
        mood: payload.mood,
        isFavorite: Boolean(payload.isFavorite),
        mediaPaths: payload.mediaPaths ?? []
      }
      return { ...diskDiary }
    })

    findByDateMock = vi.fn(async () => (diskDiary ? { ...diskDiary } : null))
    ;(window as unknown as { api?: unknown }).api = {
      diary: {
        findByDate: findByDateMock,
        save: saveMock,
        getAttachmentDir: vi.fn().mockResolvedValue({ success: true, path: '/mock/attachments' }),
        onSyncEvent: vi.fn((cb: (event: { type?: string; date?: string }) => void) => {
          syncListener = cb
          return () => {
            syncListener = null
          }
        })
      },
      settings: {
        getDiaryTemplateConfig: vi.fn().mockResolvedValue({}),
        getFeatures: vi.fn().mockResolvedValue({}),
        setFeatures: vi.fn().mockResolvedValue(true)
      }
    }
  })

  afterEach(() => {
    cleanup()
  })

  it('prevents rapid concurrent double/ten saves and syncs merged full content so subsequent saves never overwrite earlier entries', async () => {
    diskDiary = {
      id: 88,
      date: '2026-12-01',
      content: '##### 09:15\n\n早上写的完整记录',
      weather: 'sunny',
      mood: 'happy',
      isFavorite: true,
      mediaPaths: ['attachment/morning.jpg']
    }
    saveDelayMs = 25

    const harness = createEditorHarness('/diary/new?date=2026-12-01')
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'))

    const fragment = '##### 23:54\n\n深夜新增记录'
    act(() => {
      harness.getHook().handleContentChange(fragment)
    })

    // 并发连按 10 次保存，只允许写盘 1 次
    await act(async () => {
      await Promise.all(Array.from({ length: 10 }, () => harness.getHook().handleSave(fragment)))
    })

    expect(saveMock).toHaveBeenCalledTimes(1)
    expect(saveMock).toHaveBeenNthCalledWith(
      1,
      null,
      expect.objectContaining({ content: fragment })
    )
    expect(diskDiary?.content).toBe(
      '##### 09:15\n\n早上写的完整记录\n\n##### 23:54\n\n深夜新增记录'
    )
    expect(diskDiary?.weather).toBe('sunny')
    expect(diskDiary?.mood).toBe('happy')
    expect(diskDiary?.isFavorite).toBe(true)
    expect(diskDiary?.mediaPaths).toEqual(['attachment/morning.jpg'])

    // 编辑器正文必须已无损同步为完整全文
    await waitFor(() => {
      expect(screen.getByTestId('content').textContent).toContain('早上写的完整记录')
      expect(screen.getByTestId('content').textContent).toContain('深夜新增记录')
    })

    // 紧接着再点第 2 次、第 3 次保存：虽然此时已带 diaryId=88，但绝不覆盖前文！
    saveDelayMs = 0
    await act(async () => {
      await harness.getHook().handleSave()
    })
    await act(async () => {
      await harness.getHook().handleSave()
    })

    expect(diskDiary?.content).toContain('早上写的完整记录')
    expect(diskDiary?.content).toContain('深夜新增记录')
    expect(diskDiary?.isFavorite).toBe(true)
  })

  it('opens clean blank page in focus fragment mode, ignores background sync banners, merges with timestamp, toasts, and auto-returns to list', async () => {
    diskDiary = {
      id: 99,
      date: '2026-12-01',
      content: '##### 08:20\n\n早间的长篇日记前文',
      weather: 'cloudy',
      mood: 'calm',
      isFavorite: true,
      mediaPaths: ['attachment/early.jpg']
    }

    const harness = createEditorHarness('/diary/new?date=2026-12-01&focus=1')
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'))

    // 不预填今天已有旧正文
    expect(screen.getByTestId('content').textContent).not.toContain('早间的长篇日记前文')
    // 后台同步事件不得把专注空白页替换成旧全文
    expect(syncListener).toBeNull()
    expect(screen.getByTestId('remote').textContent).toBe('false')

    // 模拟用户清除默认时间戳只输入纯文本片段
    act(() => {
      harness.getHook().handleContentChange('专注写下此刻的一段想法')
    })

    // 连续触发保存（包含离场动画期间的多次连点）
    await act(async () => {
      const p1 = harness.getHook().handleSave('专注写下此刻的一段想法')
      const p2 = harness.getHook().handleSave('专注写下此刻的一段想法')
      const p3 = harness.getHook().handleSave('专注写下此刻的一段想法')
      await Promise.all([p1, p2, p3])
    })

    expect(saveMock).toHaveBeenCalledTimes(1)
    expect(mockToast.showSuccess).toHaveBeenCalledWith('已合并至今日日记')
    expect(diskDiary?.content).toContain('早间的长篇日记前文')
    expect(diskDiary?.content).toMatch(/##### \d{2}:\d{2}\n\n专注写下此刻的一段想法$/)
    expect(diskDiary?.weather).toBe('cloudy')
    expect(diskDiary?.mood).toBe('calm')
    expect(diskDiary?.isFavorite).toBe(true)
    expect(diskDiary?.mediaPaths).toEqual(['attachment/early.jpg'])

    // 自动退出并返回日记列表
    await waitFor(() => {
      expect(screen.getByTestId('diary-list-page')).toBeTruthy()
      expect(harness.getPath()).toBe('/diary')
    })
  })

  it('always loads full diary and saves in-place when editing an existing diary route regardless of focus toggle', async () => {
    useSettingsStore.setState({ newDiaryFocusFragment: true })
    diskDiary = {
      id: 120,
      date: '2026-12-01',
      content: '##### 10:00\n\n第一段\n\n##### 15:00\n\n第二段',
      weather: 'sunny',
      mood: 'happy',
      isFavorite: false,
      mediaPaths: []
    }

    const harness = createEditorHarness('/diary/2026-12-01')
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'))
    expect(screen.getByTestId('content').textContent).toContain('第一段')
    expect(screen.getByTestId('content').textContent).toContain('第二段')

    const edited = '##### 10:00\n\n修改后的第一段\n\n##### 15:00\n\n第二段'
    act(() => {
      harness.getHook().handleContentChange(edited)
    })
    await act(async () => {
      await harness.getHook().handleSave(edited)
    })

    expect(saveMock).toHaveBeenCalledWith(120, expect.objectContaining({ content: edited }))
    expect(harness.getPath()).toBe('/diary/2026-12-01')
    expect(mockToast.showSuccess).toHaveBeenCalledWith('已保存')
  })

  it('switches DiaryAppBar primary CTA to blank new action when focusFragmentMode is enabled', () => {
    const onEditToday = vi.fn()
    const onAddNew = vi.fn()

    render(
      <MemoryRouter>
        <DiaryAppBar
          searchQuery=""
          onSearchChange={vi.fn()}
          selectedMonth={null}
          onMonthChange={vi.fn()}
          filterWeathers={[]}
          onFilterWeathersChange={vi.fn()}
          filterMoods={[]}
          onFilterMoodsChange={vi.fn()}
          filterFavorite={false}
          onFilterFavoriteChange={vi.fn()}
          totalCount={3}
          viewMode="grid"
          onViewModeChange={vi.fn()}
          hasTodayEntry={true}
          focusFragmentMode={true}
          onEditToday={onEditToday}
          onAddNew={onAddNew}
        />
      </MemoryRouter>
    )

    const btn = screen.getByRole('button', { name: '写日记' })
    fireEvent.click(btn)
    expect(onAddNew).toHaveBeenCalledTimes(1)
    expect(onEditToday).not.toHaveBeenCalled()
  })

  it('toggles newDiaryFocusFragment in DiaryEditorSettingsPane', () => {
    useSettingsStore.setState({ newDiaryFocusFragment: false })
    render(<DiaryEditorSettingsPane />)

    const toggle = screen.getByRole('switch', {
      name: '新建今日日记时打开独立空白片段（专注书写）'
    }) as HTMLInputElement
    expect(toggle.checked).toBe(false)

    fireEvent.click(toggle)
    expect(useSettingsStore.getState().newDiaryFocusFragment).toBe(true)
  })
})
