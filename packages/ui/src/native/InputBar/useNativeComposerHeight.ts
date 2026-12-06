import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Platform,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeSyntheticEvent,
  type TextInputContentSizeChangeEventData
} from 'react-native'
import { cancelAnimation, Easing, useSharedValue, withTiming } from 'react-native-reanimated'
import {
  COMPOSER_LINE_HEIGHT,
  EXPAND_ANIM_MS,
  INPUT_MAX_HEIGHT_COLLAPSED,
  INPUT_MAX_HEIGHT_UNFOCUSED,
  INPUT_MIN_HEIGHT,
  composerContentWidth,
  estimateComposerContentHeight,
  resolveComposerHeight,
  resolveExpandedInputMaxHeight,
  resolveMeasuredComposerContentHeight,
  shouldShowComposerExpandToggle
} from './input-bar-height.util'

const EXPAND_HEIGHT_EASING = Easing.out(Easing.cubic)

export function useNativeComposerHeight(params: {
  text: string
  textRef: React.RefObject<string>
  isFocused: boolean
  isExpanded: boolean
  setIsExpanded: React.Dispatch<React.SetStateAction<boolean>>
  onBeforeExpand?: () => void
}) {
  const { text, textRef, isFocused, isExpanded, setIsExpanded, onBeforeExpand } = params
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions()
  const [measuredFrameWidth, setMeasuredFrameWidth] = useState(0)
  const contentHeightRef = useRef(INPUT_MIN_HEIGHT)
  // 优先使用输入框实际测量宽度（扣除左右 4px 内边距），首次布局前退回窗口宽度估算
  const contentWidth =
    measuredFrameWidth > 16
      ? Math.max(15, measuredFrameWidth - 8)
      : composerContentWidth(windowWidth)
  const contentWidthRef = useRef(contentWidth)
  contentWidthRef.current = contentWidth
  const fontScaleRef = useRef(fontScale)
  fontScaleRef.current = fontScale
  // 与 native-input-bar.styles.ts 中 paddingTop + paddingBottom 对齐（iOS: 9+9，Android: 8+8）
  const verticalPadding = Platform.OS === 'ios' ? 18 : 16
  const verticalPaddingRef = useRef(verticalPadding)
  verticalPaddingRef.current = verticalPadding

  const [inputHeight, setInputHeight] = useState(INPUT_MIN_HEIGHT)
  const [inputScrollEnabled, setInputScrollEnabled] = useState(false)
  const inputHeightSv = useSharedValue(INPUT_MIN_HEIGHT)
  const lastTargetHeightRef = useRef(INPUT_MIN_HEIGHT)

  const expandedMaxHeight = resolveExpandedInputMaxHeight(windowHeight)
  const inputMaxHeight = isExpanded
    ? expandedMaxHeight
    : !isFocused
      ? INPUT_MAX_HEIGHT_UNFOCUSED
      : INPUT_MAX_HEIGHT_COLLAPSED

  const animateInputHeight = useCallback(
    (nextHeight: number, animated: boolean) => {
      const unchanged = Math.abs(lastTargetHeightRef.current - nextHeight) < 0.5
      lastTargetHeightRef.current = nextHeight
      if (unchanged) {
        return
      }
      if (animated) {
        inputHeightSv.value = withTiming(nextHeight, {
          duration: EXPAND_ANIM_MS,
          easing: EXPAND_HEIGHT_EASING
        })
      } else {
        cancelAnimation(inputHeightSv)
        inputHeightSv.value = nextHeight
      }
      setInputHeight((prev) => (Math.abs(prev - nextHeight) < 1 ? prev : nextHeight))
    },
    [inputHeightSv]
  )

  const applyContentHeight = useCallback(
    (contentHeight: number, expanded = isExpanded, animated = false) => {
      contentHeightRef.current = contentHeight
      const nextHeight = resolveComposerHeight(contentHeight, expanded, inputMaxHeight)
      const shouldScroll = contentHeight > inputMaxHeight + 1
      setInputScrollEnabled((prev) => (prev === shouldScroll ? prev : shouldScroll))
      animateInputHeight(nextHeight, animated)
    },
    [animateInputHeight, inputMaxHeight, isExpanded]
  )
  const applyContentHeightRef = useRef(applyContentHeight)
  applyContentHeightRef.current = applyContentHeight

  const isExpandedRef = useRef(isExpanded)
  const wasExpandedRef = useRef(isExpanded)
  const wasFocusedRef = useRef(isFocused)
  isExpandedRef.current = isExpanded
  /** 记录最近一次原生 onContentSizeChange 对应的文本与高度，防止 text 同步 effect 用估算值反盖真实测高 */
  const lastNativeMeasuredTextRef = useRef<string | null>(null)
  const lastNativeMeasuredHeightRef = useRef(INPUT_MIN_HEIGHT)

  const handleInputFrameLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.floor(event.nativeEvent.layout.width)
    if (nextWidth > 0) {
      setMeasuredFrameWidth((prev) => (Math.abs(prev - nextWidth) < 2 ? prev : nextWidth))
    }
  }, [])

  useEffect(() => {
    if (text.length === 0) {
      lastNativeMeasuredTextRef.current = ''
      lastNativeMeasuredHeightRef.current = INPUT_MIN_HEIGHT
      applyContentHeightRef.current(INPUT_MIN_HEIGHT, isExpandedRef.current, false)
      return
    }
    if (lastNativeMeasuredTextRef.current === text && lastNativeMeasuredHeightRef.current > 0) {
      applyContentHeightRef.current(
        lastNativeMeasuredHeightRef.current,
        isExpandedRef.current,
        false
      )
      return
    }
    applyContentHeightRef.current(
      estimateComposerContentHeight(
        text,
        contentWidth,
        verticalPadding,
        fontScale,
        expandedMaxHeight + COMPOSER_LINE_HEIGHT * 2
      ),
      isExpandedRef.current,
      false
    )
  }, [text, contentWidth, verticalPadding, fontScale, expandedMaxHeight])

  useEffect(() => {
    const changed = wasExpandedRef.current !== isExpanded || wasFocusedRef.current !== isFocused
    wasExpandedRef.current = isExpanded
    wasFocusedRef.current = isFocused
    applyContentHeight(contentHeightRef.current, isExpanded, changed)
  }, [applyContentHeight, isExpanded, isFocused])

  const handleContentSizeChange = useCallback(
    (event: NativeSyntheticEvent<TextInputContentSizeChangeEventData>) => {
      const currentText = textRef.current ?? ''
      const resolved = resolveMeasuredComposerContentHeight({
        text: currentText,
        nativeContentHeight: event.nativeEvent.contentSize.height,
        verticalPadding: verticalPaddingRef.current,
        fontScale: fontScaleRef.current
      })
      lastNativeMeasuredTextRef.current = currentText
      lastNativeMeasuredHeightRef.current = resolved
      applyContentHeight(resolved, isExpandedRef.current, false)
    },
    [applyContentHeight, textRef]
  )

  const resetHeightAfterSend = useCallback(() => {
    lastNativeMeasuredTextRef.current = ''
    lastNativeMeasuredHeightRef.current = INPUT_MIN_HEIGHT
    contentHeightRef.current = INPUT_MIN_HEIGHT
    setInputScrollEnabled(false)
    animateInputHeight(INPUT_MIN_HEIGHT, true)
  }, [animateInputHeight])

  const toggleExpand = useCallback(() => {
    if (!isExpandedRef.current) {
      onBeforeExpand?.()
    }
    setIsExpanded((prev) => !prev)
  }, [onBeforeExpand, setIsExpanded])

  const showExpandToggle = shouldShowComposerExpandToggle({
    isExpanded,
    text,
    contentHeight: Math.max(contentHeightRef.current, inputHeight)
  })

  return {
    inputHeight,
    inputScrollEnabled,
    inputHeightSv,
    showExpandToggle,
    handleInputFrameLayout,
    handleContentSizeChange,
    resetHeightAfterSend,
    toggleExpand
  }
}
