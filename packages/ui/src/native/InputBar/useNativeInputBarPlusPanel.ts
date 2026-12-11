import { useCallback, type MutableRefObject } from 'react'
import { Keyboard } from 'react-native'
import { cancelAnimation, Easing, withTiming, type SharedValue } from 'react-native-reanimated'
import { sharedTokens } from '../../theme/tokens'
import { PLUS_PANEL_ANIM_MS, PLUS_PANEL_CLOSE_ANIM_MS } from './input-bar-height.util'

const PANEL_EASING = Easing.out(Easing.cubic)

interface UseNativeInputBarPlusPanelParams {
  gpuSheetMode: boolean
  inputRef: MutableRefObject<{ isFocused?: () => boolean } | null>
  isFocusedRef: MutableRefObject<boolean>
  isExpandedRef: MutableRefObject<boolean>
  showPlusPanelRef: MutableRefObject<boolean>
  plusPanelMountedRef: MutableRefObject<boolean>
  wasFocusedBeforePlusPanelRef: MutableRefObject<boolean>
  plusPanelProgress: SharedValue<number>
  plusPanelHandoffFromSv: SharedValue<number>
  plusPanelHeightSv: SharedValue<number>
  setShowPlusPanel: (show: boolean) => void
  setPlusPanelMounted: (mounted: boolean) => void
  setIsExpanded: (expanded: boolean) => void
  shortcutModeActive: boolean
  endShortcutSession: () => void
  cancelPendingFocusRestore: () => void
  clearPostReturnResetFrame: () => void
  cancelPlusPanelPremount: () => void
  forceResetPlusPanelVisuals: (options?: { bumpEpoch?: boolean }) => void
  dismissComposerKeyboard: () => void
  syncBlurredState: (notifyParent?: boolean) => void
  onPlusPanelOpen?: () => number
  onPlusPanelSlotHeightChange?: (height: number) => void
}

/**
 * 封装 `+` 功能面板的展开、收起、立即复位与键盘无缝接力动画逻辑：
 * - 从键盘聚焦态点击 `+` 时，由外层 `onPlusPanelOpen` 接管当前抬升高度，单向平滑过渡至面板高度，避免反向对冲抖动；
 * - 立即关闭时同步卸载面板、归零静态槽位高度并递增重置纪元，防止跨 Activity 返回残影。
 */
