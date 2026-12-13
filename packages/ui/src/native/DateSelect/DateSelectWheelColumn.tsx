import React, { useRef, useEffect, useCallback } from 'react'
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  NativeSyntheticEvent,
  NativeScrollEvent,
  type LayoutChangeEvent,
  type ScrollView as ScrollViewType
} from 'react-native'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import { useNativeTheme } from '../theme'
import {
  WHEEL_ITEM_HEIGHT,
  WHEEL_PAD_COUNT,
  offsetToScrollIndex,
  scrollIndexToOffset
} from './date-select.utils'

export interface DateSelectWheelColumnProps {
  items: string[]
  selectedIndex: number
  onIndexChange: (index: number) => void
  scrollKey: string
  selectionBandColor?: string
}

export const DateSelectWheelColumn: React.FC<DateSelectWheelColumnProps> = ({
  items,
  selectedIndex,
  onIndexChange,
  scrollKey,
  selectionBandColor
}) => {
  const { colors } = useNativeTheme()
  const scrollRef = useRef<ScrollViewType>(null)
  const pad = WHEEL_ITEM_HEIGHT * WHEEL_PAD_COUNT
  const isUserInteractingRef = useRef(false)
  const hasAlignedInitialScrollRef = useRef(false)
  const layoutHeightRef = useRef(0)
  const contentHeightRef = useRef(0)
  const selectedIndexRef = useRef(selectedIndex)
  selectedIndexRef.current = selectedIndex
  const dragEndTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const settleUnlockTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastSettledIndex = useRef<number | null>(null)

  const clearTimers = useCallback(() => {
    if (dragEndTimer.current) {
      clearTimeout(dragEndTimer.current)
      dragEndTimer.current = null
    }
    if (settleUnlockTimer.current) {
      clearTimeout(settleUnlockTimer.current)
      settleUnlockTimer.current = null
    }
  }, [])

  const scrollToIndex = useCallback(
    (index: number): boolean => {
      if (items.length === 0) return false
      const clamped = Math.max(0, Math.min(index, items.length - 1))
      const targetY = scrollIndexToOffset(clamped)
      scrollRef.current?.scrollTo({
        y: targetY,
        animated: false
      })
      const layoutH = layoutHeightRef.current
      const contentH = contentHeightRef.current
      if (contentH <= 0) return false
      if (layoutH > 0) {
        return contentH + 1 >= targetY + layoutH
      }
      return contentH >= targetY + WHEEL_ITEM_HEIGHT
    },
    [items.length]
  )

  const tryInitialAlign = useCallback(() => {
    if (isUserInteractingRef.current || hasAlignedInitialScrollRef.current) return
    if (scrollToIndex(selectedIndexRef.current)) {
      hasAlignedInitialScrollRef.current = true
    }
  }, [scrollToIndex])

  useEffect(() => {
    clearTimers()
    isUserInteractingRef.current = false
    hasAlignedInitialScrollRef.current = false
    lastSettledIndex.current = null
  }, [scrollKey, clearTimers])

  useEffect(() => {
    if (isUserInteractingRef.current) return undefined
    if (lastSettledIndex.current !== null && lastSettledIndex.current !== selectedIndex) {
      lastSettledIndex.current = null
    }
    if (scrollToIndex(selectedIndex)) {
      hasAlignedInitialScrollRef.current = true
    }
    const id = requestAnimationFrame(() => {
      if (isUserInteractingRef.current) return
      if (scrollToIndex(selectedIndex)) {
        hasAlignedInitialScrollRef.current = true
      }
    })
    return () => cancelAnimationFrame(id)
  }, [scrollKey, selectedIndex, items.length, scrollToIndex])

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      layoutHeightRef.current = e.nativeEvent.layout.height
      tryInitialAlign()
    },
    [tryInitialAlign]
  )

  const handleContentSizeChange = useCallback(
    (_width: number, height: number) => {
      contentHeightRef.current = height
      tryInitialAlign()
    },
    [tryInitialAlign]
  )

  const settleAtOffset = useCallback(
    (offsetY: number) => {
      if (items.length === 0) return
      const index = offsetToScrollIndex(offsetY)
      const clamped = Math.max(0, Math.min(index, items.length - 1))
      const targetY = scrollIndexToOffset(clamped)

      if (Math.abs(offsetY - targetY) > 0.5) {
        scrollRef.current?.scrollTo({ y: targetY, animated: false })
      }

      if (clamped !== lastSettledIndex.current) {
        lastSettledIndex.current = clamped
        onIndexChange(clamped)
      }
    },
    [items.length, onIndexChange]
  )

  const handleScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!isUserInteractingRef.current) return
      hasAlignedInitialScrollRef.current = true
      settleAtOffset(e.nativeEvent.contentOffset.y)
      if (settleUnlockTimer.current) {
        clearTimeout(settleUnlockTimer.current)
      }
      settleUnlockTimer.current = setTimeout(() => {
        settleUnlockTimer.current = null
        isUserInteractingRef.current = false
      }, 320)
    },
    [settleAtOffset]
  )

  const handleScrollBeginDrag = useCallback(() => {
    clearTimers()
    isUserInteractingRef.current = true
  }, [clearTimers])

  const handleScrollEndDrag = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!isUserInteractingRef.current) return
      const event = e
      if (dragEndTimer.current) {
        clearTimeout(dragEndTimer.current)
      }
      dragEndTimer.current = setTimeout(() => {
        dragEndTimer.current = null
        handleScrollEnd(event)
      }, 80)
    },
    [handleScrollEnd]
  )

  const handleMomentumScrollBegin = useCallback(() => {
    if (dragEndTimer.current) {
      clearTimeout(dragEndTimer.current)
      dragEndTimer.current = null
    }
  }, [])

  useEffect(() => () => clearTimers(), [clearTimers])

  return (
    <View style={styles.column}>
      <View
        pointerEvents="none"
        style={[
          styles.selectionBand,
          {
            top: WHEEL_ITEM_HEIGHT * WHEEL_PAD_COUNT,
            height: WHEEL_ITEM_HEIGHT,
            borderColor: colors.borderSubtle,
            backgroundColor: selectionBandColor ?? colors.primaryLight
          }
        ]}
      />
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        showsVerticalScrollIndicator={false}
        bounces={false}
        alwaysBounceVertical={false}
        overScrollMode="never"
        snapToInterval={WHEEL_ITEM_HEIGHT}
        decelerationRate="normal"
        nestedScrollEnabled
        scrollEventThrottle={16}
        onLayout={handleLayout}
        onContentSizeChange={handleContentSizeChange}
        onScrollBeginDrag={handleScrollBeginDrag}
        onScrollEndDrag={handleScrollEndDrag}
        onMomentumScrollBegin={handleMomentumScrollBegin}
        onMomentumScrollEnd={handleScrollEnd}
        contentContainerStyle={{ paddingVertical: pad }}
      >
        {items.map((label, index) => {
          const active = index === selectedIndex
          return (
            <View key={`${scrollKey}-${index}`} style={styles.item}>
              <Text
                style={[
                  styles.itemText,
                  {
                    color: active ? colors.primary : colors.textSecondary,
                    fontWeight: active ? '600' : '400',
                    fontSize: active
                      ? mobileTypography.body.fontSize
                      : mobileTypography.secondary.fontSize
                  }
                ]}
                numberOfLines={1}
              >
                {label}
              </Text>
            </View>
          )
        })}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  column: {
    flex: 1,
    height: WHEEL_ITEM_HEIGHT * (WHEEL_PAD_COUNT * 2 + 1),
    position: 'relative'
  },
  scroll: {
    flex: 1,
    zIndex: 1
  },
  selectionBand: {
    position: 'absolute',
    left: 4,
    right: 4,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    zIndex: 0
  },
  item: {
    height: WHEEL_ITEM_HEIGHT,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: sharedTokens.spacing.xs
  },
  itemText: {
    textAlign: 'center'
  }
})
