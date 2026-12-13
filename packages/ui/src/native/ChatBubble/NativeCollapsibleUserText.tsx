import React, { useCallback, useMemo, useState } from 'react'
import {
  View,
  Text,
  Pressable,
  type NativeSyntheticEvent,
  type TextLayoutEventData
} from 'react-native'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp } from 'lucide-react-native'
import {
  USER_MESSAGE_COLLAPSED_LINES,
  shouldCollapseUserMessage
} from '../../shared/chat-bubble/user-message-collapse.util'
import { chatBubbleStyles as styles } from './chat-bubble.styles'

/**
 * 折叠态末尾几行的逐行不透明度：直接作用在文字本身，
 * 不再叠加纯色遮罩，因此在半透明磨砂气泡 / 自定义聊天壁纸上也不会出现突兀的色块。
 */
const COLLAPSED_TAIL_LINE_OPACITIES = [0.62, 0.26] as const

interface NativeCollapsibleUserTextProps {
  messageKey: string
  text: string
  textColor: string
  toggleIconColor: string
}

function stripTrailingNewline(line: string): string {
  return line.replace(/\r?\n$/, '')
}

export const NativeCollapsibleUserText: React.FC<NativeCollapsibleUserTextProps> = ({
  messageKey,
  text,
  textColor,
  toggleIconColor
}) => {
  const { t } = useTranslation()
  const [expandedForKey, setExpandedForKey] = useState<string | null>(null)
  const [measured, setMeasured] = useState<{ text: string; lines: string[] } | null>(null)
  const canCollapse = useMemo(() => shouldCollapseUserMessage(text, 'mobile'), [text])
  const isExpanded = expandedForKey === messageKey
  const isCollapsed = canCollapse && !isExpanded

  const handleMeasureLayout = useCallback(
    (e: NativeSyntheticEvent<TextLayoutEventData>) => {
      const lines = e.nativeEvent.lines.map((line) => line.text)
      setMeasured((prev) =>
        prev &&
        prev.text === text &&
        prev.lines.length === lines.length &&
        prev.lines.every((l, i) => l === lines[i])
          ? prev
          : { text, lines }
      )
    },
    [text]
  )

  const collapsedSegments = useMemo(() => {
    if (!measured || measured.text !== text) return null
    const visible = measured.lines.slice(0, USER_MESSAGE_COLLAPSED_LINES)
    if (visible.length < USER_MESSAGE_COLLAPSED_LINES) return null
    const tailCount = COLLAPSED_TAIL_LINE_OPACITIES.length
    const head = visible.slice(0, visible.length - tailCount).join('')
    const tail = visible.slice(visible.length - tailCount).map(stripTrailingNewline)
    return { head: stripTrailingNewline(head), tail }
  }, [measured, text])

  if (!canCollapse) {
    return (
      <Text style={[styles.text, { color: textColor }]} selectable>
        {text}
      </Text>
    )
  }

  const handleToggle = () => setExpandedForKey((prev) => (prev === messageKey ? null : messageKey))

  /** 折叠态：整块底部渐隐区都可点击展开；展开态：正文下方居中小箭头收起 */
  const toggle = (
    <Pressable
      onPress={handleToggle}
      accessibilityRole="button"
      accessibilityState={{ expanded: isExpanded }}
      accessibilityLabel={isExpanded ? t('common.collapse', '收起') : t('common.expand', '展开')}
      hitSlop={isExpanded ? { top: 8, bottom: 8, left: 24, right: 24 } : undefined}
      style={({ pressed }) => [
        isCollapsed ? styles.userCollapseTapZone : styles.userCollapseTapZoneExpanded,
        { opacity: pressed ? 0.55 : 1 }
      ]}
    >
      {isExpanded ? (
        <ChevronUp size={16} color={toggleIconColor} strokeWidth={2.4} />
      ) : (
        <ChevronDown size={16} color={toggleIconColor} strokeWidth={2.4} />
      )}
    </Pressable>
  )

  return (
    <View style={styles.userTextCollapsibleWrap}>
      {/* 隐藏测量层：拿到真实换行结果，用于逐行渐隐 */}
      <Text
        style={[styles.text, styles.userTextMeasure]}
        onTextLayout={handleMeasureLayout}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
      >
        {text}
      </Text>

      {!isCollapsed ? (
        <Text style={[styles.text, { color: textColor }]} selectable>
          {text}
        </Text>
      ) : collapsedSegments ? (
        <View>
          {collapsedSegments.head ? (
            <Text style={[styles.text, { color: textColor }]} selectable>
              {collapsedSegments.head}
            </Text>
          ) : null}
          {collapsedSegments.tail.map((line, i) => (
            <Text
              key={i}
              style={[
                styles.text,
                { color: textColor, opacity: COLLAPSED_TAIL_LINE_OPACITIES[i] ?? 0.26 }
              ]}
              numberOfLines={1}
              ellipsizeMode="clip"
            >
              {line}
            </Text>
          ))}
        </View>
      ) : (
        <Text
          style={[styles.text, { color: textColor }]}
          numberOfLines={USER_MESSAGE_COLLAPSED_LINES}
          ellipsizeMode="clip"
        >
          {text}
        </Text>
      )}

      {toggle}
    </View>
  )
}
