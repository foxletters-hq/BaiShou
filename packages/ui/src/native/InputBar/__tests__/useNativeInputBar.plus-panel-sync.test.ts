import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRef } from 'react'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockChatAttachment } from '@baishou/shared'
import type { InputBarRef } from '../input-bar.types'
import type { PickAttachmentsResult } from '../attachment-picker.util'

type AppStateName = 'active' | 'background' | 'inactive'

const {
  appStateListeners,
  keyboardListeners,
  mockAppState,
  mockKeyboard,
  mockPlatform,
  mockPickAttachmentsBySource,
  mockToast
} = vi.hoisted(() => {
  const appListeners = new Set<(state: AppStateName) => void>()
  const kbListeners = new Map<string, Set<() => void>>()
  const state = {
    currentState: 'active' as AppStateName,
    addEventListener: vi.fn((_event: string, listener: (state: AppStateName) => void) => {
      appListeners.add(listener)
      return { remove: () => appListeners.delete(listener) }
    })
  }
  const keyboard = {
    _visible: false,
    addListener: vi.fn((event: string, listener: () => void) => {
      const set = kbListeners.get(event) ?? new Set<() => void>()
      set.add(listener)
      kbListeners.set(event, set)
      return { remove: () => set.delete(listener) }
    }),
    dismiss: vi.fn(() => {
      keyboard._visible = false
    }),
    isVisible: vi.fn(() => keyboard._visible)
  }
  const platform = {
    OS: 'android' as 'android' | 'ios',
    select: <T>(spec: { ios?: T; android?: T; default?: T }) =>
      platform.OS === 'ios' ? (spec.ios ?? spec.default) : (spec.android ?? spec.default)
  }
  return {
    appStateListeners: appListeners,
    keyboardListeners: kbListeners,
    mockAppState: state,
    mockKeyboard: keyboard,
    mockPlatform: platform,
    mockPickAttachmentsBySource: vi.fn<() => Promise<PickAttachmentsResult>>(),
    mockToast: {
      showError: vi.fn(),
      showInfo: vi.fn(),
      showSuccess: vi.fn()
    }
  }
})

vi.mock('react-native', () => ({
  AppState: mockAppState,
  Keyboard: mockKeyboard,
  Platform: mockPlatform,
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 2, fontScale: 1 })
}))

vi.mock('react-native-reanimated', async () => {
  const ReactMod = await import('react')
  return {
    cancelAnimation: vi.fn(),
    Easing: { out: () => () => 0, cubic: () => 0 },
    useSharedValue: <T>(initial: T) => ReactMod.useRef({ value: initial }).current,
    withTiming: <T>(target: T, _config?: unknown, callback?: (finished?: boolean) => void) => {
      callback?.(true)
      return target
    }
  }
})

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key })
  }
})

vi.mock('../../theme', () => ({
  useNativeTheme: () => ({
    colors: {
      primary: '#000000',
      textPrimary: '#000000',
      textSecondary: '#666666',
      textTertiary: '#999999',
      bgSurface: '#ffffff'
    },
    isDark: false
  })
}))

vi.mock('../../Toast', () => ({
  useNativeToast: () => mockToast
}))

vi.mock('../InlinePromptShortcutList', () => ({
  resolveInlinePromptShortcutPanelHeight: () => 0
}))

vi.mock('../attachment-picker.util', () => ({
  pickAttachmentsBySource: (...args: unknown[]) => mockPickAttachmentsBySource(...(args as []))
}))

import { useNativeInputBar } from '../useNativeInputBar'

