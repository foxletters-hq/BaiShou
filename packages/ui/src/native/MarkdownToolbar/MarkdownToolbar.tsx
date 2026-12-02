import React, { useCallback, useId, useMemo, useRef, useState } from 'react'
import {
  View,
  StyleSheet,
  ScrollView,
  type LayoutChangeEvent,
  type NativeSyntheticEvent,
  type NativeScrollEvent
} from 'react-native'
import { SlidersHorizontal } from 'lucide-react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '../../native/theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import type { DiaryCmMarkdownMark } from '../../shared/diary-codemirror/types'
import { MarkdownToolbarSettingsSheet } from './MarkdownToolbarSettingsSheet'
import { sharedTokens } from '../../theme/tokens'
import {
  DEFAULT_MARKDOWN_TOOLBAR_ORDER,
  type MarkdownToolbarToolId
} from './markdown-toolbar.types'
import { renderMarkdownToolbarItem, ToolbarButton } from './MarkdownToolbarItems'

interface MarkdownToolbarProps {
  onInsertText: (prefix: string, suffix?: string) => void
  onInsertTimestamp?: () => void
  onUndo?: () => void
  onRedo?: () => void
  onToggleMark?: (marker: DiaryCmMarkdownMark) => void
  onPickImages?: () => void
  pickingImages?: boolean
  toolOrder?: MarkdownToolbarToolId[]
  onToolOrderChange?: (order: MarkdownToolbarToolId[]) => void
}

export const MarkdownToolbar: React.FC<MarkdownToolbarProps> = React.memo(function MarkdownToolbar({
  onInsertText,
  onInsertTimestamp,
  onUndo,
  onRedo,
  onToggleMark,
  onPickImages,
  pickingImages = false,
  toolOrder = DEFAULT_MARKDOWN_TOOLBAR_ORDER,
  onToolOrderChange
}) {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const [settingsVisible, setSettingsVisible] = useState(false)
  const [showScrollFade, setShowScrollFade] = useState(false)
  const isScrollingRef = useRef(false)
  const scrollEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrollMetricsRef = useRef({ viewportWidth: 0, contentWidth: 0, offsetX: 0 })
  const fadeGradientId = `markdown-toolbar-fade-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  const syncScrollFade = useCallback(() => {
    const { viewportWidth, contentWidth, offsetX } = scrollMetricsRef.current
    const next =
      viewportWidth > 0 &&
      contentWidth > viewportWidth &&
      offsetX + viewportWidth < contentWidth - 1
    setShowScrollFade((prev) => (prev === next ? prev : next))
  }, [])

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollMetricsRef.current.offsetX = event.nativeEvent.contentOffset.x
      syncScrollFade()
    },
    [syncScrollFade]
  )

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      scrollMetricsRef.current.viewportWidth = event.nativeEvent.layout.width
      syncScrollFade()
    },
    [syncScrollFade]
  )

  const handleContentSizeChange = useCallback(
    (width: number) => {
      scrollMetricsRef.current.contentWidth = width
      syncScrollFade()
    },
    [syncScrollFade]
  )

  const markScrollStart = useCallback(() => {
    isScrollingRef.current = true
    if (scrollEndTimerRef.current) {
      clearTimeout(scrollEndTimerRef.current)
      scrollEndTimerRef.current = null
    }
  }, [])

  const scheduleScrollEnd = useCallback(() => {
    if (scrollEndTimerRef.current) {
      clearTimeout(scrollEndTimerRef.current)
    }
    scrollEndTimerRef.current = setTimeout(() => {
      isScrollingRef.current = false
      scrollEndTimerRef.current = null
    }, 80)
  }, [])

  const handleScrollBeginDrag = useCallback(() => {
    markScrollStart()
  }, [markScrollStart])

  const handleScrollEndDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const velocityX = Math.abs(event.nativeEvent.velocity?.x ?? 0)
      if (velocityX > 0.15) {
        markScrollStart()
        return
      }
      scheduleScrollEnd()
    },
    [markScrollStart, scheduleScrollEnd]
  )

  const guardPress = useCallback(
    (action?: () => void) => () => {
      if (!action || isScrollingRef.current) return
      action()
    },
    []
  )

  const handleTimestamp = useCallback(() => {
    if (onInsertTimestamp) {
      onInsertTimestamp()
      return
    }
    const now = new Date()
    const hh = String(now.getHours()).padStart(2, '0')
    const mm = String(now.getMinutes()).padStart(2, '0')
    onInsertText(`##### ${hh}:${mm}\n`)
  }, [onInsertText, onInsertTimestamp])

  const toolbarContent = useMemo(() => {
    const items = toolOrder.map((id) =>
      renderMarkdownToolbarItem({
        id,
        colors,
        t,
        guardPress,
        onInsertText,
        onInsertTimestamp: handleTimestamp,
        onUndo,
        onRedo,
        onToggleMark,
        onPickImages,
        pickingImages
      })
    )

    if (onToolOrderChange) {
      items.push(
        <ToolbarButton
          key="settings"
          borderColor={colors.borderControl}
          onPress={guardPress(() => setSettingsVisible(true))}
          accessibilityLabel={t('diary.toolbar_settings', '工具栏设置')}
        >
          <SlidersHorizontal
            size={22}
            color={colors.textSecondary}
            strokeWidth={DEFAULT_STROKE_WIDTH}
          />
        </ToolbarButton>
      )
    }

    return items
  }, [
    colors,
    guardPress,
    handleTimestamp,
    onInsertText,
    onPickImages,
    onRedo,
    onToggleMark,
    onToolOrderChange,
    onUndo,
    pickingImages,
    t,
    toolOrder
  ])

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.bgSurface,
          borderTopColor: colors.borderSubtle
        }
      ]}
      onLayout={handleLayout}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        nestedScrollEnabled
        directionalLockEnabled
        contentContainerStyle={styles.scrollContent}
        onScrollBeginDrag={handleScrollBeginDrag}
        onScrollEndDrag={handleScrollEndDrag}
        onMomentumScrollEnd={scheduleScrollEnd}
        onScroll={handleScroll}
        onContentSizeChange={handleContentSizeChange}
        scrollEventThrottle={16}
      >
        {toolbarContent}
      </ScrollView>

      {showScrollFade ? (
        <View style={styles.scrollFade} pointerEvents="none">
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id={fadeGradientId} x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={colors.bgSurface} stopOpacity={0} />
                <Stop offset="1" stopColor={colors.bgSurface} stopOpacity={1} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${fadeGradientId})`} />
          </Svg>
        </View>
      ) : null}

      {onToolOrderChange && settingsVisible ? (
        <MarkdownToolbarSettingsSheet
          visible={settingsVisible}
          toolOrder={toolOrder}
          onClose={() => setSettingsVisible(false)}
          onSave={onToolOrderChange}
        />
      ) : null}
    </View>
  )
})

const styles = StyleSheet.create({
  container: {
    borderTopWidth: 1
  },
  scrollFade: {
    position: 'absolute',
    top: 1,
    right: 0,
    bottom: 0,
    width: 28
  },
  scrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.sm
  }
})
