import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import { AppState, Keyboard, Platform } from 'react-native'
import { cancelAnimation, type SharedValue } from 'react-native-reanimated'

interface NativeInputHandle {
  isFocused?: () => boolean
  blur?: () => void
  focus?: () => void
}

interface UseNativeInputBarLifecycleParams {
  inputRef: MutableRefObject<NativeInputHandle | null>
  isFocusedRef: MutableRefObject<boolean>
  showPlusPanelRef: MutableRefObject<boolean>
  plusPanelMounted: boolean
  plusPanelMountedRef: MutableRefObject<boolean>
  isPickingAttachmentRef: MutableRefObject<boolean>
  composerEnabled: boolean
  composerEnabledRef: MutableRefObject<boolean>
  plusPanelProgress: SharedValue<number>
  plusPanelHandoffFromSv: SharedValue<number>
  plusPanelLiftSv?: SharedValue<number>
  onPlusPanelSlotHeightChange?: (height: number) => void
  setIsFocused: (focused: boolean) => void
  setPlusPanelMounted: (mounted: boolean) => void
  setIsExpanded: (expanded: boolean) => void
  closePlusPanel: () => void
  syncBlurredState: (notifyParent?: boolean) => void
  dismissComposerKeyboard: () => void
  onInputFocus?: () => void
}

/**
 * 强制将 Reanimated SharedValue 归零并广播 UI 线程 mapper / 原生视图属性同步：
 * 跨 Android Activity（相册/拍照/文件选择器）返回时，UI 线程 _value 可能已为 0 但前一帧原生属性同步
 * 在 Activity onPause 瞬间丢失；直接赋 `sv.value = 0` 会被 Reanimated valueSetter 的
 * `mutable._value === value && !forceUpdate` 短路跳过，必须通过 `modify(() => 0, true)` 强制刷新。
 */
export function forceResetSharedValueToZero(sv?: SharedValue<number>): void {
  if (!sv) return
  cancelAnimation(sv)
  if (typeof sv.modify === 'function') {
    sv.modify(() => {
      'worklet'
      return 0
    }, true)
    return
  }
  sv.value = 0
}

/** 刚请求聚焦后等待系统软键盘拉起的保护期，避免二次点胶囊触发 blur -> focus 闪底 */
const FOCUS_KEYBOARD_SETTLE_MS = 450
/** 相册/外部页返回恢复聚焦后等待 keyboardDidShow 的短暂护栏，拦截滞后 keyboardDidHide / active 误杀焦点 */
const FOCUS_RESTORE_GUARD_MS = 350

/**
 * 封装原生输入栏的闲时预挂载、聚焦/失焦处理、聚焦重试、选图返回后焦点恢复调度与键盘/前后台生命周期同步逻辑。
 */
