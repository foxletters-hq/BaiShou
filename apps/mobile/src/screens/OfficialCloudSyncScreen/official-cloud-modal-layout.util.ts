import { useEffect, useState } from 'react'
import { Keyboard, Platform, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { sharedTokens } from '@baishou/ui/theme/tokens'

/** 官方云居中弹窗占视口高度的默认上限比例（86%，兼顾小屏可视空间与上下留白） */
export const OFFICIAL_CLOUD_MODAL_MAX_HEIGHT_RATIO = 0.86

export interface SafeAreaVerticalInsets {
  top: number
  bottom: number
}

/**
 * 结合当前窗口高度与系统安全区 Insets，计算官方云居中弹窗卡片的安全最大高度：
 * - 上限不超过屏幕高度的 `ratio`（默认 86%）；
 * - 同时确保居中展示时上下边缘均避开状态栏、异形屏刘海与底部手势/三键导航栏。
 */
export function resolveOfficialCloudModalMaxHeight(
  screenHeight: number,
  insets: SafeAreaVerticalInsets,
  ratio = OFFICIAL_CLOUD_MODAL_MAX_HEIGHT_RATIO
): number | undefined {
  if (!Number.isFinite(screenHeight) || screenHeight <= 0) return undefined
  const topInset = Number.isFinite(insets.top) ? Math.max(0, insets.top) : 0
  const bottomInset = Number.isFinite(insets.bottom) ? Math.max(0, insets.bottom) : 0
  const verticalEdgePadding = Math.max(topInset, bottomInset) + sharedTokens.spacing.sm
  const safeCenteredMax = Math.max(0, Math.floor(screenHeight - verticalEdgePadding * 2))
  const ratioMax = Math.round(screenHeight * ratio)
  const candidate = Math.min(ratioMax, safeCenteredMax)
  return candidate > 0 ? candidate : ratioMax
}

/** React Hook：实时响应屏幕尺寸与系统安全区变化的居中弹窗最大高度 */
export function useOfficialCloudModalMaxHeight(
  ratio = OFFICIAL_CLOUD_MODAL_MAX_HEIGHT_RATIO
): number | undefined {
  const { height: screenHeight } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  return resolveOfficialCloudModalMaxHeight(screenHeight, insets, ratio)
}

/** React Hook：跟踪弹窗打开期间软键盘是否弹出，用于在编辑批注时临时收起非关键头图释放视野 */
export function useOfficialCloudModalKeyboardVisible(visible: boolean): boolean {
  const [keyboardVisible, setKeyboardVisible] = useState(false)

  useEffect(() => {
    if (!visible) {
      setKeyboardVisible(false)
      return undefined
    }
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true))
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false))
    return () => {
      showSub.remove()
      hideSub.remove()
    }
  }, [visible])

  return keyboardVisible
}
