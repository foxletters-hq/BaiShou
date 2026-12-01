import { useCallback, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { useFocusEffect } from 'expo-router'
import { Dimensions, Keyboard } from 'react-native'
import { cancelAnimation, type SharedValue } from 'react-native-reanimated'
import type { InputBarRef } from '@baishou/ui/native'
import {
  computeComposerInset,
  normalizeJsKeyboardHeight
} from '../../../hooks/agent-chat-keyboard-insets.helpers'

export interface UseAgentDrawerFocusResetParams {
  inputBarRef: RefObject<InputBarRef | null>
  drawerProgressSv: SharedValue<number>
  drawerTargetSv: SharedValue<number>
  setDrawerOpen: Dispatch<SetStateAction<boolean>>
  setDrawerPrewarmRequested: Dispatch<SetStateAction<boolean>>
  keyboardInset: number
  tabBarHeight: number
  bottomInset?: number
  resetKeyboardInset: (options?: { immediate?: boolean }) => void
}

export function useAgentDrawerFocusReset({
  inputBarRef,
  drawerProgressSv,
  drawerTargetSv,
  setDrawerOpen,
  setDrawerPrewarmRequested,
  keyboardInset,
  tabBarHeight,
  bottomInset = 0,
  resetKeyboardInset
}: UseAgentDrawerFocusResetParams) {
  const resetKeyboardInsetRef = useRef(resetKeyboardInset)
  resetKeyboardInsetRef.current = resetKeyboardInset

  useFocusEffect(
    useCallback(() => {
      return () => {
        inputBarRef.current?.closePlusPanelImmediate?.()
        resetKeyboardInsetRef.current({ immediate: true })
        cancelAnimation(drawerProgressSv)
        drawerTargetSv.value = 0
        drawerProgressSv.value = 0
        setDrawerOpen(false)
      }
    }, [drawerProgressSv, drawerTargetSv, inputBarRef, setDrawerOpen])
  )

  const handleDrawerDragStart = useCallback(() => {
    setDrawerPrewarmRequested((prev) => (prev ? prev : true))
    inputBarRef.current?.closePlusPanel?.()
    const inputFocused = Boolean(inputBarRef.current?.isFocused?.())
    const keyboardVisible = Keyboard.isVisible?.() === true
    if (inputFocused || keyboardVisible) {
      resetKeyboardInsetRef.current()
      if (inputFocused) inputBarRef.current?.blur?.()
      if (keyboardVisible) Keyboard.dismiss()
    }
  }, [inputBarRef, setDrawerPrewarmRequested])

  const readKeyboardInset = useCallback(() => {
    const windowHeight = Dimensions.get('window').height
    const metrics = Keyboard.metrics()
    if (!metrics) return keyboardInset
    const rawJsHeight =
      metrics.height > 0 ? metrics.height : metrics.screenY > 0 ? windowHeight - metrics.screenY : 0
    const normalizedHeight = normalizeJsKeyboardHeight(rawJsHeight, bottomInset)
    return computeComposerInset(normalizedHeight, tabBarHeight)
  }, [bottomInset, keyboardInset, tabBarHeight])

  return { handleDrawerDragStart, readKeyboardInset }
}
