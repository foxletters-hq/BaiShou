import { createRef } from 'react'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InputBarRef } from '../input-bar.types'
import type { PickAttachmentsResult } from '../attachment-picker.util'
import {
  createDeferred,
  createFakeNativeInput,
  SAMPLE_IMAGE
} from './useNativeInputBar.test-helpers'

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

vi.mock('react-native-reanimated', () => ({
  cancelAnimation: vi.fn(),
  Easing: { out: () => () => 0, cubic: () => 0 },
  useSharedValue: <T>(initial: T) => ({ value: initial }),
  withTiming: <T>(target: T) => target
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
  for (const listener of [...appStateListeners]) {
    listener(next)
  }
}

function emitKeyboardEvent(event: string) {
  if (event === 'keyboardDidHide') {
    mockKeyboard._visible = false
  }
  for (const listener of [...(keyboardListeners.get(event) ?? [])]) {
    listener()
  }
}

describe('useNativeInputBar focus management & album picker return lifecycle', () => {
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

  it('restores focus after picking an image when composer was focused before opening + panel (AppState active already)', async () => {
    const onInputFocus = vi.fn()
    const onInputBlur = vi.fn()
    const plusPanelLiftSv = { value: 0 }
    const barRef = createRef<InputBarRef>()
    const pickerDeferred = createDeferred<PickAttachmentsResult>()
    mockPickAttachmentsBySource.mockReturnValueOnce(pickerDeferred.promise)

    const { result } = renderHook(() =>
      useNativeInputBar(
        {
          isLoading: false,
          onSend: vi.fn(),
          onInputFocus,
          onInputBlur,
          plusPanelLiftSv: plusPanelLiftSv as never
        },
        barRef
      )
    )

    const fakeInput = createFakeNativeInput({
      onFocus: () => result.current.handleInputFocus(),
      onBlur: () => result.current.handleInputBlur()
    })
    result.current.inputRef.current = fakeInput

    // 1. 用户先点击输入框聚焦
    act(() => {
      fakeInput.focus()
    })
    expect(result.current.isFocused).toBe(true)
    expect(barRef.current?.isFocused?.()).toBe(true)

    // 2. 点击 + 面板：收起键盘并记住展开前曾聚焦
    act(() => {
      result.current.togglePlusPanel()
    })
    expect(result.current.showPlusPanel).toBe(true)
    expect(result.current.isFocused).toBe(false)
    expect(onInputBlur).toHaveBeenCalled()

    // 3. 点击相册：立即关闭 + 面板、收起键盘并进入选图
    let pickPromise!: Promise<void>
    act(() => {
      pickPromise = result.current.handlePickAttachmentSource('album')
    })
    expect(result.current.showPlusPanel).toBe(false)
    expect(plusPanelLiftSv.value).toBe(0)

    // 模拟 Android 切去系统相册再回前台（AppState active 先于 onActivityResult 到达）
    act(() => {
      emitAppState('background')
      emitAppState('active')
    })

    // 4. 选图成功返回
    fakeInput.focus.mockClear()
    await act(async () => {
      pickerDeferred.resolve({ ok: true, attachments: [SAMPLE_IMAGE] })
      await pickPromise
    })
    expect(result.current.attachments).toHaveLength(1)
    expect(result.current.attachments[0]?.fileName).toBe('photo-1.jpg')

    // 下一帧自动恢复焦点
    act(() => {
      flushRaf()
    })
    expect(fakeInput.focus).toHaveBeenCalledTimes(1)
    expect(result.current.isFocused).toBe(true)
  })

  it('waits for AppState active without blurring when Android onActivityResult resolves before AppState active', async () => {
    const onInputFocus = vi.fn()
    const onInputBlur = vi.fn()
    const plusPanelLiftSv = { value: 280 }
    const barRef = createRef<InputBarRef>()
    const pickerDeferred = createDeferred<PickAttachmentsResult>()
    mockPickAttachmentsBySource.mockReturnValueOnce(pickerDeferred.promise)

    const { result } = renderHook(() =>
      useNativeInputBar(
        {
          isLoading: false,
          onSend: vi.fn(),
          onInputFocus,
          onInputBlur,
          plusPanelLiftSv: plusPanelLiftSv as never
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
    act(() => {
      result.current.togglePlusPanel()
    })

    let pickPromise!: Promise<void>
    act(() => {
      pickPromise = result.current.handlePickAttachmentSource('album')
      emitAppState('background')
    })

    // Android 常见竞态：onActivityResult 在 AppState 仍为 background 时先 resolve
    fakeInput.focus.mockClear()
    fakeInput.blur.mockClear()
    await act(async () => {
      pickerDeferred.resolve({ ok: true, attachments: [SAMPLE_IMAGE] })
      await pickPromise
      flushRaf()
    })
    // 仍在 background 时不急于聚焦
    expect(fakeInput.focus).not.toHaveBeenCalled()

    // AppState 真正回到 active：不得反向 blur，下一帧顺利恢复焦点
    act(() => {
      emitAppState('active')
      flushRaf()
    })
    expect(fakeInput.blur).not.toHaveBeenCalled()
    expect(fakeInput.focus).toHaveBeenCalledTimes(1)
    expect(result.current.isFocused).toBe(true)
    expect(plusPanelLiftSv.value).toBe(0)
  })

  it('resets cleanly without lifting or hanging focus when album selection is canceled or permission is denied', async () => {
    const onInputBlur = vi.fn()
    const plusPanelLiftSv = { value: 280 }
    const barRef = createRef<InputBarRef>()

    mockPickAttachmentsBySource
      .mockResolvedValueOnce({ ok: false, reason: 'canceled' })
      .mockResolvedValueOnce({ ok: false, reason: 'permission_denied' })

    const { result } = renderHook(() =>
      useNativeInputBar(
        {
          isLoading: false,
          onSend: vi.fn(),
          onInputBlur,
          plusPanelLiftSv: plusPanelLiftSv as never
        },
        barRef
      )
    )

    const fakeInput = createFakeNativeInput({
      onFocus: () => result.current.handleInputFocus(),
      onBlur: () => result.current.handleInputBlur()
    })
    result.current.inputRef.current = fakeInput

    // 场景 A：聚焦 -> + -> 相册 -> 取消返回
    act(() => {
      fakeInput.focus()
      result.current.togglePlusPanel()
    })
    fakeInput.focus.mockClear()
    onInputBlur.mockClear()
    await act(async () => {
      await result.current.handlePickAttachmentSource('album')
      emitAppState('background')
      emitAppState('active')
      flushRaf()
    })
    expect(fakeInput.focus).not.toHaveBeenCalled()
    expect(result.current.isFocused).toBe(false)
    expect(result.current.showPlusPanel).toBe(false)
    expect(plusPanelLiftSv.value).toBe(0)
    expect(onInputBlur).toHaveBeenCalled()

    // 场景 B：权限弹窗拒绝返回
    act(() => {
      fakeInput.focus()
      result.current.togglePlusPanel()
    })
    fakeInput.focus.mockClear()
    await act(async () => {
      await result.current.handlePickAttachmentSource('album')
      emitAppState('inactive')
      emitAppState('active')
      flushRaf()
    })
    expect(mockToast.showError).toHaveBeenCalledWith('input.attachment_permission_denied')
    expect(fakeInput.focus).not.toHaveBeenCalled()
    expect(result.current.isFocused).toBe(false)
    expect(plusPanelLiftSv.value).toBe(0)
  })

  it('does not auto-focus after picking an image when composer was NOT focused before opening + panel', async () => {
    const barRef = createRef<InputBarRef>()
    mockPickAttachmentsBySource.mockResolvedValueOnce({
      ok: true,
      attachments: [SAMPLE_IMAGE]
    })

    const { result } = renderHook(() =>
      useNativeInputBar(
        {
          isLoading: false,
          onSend: vi.fn()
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
      result.current.togglePlusPanel()
    })
    await act(async () => {
      await result.current.handlePickAttachmentSource('album')
      flushRaf()
    })

    expect(result.current.attachments).toHaveLength(1)
    expect(fakeInput.focus).not.toHaveBeenCalled()
    expect(result.current.isFocused).toBe(false)
  })

  it('never creates zombie focus on handleInputPressIn when unfocused and notifies onInputBlur on Android keyboardDidHide / stale active resume', () => {
    const onInputFocus = vi.fn()
    const onInputBlur = vi.fn()
    const barRef = createRef<InputBarRef>()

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

    // 未持焦时仅触摸（例如滑离未真正获得焦点）绝不提前调用 onInputFocus，避免无 onBlur 造成悬空留白
    act(() => {
      result.current.handleInputPressIn()
    })
    expect(onInputFocus).not.toHaveBeenCalled()

    // 原生已持焦但键盘曾被隐藏，点击再次触发 onPressIn 时允许同步通知 onInputFocus
    fakeInput.setNativeFocusedRaw(true)
    act(() => {
      result.current.handleInputPressIn()
    })
    expect(onInputFocus).toHaveBeenCalledTimes(1)

    // 已完成聚焦且软键盘已可见时，点击文本移动光标触发 handleInputPressIn 不得重复调用 onInputFocus
    act(() => {
      result.current.handleInputFocus()
    })
    mockKeyboard._visible = true
    onInputFocus.mockClear()
    act(() => {
      result.current.handleInputPressIn()
    })
    expect(onInputFocus).not.toHaveBeenCalled()

    // 若软键盘被外部隐藏但原生仍保留焦点，再次点击文本时必须重新通知 onInputFocus
    mockKeyboard._visible = false
    act(() => {
      result.current.handleInputPressIn()
    })
    expect(onInputFocus).toHaveBeenCalledTimes(1)

    // Android keyboardDidHide 且键盘不可见时：blur 原生输入框并通知 onInputBlur 复位
    onInputBlur.mockClear()
    act(() => {
      emitKeyboardEvent('keyboardDidHide')
    })
    expect(fakeInput.blur).toHaveBeenCalled()
    expect(onInputBlur).toHaveBeenCalled()

    // 模拟 Android 回到 active 时原生遗留僵尸焦点且键盘未显示：强制清理并通知 onInputBlur
    fakeInput.setNativeFocusedRaw(true)
    fakeInput.blur.mockClear()
    onInputBlur.mockClear()
    act(() => {
      emitAppState('active')
    })
    expect(fakeInput.blur).toHaveBeenCalled()
    expect(onInputBlur).toHaveBeenCalled()
  })

  it('guards against concurrent picker taps and cancels pending focus restore if composer becomes disabled', async () => {
    const barRef = createRef<InputBarRef>()
    const pickerDeferred = createDeferred<PickAttachmentsResult>()
    mockPickAttachmentsBySource.mockReturnValue(pickerDeferred.promise)

    const { result, rerender } = renderHook(
      ({ composerEnabled }: { composerEnabled: boolean }) =>
        useNativeInputBar(
          {
            isLoading: false,
            onSend: vi.fn(),
            composerEnabled
          },
          barRef
        ),
      { initialProps: { composerEnabled: true } }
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

    // 连续点击两次相册仅应触发一次系统选择器
    let p1!: Promise<void>
    let p2!: Promise<void>
    act(() => {
      p1 = result.current.handlePickAttachmentSource('album')
      p2 = result.current.handlePickAttachmentSource('album')
    })
    expect(mockPickAttachmentsBySource).toHaveBeenCalledTimes(1)

    // 选图返回前输入栏被禁用（例如切入气泡编辑）
    fakeInput.focus.mockClear()
    rerender({ composerEnabled: false })
    await act(async () => {
      pickerDeferred.resolve({ ok: true, attachments: [SAMPLE_IMAGE] })
      await Promise.all([p1, p2])
      flushRaf()
    })
    expect(fakeInput.focus).not.toHaveBeenCalled()
  })

  it('force-resets plusPanelLiftSv via modify(..., true) and bumps epoch on next frame when translucent photo picker cancels without AppState change', async () => {
    const modifySpy = vi.fn((modifier: (v: number) => number, _forceUpdate?: boolean) => {
      plusPanelLiftSv.value = modifier(plusPanelLiftSv.value)
    })
    const plusPanelLiftSv = { value: 294, modify: modifySpy }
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

    act(() => {
      result.current.togglePlusPanel()
    })
    const epochBeforePick = result.current.plusPanelResetEpoch

    let pickPromise!: Promise<void>
    act(() => {
      pickPromise = result.current.handlePickAttachmentSource('album')
    })
    expect(result.current.showPlusPanel).toBe(false)
    expect(result.current.plusPanelResetEpoch).toBeGreaterThan(epochBeforePick)
    const epochAfterImmediateClose = result.current.plusPanelResetEpoch

    // 模拟 Android 14/15 半透明 PhotoPicker 未派发 AppState background/active 即取消返回
    modifySpy.mockClear()
    await act(async () => {
      pickerDeferred.resolve({ ok: false, reason: 'canceled' })
      await pickPromise
      flushRaf()
    })

    expect(plusPanelLiftSv.value).toBe(0)
    expect(modifySpy).toHaveBeenCalledWith(expect.any(Function), true)
    expect(result.current.plusPanelResetEpoch).toBeGreaterThan(epochAfterImmediateClose)
    expect(result.current.showPlusPanel).toBe(false)
  })
})
