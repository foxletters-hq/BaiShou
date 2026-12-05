import React from 'react'
import { View, Text, StyleSheet } from 'react-native'
import { useNativeTheme } from '../theme'
import { mobileTypography } from '../../theme/tokens'
import {
  MarkdownRenderer,
  type MarkdownRendererProps,
  type MarkdownRendererVariant
} from '../MarkdownRenderer/MarkdownRenderer'
import { useAgentStreamingReveal } from './useAgentStreamingReveal'

export interface AgentMarkdownRendererProps {
  content: string
  /** 流式进行中：启用缓冲渐进揭示与 Gemini 风格尾部渐变 */
  isStreaming?: boolean
  /** 可选流式渐显隔离作用域键（默认继承 AgentStreamingRevealScopeProvider） */
  revealScopeKey?: string | null
  variant?: MarkdownRendererVariant
  plainText?: boolean
  /** 开启原生文字长按选中与复制 */
  selectable?: boolean
  style?: MarkdownRendererProps['style']
  resolveImageUri?: MarkdownRendererProps['resolveImageUri']
  loadImageUri?: MarkdownRendererProps['loadImageUri']
  onImagePress?: MarkdownRendererProps['onImagePress']
  enableImagePreview?: MarkdownRendererProps['enableImagePreview']
}

/**
 * 移动端 Agent Markdown。
 * 流式期间按平滑节奏从缓冲释放文本，并对最新浮现的尾部文字施加 Gemini 风格透明度渐变。
 */
export const AgentMarkdownRenderer = React.memo(function AgentMarkdownRenderer({
  content,
  isStreaming = false,
  revealScopeKey,
  variant = 'chat',
  plainText = false,
  selectable,
  style,
  resolveImageUri,
  loadImageUri,
  onImagePress,
  enableImagePreview
}: AgentMarkdownRendererProps) {
  const { colors } = useNativeTheme()
  const { displayContent, streamingTailFadeChars } = useAgentStreamingReveal(
    content,
    isStreaming,
    revealScopeKey
  )

  if (plainText) {
    return (
      <Text
        selectable={selectable}
        style={[styles.plainText, { color: colors.textPrimary }, style as object]}
      >
        {content}
      </Text>
    )
  }

  if (!displayContent) return null

  return (
    <View style={styles.root}>
      <MarkdownRenderer
        content={displayContent}
        isStreaming={isStreaming}
        streamingTailFadeChars={streamingTailFadeChars}
        variant={variant}
        selectable={selectable}
        style={style}
        resolveImageUri={resolveImageUri}
        loadImageUri={loadImageUri}
        onImagePress={onImagePress}
        enableImagePreview={enableImagePreview}
      />
    </View>
  )
})

const styles = StyleSheet.create({
  root: {
    alignSelf: 'stretch',
    width: '100%'
  },
  plainText: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 22
  }
})
