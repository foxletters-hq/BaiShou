import React from 'react'
import { View, type LayoutChangeEvent } from 'react-native'
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated'
import { Plus } from 'lucide-react-native'
import { LucideIcon } from '../icons/LucideIcon'
import { nativeInputBarStyles as styles } from './native-input-bar.styles'

interface InputBarPlusIconAnimatedProps {
  progress: SharedValue<number>
  color: string
}

/**
 * 独立持有加号图标的 useAnimatedStyle 实例，配合外层 key={plusPanelResetEpoch} 重建，
 * 在跨 Activity（相册/拍照/文件选择器）立即关闭面板时连同 Reanimated remoteState 与 Fabric
 * UpdatesRegistry 一并销毁重置，杜绝返回前台后图标被回写回 45deg 叉号态。
 */
export const InputBarPlusIconAnimated: React.FC<InputBarPlusIconAnimatedProps> = ({
  progress,
  color
}) => {
  const iconAnimatedStyle = useAnimatedStyle(
    () => ({
      transform: [{ rotate: `${progress.value * 45}deg` }]
    }),
    [progress]
  )

  return (
    <Animated.View style={iconAnimatedStyle}>
      <LucideIcon icon={Plus} size={19} color={color} />
    </Animated.View>
  )
}

interface InputBarPlusPanelWrapAnimatedProps {
  progress: SharedValue<number>
  panelHeightSv: SharedValue<number>
  showPlusPanel: boolean
  onContentLayout: (event: LayoutChangeEvent) => void
  /** GPU 抽屉模式：面板静态占位高度固定，仅用外层 translateY + 本层 opacity 驱动，全程零 Yoga height/marginTop 重排 */
  gpuSheetMode?: boolean
  sheetSlotHeight?: number
  surfaceColor?: string
  children: React.ReactNode
}

/**
 * 独立持有展开面板的 useAnimatedStyle 实例；卸载时彻底销毁其 remoteState 与 Fabric UpdatesRegistry，
 * 下次空闲重新预挂载时必定以 progress=0 全新初始化，绝不回弹旧展开高度。
 */
export const InputBarPlusPanelWrapAnimated: React.FC<InputBarPlusPanelWrapAnimatedProps> = ({
  progress,
  panelHeightSv,
  showPlusPanel,
  onContentLayout,
  gpuSheetMode = false,
  sheetSlotHeight = 0,
  surfaceColor,
  children
}) => {
  const panelAnimatedStyle = useAnimatedStyle(() => {
    const p = progress.value
    if (gpuSheetMode) {
      return {
        opacity: p
      }
    }
    return {
      opacity: p,
      height: Math.round(p * panelHeightSv.value),
      marginTop: Math.round(p * 8)
    }
  }, [gpuSheetMode, panelHeightSv, progress])

  return (
    <Animated.View
      style={[
        styles.plusPanelWrap,
        gpuSheetMode ? { height: sheetSlotHeight, backgroundColor: surfaceColor } : null,
        panelAnimatedStyle
      ]}
      pointerEvents={showPlusPanel ? 'auto' : 'none'}
      accessibilityElementsHidden={!showPlusPanel}
      importantForAccessibility={showPlusPanel ? 'auto' : 'no-hide-descendants'}
    >
      <View
        style={[styles.plusPanelInner, gpuSheetMode ? styles.plusPanelInnerSheet : null]}
        onLayout={onContentLayout}
      >
        {children}
      </View>
    </Animated.View>
  )
}
