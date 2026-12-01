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
  mockToast,
  mockWithTiming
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
    },
    mockWithTiming: vi.fn(<T>(target: T) => target)
  }
})

vi.mock('react-native', () => ({
  AppState: mockAppState,
  Keyboard: mockKeyboard,
  Platform: mockPlatform,
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 2, fontScale: 1 })
}))

vi.mock('react-native-reanimated', () => ({
  cancelAnimation: vi.fn(),
  Easing: { out: () => () => 0, cubic: () => 0 },
  useSharedValue: <T>(initial: T) => ({ value: initial }),
  withTiming: (...args: [unknown, ...unknown[]]) => mockWithTiming(args[0])
}))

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
  for (const listener of [...appStateListeners]) listener(next)
}

function emitKeyboardEvent(event: string) {
  if (event === 'keyboardDidHide') mockKeyboard._visible = false
  if (event === 'keyboardDidShow') mockKeyboard._visible = true
  for (const listener of [...(keyboardListeners.get(event) ?? [])]) listener()
}

function createFakeNativeInput(callbacks: { onFocus?: () => void; onBlur?: () => void }) {
  let focused = false
  return {
    isFocused: vi.fn(() => focused),
    focus: vi.fn(() => {
      if (focused) return
      focused = true
      callbacks.onFocus?.()
    }),
    blur: vi.fn(() => {
      if (!focused) return
      focused = false
      callbacks.onBlur?.()
    })
  }
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const SAMPLE_IMAGE: MockChatAttachment = {
  id: 'img-sample-flash-1',
  fileName: 'photo-sample.jpg',
  filePath: 'file:///mock/photo-sample.jpg',
  isImage: true,
  isPdf: false,
  isText: false,
  fileSize: 12345
}

describe('useNativeInputBar flash-to-bottom focus/blur guards', () => {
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

  it('never blurs or fires onInputBlur when tapping capsule right after focus while keyboard is still opening, and suppresses parent blur during internal refocus retry', () => {
    const onInputFocus = vi.fn()
    const onInputBlur = vi.fn()
    const barRef = createRef<InputBarRef>()
    let nowMs = 10_000
    const dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(() => nowMs)

    try {
      const { result } = renderHook(() =>
        useNativeInputBar(
          {
            isLoading: false,
            onSend: vi.fn(),
            onInputFocus,
            onInputBlur
          },
          barRef
        )
      )

      const fakeInput = createFakeNativeInput({
        onFocus: () => result.current.handleInputFocus(),
        onBlur: () => result.current.handleInputBlur()
      })
      result.current.inputRef.current = fakeInput

      act(() => {
        fakeInput.focus()
      })
      expect(result.current.isFocused).toBe(true)

      nowMs += 50
      fakeInput.blur.mockClear()
      fakeInput.focus.mockClear()
      onInputBlur.mockClear()
      act(() => {
        result.current.focusComposerInput()
        flushRaf()
      })
      expect(fakeInput.blur).not.toHaveBeenCalled()
      expect(fakeInput.focus).not.toHaveBeenCalled()
      expect(onInputBlur).not.toHaveBeenCalled()
      expect(result.current.isFocused).toBe(true)

      nowMs += 1_000
      fakeInput.blur.mockClear()
      fakeInput.focus.mockClear()
      onInputBlur.mockClear()
      act(() => {
        result.current.focusComposerInput()
      })
      expect(fakeInput.blur).toHaveBeenCalledTimes(1)
      expect(onInputBlur).not.toHaveBeenCalled()

      act(() => {
        flushRaf()
      })
      expect(fakeInput.focus).toHaveBeenCalledTimes(1)
      expect(onInputBlur).not.toHaveBeenCalled()
      expect(result.current.isFocused).toBe(true)
    } finally {
      dateNowSpy.mockRestore()
    }
  })

  it('shields freshly restored focus after album picker return from trailing Android keyboardDidHide/active bounce, then still blurs cleanly after keyboardDidShow', async () => {
    const onInputFocus = vi.fn()
    const onInputBlur = vi.fn()
    const barRef = createRef<InputBarRef>()
    const pickerDeferred = createDeferred<PickAttachmentsResult>()
    mockPickAttachmentsBySource.mockReturnValueOnce(pickerDeferred.promise)

    const { result } = renderHook(() =>
      useNativeInputBar(
        {
          isLoading: false,
          onSend: vi.fn(),
          onInputFocus,
          onInputBlur
        },
        barRef
      )
    )

    const fakeInput = createFakeNativeInput({
      onFocus: () => result.current.handleInputFocus(),
      onBlur: () => result.current.handleInputBlur()
    })
    result.current.inputRef.current = fakeInput

    act(() => {
      fakeInput.focus()
      result.current.togglePlusPanel()
    })

    let pickPromise!: Promise<void>
    act(() => {
      pickPromise = result.current.handlePickAttachmentSource('album')
      emitAppState('background')
      emitAppState('active')
    })

    await act(async () => {
      pickerDeferred.resolve({ ok: true, attachments: [SAMPLE_IMAGE] })
      await pickPromise
      flushRaf()
    })
    expect(result.current.isFocused).toBe(true)

    fakeInput.blur.mockClear()
    onInputBlur.mockClear()
    act(() => {
      emitKeyboardEvent('keyboardDidHide')
      emitAppState('active')
    })
    expect(fakeInput.blur).not.toHaveBeenCalled()
    expect(onInputBlur).not.toHaveBeenCalled()
    expect(result.current.isFocused).toBe(true)

    act(() => {
      emitKeyboardEvent('keyboardDidShow')
    })
    act(() => {
      emitKeyboardEvent('keyboardDidHide')
    })
    expect(fakeInput.blur).toHaveBeenCalledTimes(1)
    expect(onInputBlur).toHaveBeenCalled()
    expect(result.current.isFocused).toBe(false)
  })

  it('does not spuriously blur focused input when handleSend is blocked by isLoading without allowSendWhileLoading', async () => {
    const onInputBlur = vi.fn()
    const onSend = vi.fn()
    const barRef = createRef<InputBarRef>()

    const { result } = renderHook(() =>
      useNativeInputBar(
        {
          isLoading: true,
          allowSendWhileLoading: false,
          onSend,
          onInputBlur
        },
        barRef
      )
    )

    const fakeInput = createFakeNativeInput({
      onFocus: () => result.current.handleInputFocus(),
      onBlur: () => result.current.handleInputBlur()
    })
    result.current.inputRef.current = fakeInput

    act(() => {
      fakeInput.focus()
      result.current.handleChangeText('hello')
    })
    fakeInput.blur.mockClear()
    onInputBlur.mockClear()

    await act(async () => {
      await result.current.handleSend()
    })
    expect(fakeInput.blur).not.toHaveBeenCalled()
    expect(onInputBlur).not.toHaveBeenCalled()
    expect(onSend).not.toHaveBeenCalled()
  })

  it('skips redundant height withTiming animation when focus/blur does not change composer height', () => {
    const barRef = createRef<InputBarRef>()
    const { result } = renderHook(() =>
      useNativeInputBar(
        {
          isLoading: false,
          onSend: vi.fn()
        },
        barRef
      )
    )

    mockWithTiming.mockClear()
    act(() => {
      result.current.handleInputFocus()
    })
    act(() => {
      result.current.handleInputBlur()
    })
    expect(mockWithTiming).not.toHaveBeenCalled()
  })

  it('keeps expand toggle visible for multiline drafts after blur and allows expanding/collapsing while unfocused', () => {
    const barRef = createRef<InputBarRef>()
    const { result } = renderHook(() =>
      useNativeInputBar(
        {
          isLoading: false,
          onSend: vi.fn()
        },
        barRef
      )
    )

    // 单行短文本不展示缩放按钮
    act(() => {
      result.current.handleChangeText('单行短文本')
    })
    expect(result.current.showExpandToggle).toBe(false)

    // 聚焦并输入多行文本后展示缩放按钮
    act(() => {
      result.current.handleInputFocus()
      result.current.handleChangeText('第一行内容\n第二行内容\n第三行内容')
    })
    expect(result.current.showExpandToggle).toBe(true)

    // 键盘收起/失焦后缩放按钮仍常态保留，不闪隐
    act(() => {
      result.current.handleInputBlur()
      emitKeyboardEvent('keyboardDidHide')
    })
    expect(result.current.isFocused).toBe(false)
    expect(result.current.showExpandToggle).toBe(true)

    // 在未聚焦态点击缩放按钮可正常展开（不被未聚焦 84px 上限锁死），且若 `+` 面板展开会自动收起
    act(() => {
      result.current.togglePlusPanel()
    })
    expect(result.current.showPlusPanel).toBe(true)
    const collapsedHeight = result.current.inputHeight
    act(() => {
      result.current.toggleExpand()
    })
    expect(result.current.isExpanded).toBe(true)
    expect(result.current.showPlusPanel).toBe(false)
    expect(result.current.inputHeight).toBeGreaterThan(collapsedHeight)
    expect(result.current.inputHeight).toBeGreaterThanOrEqual(128)

    // 再次点击缩放按钮平滑收起回原高度，按钮继续常态保留
    act(() => {
      result.current.toggleExpand()
    })
    expect(result.current.isExpanded).toBe(false)
    expect(result.current.inputHeight).toBe(collapsedHeight)
    expect(result.current.showExpandToggle).toBe(true)
  })
})