export function useNativeInputBarPlusPanel({
  gpuSheetMode,
  inputRef,
  isFocusedRef,
  isExpandedRef,
  showPlusPanelRef,
  plusPanelMountedRef,
  wasFocusedBeforePlusPanelRef,
  plusPanelProgress,
  plusPanelHandoffFromSv,
  plusPanelHeightSv,
  setShowPlusPanel,
  setPlusPanelMounted,
  setIsExpanded,
  shortcutModeActive,
  endShortcutSession,
  cancelPendingFocusRestore,
  clearPostReturnResetFrame,
  cancelPlusPanelPremount,
  forceResetPlusPanelVisuals,
  dismissComposerKeyboard,
  syncBlurredState,
  onPlusPanelOpen,
  onPlusPanelSlotHeightChange
}: UseNativeInputBarPlusPanelParams) {
  const closePlusPanel = useCallback(() => {
    wasFocusedBeforePlusPanelRef.current = false
    if (!showPlusPanelRef.current) return
    showPlusPanelRef.current = false
    setShowPlusPanel(false)
    cancelAnimation(plusPanelProgress)
    const fromLift = plusPanelHandoffFromSv.value
    if (fromLift > 0) {
      const targetLift = gpuSheetMode
        ? plusPanelHeightSv.value
        : plusPanelHeightSv.value + sharedTokens.spacing.sm
      const currentLift = fromLift + plusPanelProgress.value * (targetLift - fromLift)
      plusPanelHandoffFromSv.value = 0
      plusPanelProgress.value =
        targetLift > 0 ? Math.max(0, Math.min(1, currentLift / targetLift)) : 0
    }
    plusPanelProgress.value = withTiming(0, {
      duration: PLUS_PANEL_CLOSE_ANIM_MS,
      easing: PANEL_EASING
    })
  }, [
    gpuSheetMode,
    plusPanelHandoffFromSv,
    plusPanelHeightSv,
    plusPanelProgress,
    setShowPlusPanel,
    showPlusPanelRef,
    wasFocusedBeforePlusPanelRef
  ])

  const closePlusPanelImmediate = useCallback(() => {
    const wasOpen = showPlusPanelRef.current
    const shouldResetEpoch = wasOpen || plusPanelProgress.value !== 0
    showPlusPanelRef.current = false
    wasFocusedBeforePlusPanelRef.current = false
    cancelPlusPanelPremount()
    if (wasOpen) setShowPlusPanel(false)
    // 卸载旧面板节点并强制归零 SharedValue（forceUpdate=true）且重建加号图标 Animated 子组件，
    // 彻底清除 Reanimated 4 remoteState 与 Fabric UpdatesRegistry 中残留的展开态高度与 45deg 旋转，
    // 避免跨 Activity 返回后因 _value === 0 短路跳过重绘导致加号卡在叉号或回底按钮悬空。
    if (plusPanelMountedRef.current) {
      plusPanelMountedRef.current = false
      setPlusPanelMounted(false)
      onPlusPanelSlotHeightChange?.(0)
    }
    forceResetPlusPanelVisuals({ bumpEpoch: shouldResetEpoch })
  }, [
    cancelPlusPanelPremount,
    forceResetPlusPanelVisuals,
    onPlusPanelSlotHeightChange,
    plusPanelMountedRef,
    plusPanelProgress,
    setPlusPanelMounted,
    setShowPlusPanel,
    showPlusPanelRef,
    wasFocusedBeforePlusPanelRef
  ])

  const togglePlusPanel = useCallback(() => {
    cancelPendingFocusRestore()
    if (!showPlusPanelRef.current) {
      const wasFocused = isFocusedRef.current || Boolean(inputRef.current?.isFocused?.())
      wasFocusedBeforePlusPanelRef.current = wasFocused
      showPlusPanelRef.current = true
      clearPostReturnResetFrame()
      cancelPlusPanelPremount()
      plusPanelMountedRef.current = true
      setPlusPanelMounted(true)
      setShowPlusPanel(true)
      if (gpuSheetMode) {
        onPlusPanelSlotHeightChange?.(Math.ceil(plusPanelHeightSv.value))
      }
      const keyboardActive = wasFocused || Keyboard.isVisible?.() === true
      const handoffLift = onPlusPanelOpen?.() ?? 0
      if (keyboardActive) {
        dismissComposerKeyboard()
        syncBlurredState(true)
      }
      if (isExpandedRef.current) setIsExpanded(false)
      if (shortcutModeActive) endShortcutSession()
      cancelAnimation(plusPanelProgress)
      plusPanelHandoffFromSv.value = handoffLift
      if (handoffLift > 0) {
        plusPanelProgress.value = 0
      }
      plusPanelProgress.value = withTiming(
        1,
        {
          duration: PLUS_PANEL_ANIM_MS,
          easing: PANEL_EASING
        },
        (finished) => {
          'worklet'
          if (finished) {
            plusPanelHandoffFromSv.value = 0
          }
        }
      )
      return
    }
    closePlusPanel()
  }, [
    cancelPendingFocusRestore,
    cancelPlusPanelPremount,
    clearPostReturnResetFrame,
    closePlusPanel,
    dismissComposerKeyboard,
    endShortcutSession,
    gpuSheetMode,
    inputRef,
    isExpandedRef,
    isFocusedRef,
    onPlusPanelOpen,
    onPlusPanelSlotHeightChange,
    plusPanelHandoffFromSv,
    plusPanelHeightSv,
    plusPanelMountedRef,
    plusPanelProgress,
    setIsExpanded,
    setPlusPanelMounted,
    setShowPlusPanel,
    shortcutModeActive,
    showPlusPanelRef,
    syncBlurredState,
    wasFocusedBeforePlusPanelRef
  ])

  return {
    closePlusPanel,
    closePlusPanelImmediate,
    togglePlusPanel
  }
}
