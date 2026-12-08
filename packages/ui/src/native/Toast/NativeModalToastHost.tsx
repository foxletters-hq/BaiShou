import React, { useCallback, useContext, useSyncExternalStore } from 'react'
import { Platform, StatusBar, StyleSheet, View } from 'react-native'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'
import { zIndexTokens } from '../../theme/tokens'
import { BaishouToastCard } from './BaishouToastCard'
import {
  dismissActiveNativeModalToast,
  getNativeToastOverlaySnapshot,
  subscribeNativeToastOverlay
} from './native-toast-overlay.store'

export interface NativeModalToastHostProps {
  modalId: string
}

/**
 * 挂载在 `<Modal>` / `<FloatingModal>` 原生窗口最顶层的 Toast 宿主。
 * 仅当前位于 modalStack 栈顶的 Modal 实际渲染，确保 Toast 永远浮在弹窗卡片与遮罩之上，
 * 且多个嵌套弹窗不会重复绘制。
 */
export const NativeModalToastHost: React.FC<NativeModalToastHostProps> = ({ modalId }) => {
  const snapshot = useSyncExternalStore(
    subscribeNativeToastOverlay,
    getNativeToastOverlaySnapshot,
    getNativeToastOverlaySnapshot
  )
  const safeAreaInsets = useContext(SafeAreaInsetsContext)

  const handleHide = useCallback((id: string) => {
    dismissActiveNativeModalToast(id)
  }, [])

  if (snapshot.topModalId !== modalId || !snapshot.activeToast) {
    return null
  }

  const fallbackTop = Platform.OS === 'android' ? (StatusBar?.currentHeight ?? 0) : 0
  const safeTop = safeAreaInsets?.top ?? fallbackTop
  // 与 heroui-native InsetsContainer + BaishouToastCard(top=12) 对齐，避免压进系统状态栏
  const topOffset = safeTop + (Platform.OS === 'ios' ? 12 : 24)

  return (
    <View
      collapsable={false}
      pointerEvents="box-none"
      testID="native-modal-toast-host"
      style={[styles.overlayLayer, { zIndex: zIndexTokens.toast }]}
    >
      <BaishouToastCard
        key={snapshot.activeToast.id}
        id={snapshot.activeToast.id}
        message={snapshot.activeToast.message}
        type={snapshot.activeToast.type}
        onDismiss={snapshot.activeToast.onDismiss}
        onHide={handleHide}
        topOffset={topOffset}
        elevated
        testID="native-modal-toast-banner"
      />
    </View>
  )
}

const styles = StyleSheet.create({
  overlayLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0
  }
})