export function useNativeInputBarLifecycle({
  inputRef,
  isFocusedRef,
  showPlusPanelRef,
  plusPanelMounted,
  plusPanelMountedRef,
  isPickingAttachmentRef,
  composerEnabled,
  composerEnabledRef,
  plusPanelProgress,
  plusPanelHandoffFromSv,
  plusPanelLiftSv,
  onPlusPanelSlotHeightChange,
  setIsFocused,
  setPlusPanelMounted,
  setIsExpanded,
  closePlusPanel,
  syncBlurredState,
  dismissComposerKeyboard,
  onInputFocus
}: UseNativeInputBarLifecycleParams) {
  const [plusPanelResetEpoch, setPlusPanelResetEpoch] = useState(0)
  const bumpPlusPanelResetEpoch = useCallback(() => {
    setPlusPanelResetEpoch((prev) => prev + 1)
  }, [])
  const isMountedRef = useRef(true)
  const pendingFocusRestoreRef = useRef(false)
  const focusRestoreFrameRef = useRef<number | null>(null)
  const focusRetryFrameRef = useRef<number | null>(null)
  const isInternalRefocusingRef = useRef(false)
  const lastFocusEventAtRef = useRef(0)
  const focusRestoreGuardUntilRef = useRef(0)
  const premountIdleIdRef = useRef<number | null>(null)
  const premountRaf1Ref = useRef<number | null>(null)
  const premountRaf2Ref = useRef<number | null>(null)
  const postReturnResetRafRef = useRef<number | null>(null)
  const needsPostReturnResetRef = useRef(false)

  const clearPostReturnResetFrame = useCallback(() => {
    if (postReturnResetRafRef.current != null) {
      cancelAnimationFrame(postReturnResetRafRef.current)
      postReturnResetRafRef.current = null
    }
  }, [])

  const forceResetPlusPanelVisuals = useCallback(
    (options?: { bumpEpoch?: boolean }) => {
      forceResetSharedValueToZero(plusPanelHandoffFromSv)
      forceResetSharedValueToZero(plusPanelProgress)
      forceResetSharedValueToZero(plusPanelLiftSv)
      if (options?.bumpEpoch) {
        bumpPlusPanelResetEpoch()
      }
    },
    [bumpPlusPanelResetEpoch, plusPanelHandoffFromSv, plusPanelLiftSv, plusPanelProgress]
  )

  const schedulePostReturnPlusPanelReset = useCallback(() => {
    needsPostReturnResetRef.current = true
    clearPostReturnResetFrame()
    if (!isMountedRef.current || showPlusPanelRef.current) return
    forceResetPlusPanelVisuals()
    postReturnResetRafRef.current = requestAnimationFrame(() => {
      postReturnResetRafRef.current = null
      if (!isMountedRef.current || showPlusPanelRef.current) return
      needsPostReturnResetRef.current = false
      forceResetPlusPanelVisuals({ bumpEpoch: true })
    })
  }, [clearPostReturnResetFrame, forceResetPlusPanelVisuals, showPlusPanelRef])

  const cancelPlusPanelPremount = useCallback(() => {
    const g = globalThis as {
      cancelIdleCallback?: (handle: number) => void
    }
    if (premountIdleIdRef.current != null) {
      g.cancelIdleCallback?.(premountIdleIdRef.current)
      premountIdleIdRef.current = null
    }
    if (premountRaf1Ref.current != null) {
      cancelAnimationFrame(premountRaf1Ref.current)
      premountRaf1Ref.current = null
    }
    if (premountRaf2Ref.current != null) {
      cancelAnimationFrame(premountRaf2Ref.current)
      premountRaf2Ref.current = null
    }
  }, [])

  /**
   * 仅在前台且非选图期间静默预挂载展开面板，避免首次点击 `+` 掉帧，
   * 同时防止在跨 Activity（相册/文件选择器）卸载后过早重新挂载旧状态。
   */
  const schedulePlusPanelPremount = useCallback(() => {
    if (
      !isMountedRef.current ||
      plusPanelMountedRef.current ||
      isPickingAttachmentRef.current ||
      AppState.currentState !== 'active'
    ) {
      return
    }
    cancelPlusPanelPremount()
    const mountIfEligible = () => {
      if (
        !isMountedRef.current ||
        plusPanelMountedRef.current ||
        isPickingAttachmentRef.current ||
        AppState.currentState !== 'active'
      ) {
        return
      }
      plusPanelMountedRef.current = true
      setPlusPanelMounted(true)
    }
    const g = globalThis as {
      requestIdleCallback?: (cb: () => void, options?: { timeout?: number }) => number
    }
    if (typeof g.requestIdleCallback === 'function') {
      premountIdleIdRef.current = g.requestIdleCallback(
        () => {
          premountIdleIdRef.current = null
          mountIfEligible()
        },
        { timeout: 300 }
      )
      return
    }
    premountRaf1Ref.current = requestAnimationFrame(() => {
      premountRaf1Ref.current = null
      if (!isMountedRef.current) return
      premountRaf2Ref.current = requestAnimationFrame(() => {
        premountRaf2Ref.current = null
        mountIfEligible()
      })
    })
  }, [cancelPlusPanelPremount, isPickingAttachmentRef, plusPanelMountedRef, setPlusPanelMounted])

  const markComposerFocused = useCallback(() => {
    lastFocusEventAtRef.current = Date.now()
  }, [])

  const clearFocusRestoreFrame = useCallback(() => {
    if (focusRestoreFrameRef.current != null) {
      cancelAnimationFrame(focusRestoreFrameRef.current)
      focusRestoreFrameRef.current = null
    }
  }, [])

  const clearScheduledFocusRestore = useCallback(() => {
    pendingFocusRestoreRef.current = false
    clearFocusRestoreFrame()
  }, [clearFocusRestoreFrame])

  const cancelPendingFocusRestore = useCallback(() => {
    clearScheduledFocusRestore()
    focusRestoreGuardUntilRef.current = 0
    isInternalRefocusingRef.current = false
    if (focusRetryFrameRef.current != null) {
      cancelAnimationFrame(focusRetryFrameRef.current)
      focusRetryFrameRef.current = null
    }
  }, [clearScheduledFocusRestore])

  const focusComposerInput = useCallback(() => {
    if (!composerEnabledRef.current) return
    closePlusPanel()
    const input = inputRef.current
    if (!input) return
    if (focusRetryFrameRef.current != null) {
      cancelAnimationFrame(focusRetryFrameRef.current)
      focusRetryFrameRef.current = null
      isInternalRefocusingRef.current = false
    }
    const alreadyFocused = Boolean(input.isFocused?.())
    const keyboardShown = Keyboard.isVisible?.() === true
    if (alreadyFocused && !keyboardShown) {
      // 若刚刚完成聚焦、软键盘尚在升起动画中（或 iOS keyboardWillShow 阶段 Keyboard.isVisible 仍为 false），
      // 严禁调用 blur() 打断焦点造成输入栏闪回底部，也不再重复触发 focus() 造成二次 ImeTracker 请求。
      if (Date.now() - lastFocusEventAtRef.current < FOCUS_KEYBOARD_SETTLE_MS) {
        return
      }
      isInternalRefocusingRef.current = true
      input.blur?.()
      focusRetryFrameRef.current = requestAnimationFrame(() => {
        focusRetryFrameRef.current = null
        isInternalRefocusingRef.current = false
        if (!isMountedRef.current || !composerEnabledRef.current) {
          syncBlurredState(true)
          return
        }
        lastFocusEventAtRef.current = Date.now()
        inputRef.current?.focus?.()
      })
      return
    }
    if (alreadyFocused && keyboardShown) {
      return
    }
    lastFocusEventAtRef.current = Date.now()
    input.focus?.()
  }, [closePlusPanel, composerEnabledRef, inputRef, syncBlurredState])

  const runFocusRestoreOnNextFrame = useCallback(() => {
    clearFocusRestoreFrame()
    focusRestoreFrameRef.current = requestAnimationFrame(() => {
      focusRestoreFrameRef.current = null
      if (!isMountedRef.current || !composerEnabledRef.current || showPlusPanelRef.current) {
        return
      }
      focusRestoreGuardUntilRef.current = Date.now() + FOCUS_RESTORE_GUARD_MS
      focusComposerInput()
    })
  }, [clearFocusRestoreFrame, composerEnabledRef, focusComposerInput, showPlusPanelRef])

  /**
   * 选图成功返回时按 AppState 生命周期恢复焦点：
   * - 若已处于 active（iOS PHPicker 或 Android active 先到），在下一帧布局提交后聚焦；
   * - 若 Android onActivityResult 先于 AppState active 到达，则挂起至 active 回调再聚焦，避免与切前台清理竞态。
   */
  const scheduleFocusRestoreWhenActive = useCallback(() => {
    if (!isMountedRef.current || !composerEnabledRef.current) return
    if (AppState.currentState === 'active') {
      pendingFocusRestoreRef.current = false
      runFocusRestoreOnNextFrame()
      return
    }
    pendingFocusRestoreRef.current = true
  }, [composerEnabledRef, runFocusRestoreOnNextFrame])

  // 首屏及面板卸载后在前台交互空闲时静默预挂载，避免点击 `+` 时同步创建子树造成掉帧
  useEffect(() => {
    if (!plusPanelMounted) {
      schedulePlusPanelPremount()
    }
    return () => {
      cancelPlusPanelPremount()
    }
  }, [cancelPlusPanelPremount, plusPanelMounted, schedulePlusPanelPremount])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      cancelPendingFocusRestore()
      cancelPlusPanelPremount()
      clearPostReturnResetFrame()
      if (focusRetryFrameRef.current != null) {
        cancelAnimationFrame(focusRetryFrameRef.current)
        focusRetryFrameRef.current = null
      }
    }
  }, [cancelPendingFocusRestore, cancelPlusPanelPremount, clearPostReturnResetFrame])

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => {
      focusRestoreGuardUntilRef.current = 0
    })
    const sub = Keyboard.addListener('keyboardDidHide', () => {
      setIsExpanded(false)
      if (
        pendingFocusRestoreRef.current ||
        focusRestoreFrameRef.current != null ||
        isInternalRefocusingRef.current ||
        Date.now() < focusRestoreGuardUntilRef.current
      ) {
        return
      }
      if (Platform.OS === 'android' && Keyboard.isVisible?.() !== true) {
        const hadNativeFocus = Boolean(inputRef.current?.isFocused?.())
        if (hadNativeFocus) {
          inputRef.current?.blur?.()
        }
        if (hadNativeFocus || isFocusedRef.current) {
          syncBlurredState(true)
        }
      }
    })
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' || nextState === 'inactive') {
        focusRestoreGuardUntilRef.current = 0
        cancelPlusPanelPremount()
        clearPostReturnResetFrame()
        if (!showPlusPanelRef.current) {
          needsPostReturnResetRef.current = true
          forceResetPlusPanelVisuals()
          if (plusPanelMountedRef.current) {
            plusPanelMountedRef.current = false
            setPlusPanelMounted(false)
            onPlusPanelSlotHeightChange?.(0)
            bumpPlusPanelResetEpoch()
          }
        }
        if (pendingFocusRestoreRef.current) {
          if (nextState === 'background') {
            cancelPendingFocusRestore()
          }
          return
        }
        if (isPickingAttachmentRef.current) {
          return
        }
        clearFocusRestoreFrame()
        if (
          isFocusedRef.current ||
          inputRef.current?.isFocused?.() ||
          Keyboard.isVisible?.() === true
        ) {
          dismissComposerKeyboard()
          syncBlurredState(true)
        }
        return
      }
      if (nextState === 'active') {
        if (!showPlusPanelRef.current) {
          if (needsPostReturnResetRef.current) {
            schedulePostReturnPlusPanelReset()
          } else {
            forceResetPlusPanelVisuals()
          }
          if (!plusPanelMountedRef.current && !isPickingAttachmentRef.current) {
            schedulePlusPanelPremount()
          }
        }
        if (pendingFocusRestoreRef.current) {
          pendingFocusRestoreRef.current = false
          runFocusRestoreOnNextFrame()
          return
        }
        if (
          focusRestoreFrameRef.current != null ||
          isInternalRefocusingRef.current ||
          Date.now() < focusRestoreGuardUntilRef.current
        ) {
          return
        }
        if (Platform.OS === 'android' && Keyboard.isVisible?.() !== true) {
          const hadNativeFocus = Boolean(inputRef.current?.isFocused?.())
          if (hadNativeFocus) {
            inputRef.current?.blur?.()
          }
          if (hadNativeFocus || isFocusedRef.current) {
            syncBlurredState(true)
          }
        }
      }
    })
    return () => {
      showSub.remove()
      sub.remove()
      appStateSub.remove()
    }
  }, [
    bumpPlusPanelResetEpoch,
    cancelPendingFocusRestore,
    cancelPlusPanelPremount,
    clearFocusRestoreFrame,
    clearPostReturnResetFrame,
    dismissComposerKeyboard,
    forceResetPlusPanelVisuals,
    inputRef,
    isFocusedRef,
    isPickingAttachmentRef,
    onPlusPanelSlotHeightChange,
    plusPanelMountedRef,
    runFocusRestoreOnNextFrame,
    schedulePlusPanelPremount,
    schedulePostReturnPlusPanelReset,
    setIsExpanded,
    setPlusPanelMounted,
    showPlusPanelRef,
    syncBlurredState
  ])

  const handleInputPressIn = useCallback(() => {
    if (!composerEnabled) return
    clearScheduledFocusRestore()
    closePlusPanel()
    // 禁止在尚未真正获得原生焦点时提前置位 onInputFocus（否则滑离或聚焦失败永不触发 onBlur 会造成悬空留白）；
    // 仅当原生 TextInput 本身已持焦但 JS 焦点未同步或软键盘曾被隐藏、点击不会重复派发 onFocus 时同步通知；
    // 若已聚焦且软键盘已可见，点击文本只是移动光标，严禁重复触发 onInputFocus 造成列表跳动或误覆盖键盘高度。
    if (
      inputRef.current?.isFocused?.() &&
      (!isFocusedRef.current || Keyboard.isVisible?.() !== true)
    ) {
      markComposerFocused()
      onInputFocus?.()
    }
  }, [
    clearScheduledFocusRestore,
    closePlusPanel,
    composerEnabled,
    inputRef,
    isFocusedRef,
    markComposerFocused,
    onInputFocus
  ])

  const handleInputFocus = useCallback(() => {
    if (!composerEnabled) return
    clearScheduledFocusRestore()
    closePlusPanel()
    markComposerFocused()
    isFocusedRef.current = true
    setIsFocused(true)
    onInputFocus?.()
  }, [
    clearScheduledFocusRestore,
    closePlusPanel,
    composerEnabled,
    isFocusedRef,
    markComposerFocused,
    onInputFocus,
    setIsFocused
  ])

  const handleInputBlur = useCallback(() => {
    if (isInternalRefocusingRef.current) return
    syncBlurredState(true)
  }, [syncBlurredState])

  return {
    isMountedRef,
    plusPanelResetEpoch,
    bumpPlusPanelResetEpoch,
    clearPostReturnResetFrame,
    forceResetPlusPanelVisuals,
    schedulePostReturnPlusPanelReset,
    focusComposerInput,
    scheduleFocusRestoreWhenActive,
    cancelPendingFocusRestore,
    schedulePlusPanelPremount,
    cancelPlusPanelPremount,
    handleInputPressIn,
    handleInputFocus,
    handleInputBlur
  }
}