function emitAppState(next: AppStateName) {
  mockAppState.currentState = next
  for (const listener of [...appStateListeners]) {
    listener(next)
  }
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const SAMPLE_FILE: MockChatAttachment = {
  id: 'doc-sample-1',
  fileName: 'notes.pdf',
  filePath: 'file:///mock/notes.pdf',
  isImage: false,
  isPdf: true,
  isText: false,
  fileSize: 2048
}

describe('useNativeInputBar plus panel & button state sync across picker lifecycle', () => {
  const rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = []
  let nextRafId = 1

  function flushRaf() {
    while (rafQueue.length > 0) {
      const next = rafQueue.shift()!
      next.cb(16)
    }
  }

  beforeEach(() => {
    appStateListeners.clear()
    keyboardListeners.clear()
    rafQueue.length = 0
    nextRafId = 1
    mockPlatform.OS = 'android'
    mockAppState.currentState = 'active'
    mockKeyboard._visible = false
    vi.clearAllMocks()

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextRafId++
      rafQueue.push({ id, cb })
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      const idx = rafQueue.findIndex((item) => item.id === id)
      if (idx >= 0) rafQueue.splice(idx, 1)
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('unmounts plus panel immediately when launching picker and stays closed across Activity resume until idle re-premount', async () => {
    const plusPanelLiftSv = { value: 263 }
    const barRef = createRef<InputBarRef>()
    const pickerDeferred = createDeferred<PickAttachmentsResult>()
    mockPickAttachmentsBySource.mockReturnValueOnce(pickerDeferred.promise)

    const { result } = renderHook(() =>
      useNativeInputBar(
        {
          isLoading: false,
          onSend: vi.fn(),
          plusPanelLiftSv: plusPanelLiftSv as never
        },
        barRef
      )
    )

    // 1. 打开 + 面板
    act(() => {
      result.current.togglePlusPanel()
    })
    expect(result.current.showPlusPanel).toBe(true)
    expect(result.current.plusPanelMounted).toBe(true)
    expect(result.current.plusPanelProgress.value).toBe(1)

    // 2. 点击上传文件/相册：立刻关闭并卸载面板节点并递增重置纪元，避免 Fabric UpdatesRegistry 残留展开态 height/opacity 与 45deg 旋转
    const epochBeforePick = result.current.plusPanelResetEpoch
    let pickPromise!: Promise<void>
    act(() => {
      pickPromise = result.current.handlePickAttachmentSource('file')
    })
    expect(result.current.showPlusPanel).toBe(false)
    expect(result.current.plusPanelMounted).toBe(false)
    expect(result.current.plusPanelResetEpoch).toBe(epochBeforePick + 1)
    expect(result.current.plusPanelProgress.value).toBe(0)
    expect(plusPanelLiftSv.value).toBe(0)

    // 3. 选择器尚未返回前即使 AppState 先切回 active 并跑完帧，也不得提前重挂载面板
    act(() => {
      emitAppState('background')
      emitAppState('active')
      flushRaf()
    })
    expect(result.current.showPlusPanel).toBe(false)
    expect(result.current.plusPanelMounted).toBe(false)
    expect(result.current.plusPanelProgress.value).toBe(0)

    // 4. 文件选择完成返回：保持关闭态且不回弹，直到下一空闲周期才静默以 progress=0 重新预挂载
    await act(async () => {
      pickerDeferred.resolve({ ok: true, attachments: [SAMPLE_FILE] })
      await pickPromise
    })
    expect(result.current.attachments).toHaveLength(1)
    expect(result.current.showPlusPanel).toBe(false)
    expect(result.current.plusPanelProgress.value).toBe(0)
    expect(plusPanelLiftSv.value).toBe(0)

    act(() => {
      flushRaf()
    })
    expect(result.current.plusPanelMounted).toBe(true)
    expect(result.current.showPlusPanel).toBe(false)
    expect(result.current.plusPanelProgress.value).toBe(0)

    // 5. 返回后再次点击 + 一次即可正常展开，再点一次即可正常收起
    act(() => {
      result.current.togglePlusPanel()
    })
    expect(result.current.showPlusPanel).toBe(true)
    expect(result.current.plusPanelMounted).toBe(true)
    expect(result.current.plusPanelProgress.value).toBe(1)

    act(() => {
      result.current.togglePlusPanel()
    })
    expect(result.current.showPlusPanel).toBe(false)
    expect(result.current.plusPanelProgress.value).toBe(0)
  })

  it('cleans up mounted closed plus panel on app background and re-premounts cleanly on foreground idle', () => {
    const plusPanelLiftSv = { value: 0 }
    const barRef = createRef<InputBarRef>()
    const { result } = renderHook(() =>
      useNativeInputBar(
        {
          isLoading: false,
          onSend: vi.fn(),
          plusPanelLiftSv: plusPanelLiftSv as never
        },
        barRef
      )
    )

    act(() => {
      flushRaf()
    })
    expect(result.current.plusPanelMounted).toBe(true)
    expect(result.current.showPlusPanel).toBe(false)

    act(() => {
      emitAppState('background')
    })
    expect(result.current.plusPanelMounted).toBe(false)
    expect(result.current.plusPanelProgress.value).toBe(0)

    act(() => {
      emitAppState('active')
      flushRaf()
    })
    expect(result.current.plusPanelMounted).toBe(true)
    expect(result.current.showPlusPanel).toBe(false)
    expect(result.current.plusPanelProgress.value).toBe(0)
  })

  it('destructures stable SharedValues and keys the plus icon Animated.View with plusPanelResetEpoch', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const inputBarSrc = readFileSync(join(here, '../index.tsx'), 'utf8')
    const animatedPartsSrc = readFileSync(join(here, '../InputBarAnimatedParts.tsx'), 'utf8')
    expect(inputBarSrc).not.toContain('bar.plusPanelProgress')
    expect(inputBarSrc).not.toContain('bar.inputHeightSv')
    expect(inputBarSrc).toContain('key={bar.plusPanelResetEpoch}')
    expect(animatedPartsSrc).toContain('if (gpuSheetMode)')
    expect(animatedPartsSrc).toContain('height: Math.round(p * panelHeightSv.value)')
  })

  it('hands off keyboard lift cleanly in GPU sheet mode and resets slot height on immediate close or background', () => {
    const plusPanelLiftSv = { value: 0 }
    const onPlusPanelOpen = vi.fn(() => 236)
    const onPlusPanelSlotHeightChange = vi.fn()
    const onInputBlur = vi.fn()
    const barRef = createRef<InputBarRef>()

    const { result } = renderHook(() =>
      useNativeInputBar(
        {
          isLoading: false,
          onSend: vi.fn(),
          onInputBlur,
          plusPanelLiftSv: plusPanelLiftSv as never,
          onPlusPanelOpen,
          onPlusPanelSlotHeightChange
        },
        barRef
      )
    )

    expect(result.current.gpuSheetMode).toBe(true)

    // 1. 聚焦后点 `+`：调用 onPlusPanelOpen 接力键盘高度并同步静态槽位高度
    act(() => {
      result.current.handleInputFocus()
    })
    onPlusPanelSlotHeightChange.mockClear()
    act(() => {
      result.current.togglePlusPanel()
    })
    expect(onPlusPanelOpen).toHaveBeenCalledTimes(1)
    expect(onPlusPanelSlotHeightChange).toHaveBeenCalledWith(
      Math.ceil(result.current.plusPanelHeightSv.value)
    )
    expect(result.current.showPlusPanel).toBe(true)
    expect(result.current.plusPanelProgress.value).toBe(1)
    // 动画完成后接力起点自动清零，下次正常收起平滑归 0
    expect(result.current.plusPanelHandoffFromSv.value).toBe(0)

    // 2. 立即关闭卸载面板并归零静态槽位高度与视觉状态
    onPlusPanelSlotHeightChange.mockClear()
    act(() => {
      result.current.closePlusPanelImmediate()
    })
    expect(result.current.showPlusPanel).toBe(false)
    expect(result.current.plusPanelMounted).toBe(false)
    expect(result.current.plusPanelProgress.value).toBe(0)
    expect(result.current.plusPanelHandoffFromSv.value).toBe(0)
    expect(plusPanelLiftSv.value).toBe(0)
    expect(onPlusPanelSlotHeightChange).toHaveBeenCalledWith(0)

    // 3. 闲时预挂载后再切后台，自动清理槽位高度
    act(() => {
      flushRaf()
    })
    expect(result.current.plusPanelMounted).toBe(true)
    onPlusPanelSlotHeightChange.mockClear()
    act(() => {
      emitAppState('background')
    })
    expect(result.current.plusPanelMounted).toBe(false)
    expect(onPlusPanelSlotHeightChange).toHaveBeenCalledWith(0)
  })
})
