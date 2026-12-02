import React, { useMemo } from 'react'
import { View, Text, StyleSheet } from 'react-native'
import Markdown, { MarkdownIt } from 'react-native-markdown-display'
import { useNativeTheme } from '../theme'
import {
  parseImageSrcWithoutWidth,
  stripImageWidthInMarkdown
} from '../DiaryEditor/diary-image-markdown.util'
import { sharedTokens } from '../../theme/tokens'
import { NativeMarkdownImage } from './NativeMarkdownImage'
import { LegacyCodeFenceBlock } from './LegacyCodeFenceBlock'
import { useMarkdownLinkPress } from './useMarkdownLinkPress'
import {
  buildStreamingMarkdownRules,
  createStreamingElementMemoizer,
  getStableAstNodeKey,
  type MarkdownAstNodeLike,
  type StreamingElementMemoizer,
  type StreamingLeafCache
} from './legacy-markdown-streaming-tail'
import { buildLegacyMarkdownStyles } from './legacy-markdown.styles'
import { splitStreamingMarkdownBlocks } from '../AgentMarkdown/agent-markdown-stream.util'
import { paragraphHasImageDescendant } from './streamdown-markdown.util'
import { normalizeDiaryHeadingColors } from '../../shared/diary-heading-colors.util'
import type { MarkdownRendererProps } from './MarkdownRenderer'

const SHARED_MARKDOWN_IT = MarkdownIt({
  typographer: true,
  breaks: true
})

interface ImageCallbacksSnapshot {
  resolveImageUri?: MarkdownRendererProps['resolveImageUri']
  loadImageUri?: MarkdownRendererProps['loadImageUri']
  onImagePress?: MarkdownRendererProps['onImagePress']
  enableImagePreview: boolean
}

interface LegacyMarkdownBlockProps {
  content: string
  markdownStyles: ReturnType<typeof buildLegacyMarkdownStyles>
  markdownit: typeof SHARED_MARKDOWN_IT
  variant: NonNullable<MarkdownRendererProps['variant']>
  selectable?: boolean
  defaultBodyColor: string
  streamingTailFadeChars: number
  keepLastBlockMargin: boolean
  handleLinkPress: (url: string) => boolean
  imageCallbacksRef: React.MutableRefObject<ImageCallbacksSnapshot>
}

const LegacyMarkdownBlock = React.memo(function LegacyMarkdownBlock({
  content,
  markdownStyles,
  markdownit,
  variant,
  selectable,
  defaultBodyColor,
  streamingTailFadeChars,
  keepLastBlockMargin,
  handleLinkPress,
  imageCallbacksRef
}: LegacyMarkdownBlockProps) {
  const tailFadeCharsRef = React.useRef(streamingTailFadeChars)
  tailFadeCharsRef.current = streamingTailFadeChars
  const prevContentRef = React.useRef(content)
  const prevTailFadeCharsRef = React.useRef(streamingTailFadeChars)
  const tailDrainRevisionRef = React.useRef(0)
  if (
    prevContentRef.current === content &&
    prevTailFadeCharsRef.current !== streamingTailFadeChars
  ) {
    tailDrainRevisionRef.current += 1
  }
  prevContentRef.current = content
  prevTailFadeCharsRef.current = streamingTailFadeChars
  const tailDrainRevision = tailDrainRevisionRef.current

  const cacheScope = `${variant}:${defaultBodyColor}:${selectable === true ? '1' : selectable === false ? '0' : 'u'}`
  const cacheScopeRef = React.useRef(cacheScope)
  const memoizerRef = React.useRef<StreamingElementMemoizer | null>(null)
  const leafCacheRef = React.useRef<StreamingLeafCache | null>(null)
  if (cacheScopeRef.current !== cacheScope || !memoizerRef.current || !leafCacheRef.current) {
    cacheScopeRef.current = cacheScope
    memoizerRef.current = createStreamingElementMemoizer()
    leafCacheRef.current = new Map()
  }

  const rules = useMemo(() => {
    const memoizer = memoizerRef.current!
    const leafCache = leafCacheRef.current!
    const previewTextRules =
      variant === 'preview'
        ? {
            text: (
              node: { key: string; content: string },
              _children: unknown,
              _parent: unknown,
              styles: { text?: object },
              inheritedStyles: object = {}
            ) => (
              <Text key={node.key} style={[inheritedStyles, styles.text]} selectable={false}>
                {node.content}
              </Text>
            ),
            textgroup: (
              node: { key: string },
              children: React.ReactNode,
              _parent: unknown,
              styles: { textgroup?: object }
            ) => (
              <Text key={node.key} style={styles.textgroup} selectable={false}>
                {children}
              </Text>
            ),
            hardbreak: (
              node: { key: string },
              _children: unknown,
              _parent: unknown,
              styles: { hardbreak?: object }
            ) => (
              <Text key={node.key} style={styles.hardbreak} selectable={false}>
                {'\n'}
              </Text>
            ),
            softbreak: (
              node: { key: string },
              _children: unknown,
              _parent: unknown,
              styles: { softbreak?: object }
            ) => (
              <Text key={node.key} style={styles.softbreak} selectable={false}>
                {'\n'}
              </Text>
            )
          }
        : {}

    const isLastBlockChild = (
      node: { key: string },
      parentNodes?: Array<{ children?: Array<{ key: string }> }>
    ) => {
      if (keepLastBlockMargin) return false
      const parent = parentNodes?.[0]
      if (!parent?.children || parent.children.length === 0) return false
      return parent.children[parent.children.length - 1]?.key === node.key
    }

    const blockRules = {
      paragraph: (
        node: MarkdownAstNodeLike & { key: string },
        children: React.ReactNode,
        parentNodes: Array<{ key?: string; index?: number; children?: Array<{ key: string }> }>,
        styles: { _VIEW_SAFE_paragraph?: object }
      ) => {
        const isLast = isLastBlockChild(node, parentNodes)
        const stableKey = getStableAstNodeKey(node, parentNodes as MarkdownAstNodeLike[])
        const paragraphStyle = paragraphHasImageDescendant(node)
          ? [styles._VIEW_SAFE_paragraph, legacyStyles.paragraphWithImages]
          : styles._VIEW_SAFE_paragraph
        return memoizer.memoizeContainer(stableKey, children, paragraphStyle, isLast, () => (
          <View key={stableKey} style={[paragraphStyle, isLast ? legacyStyles.lastBlock : null]}>
            {children}
          </View>
        ))
      },
      blockquote: (
        node: { key: string; index?: number; type?: string },
        children: React.ReactNode,
        parentNodes: Array<{ key?: string; index?: number; children?: Array<{ key: string }> }>,
        styles: { _VIEW_SAFE_blockquote?: object }
      ) => {
        const isLast = isLastBlockChild(node, parentNodes)
        const stableKey = getStableAstNodeKey(node, parentNodes as MarkdownAstNodeLike[])
        return memoizer.memoizeContainer(
          stableKey,
          children,
          styles._VIEW_SAFE_blockquote,
          isLast,
          () => (
            <View
              key={stableKey}
              style={[styles._VIEW_SAFE_blockquote, isLast ? legacyStyles.lastBlock : null]}
            >
              {children}
            </View>
          )
        )
      }
    }

    const renderCodeFenceRule = (
      node: {
        key: string
        content?: string
        sourceInfo?: string
        info?: string
        index?: number
        type?: string
      },
      _children: React.ReactNode,
      parentNodes: Array<{ key?: string; index?: number; children?: Array<{ key: string }> }>
    ) => (
      <LegacyCodeFenceBlock
        key={getStableAstNodeKey(node, parentNodes as MarkdownAstNodeLike[])}
        code={node.content ?? ''}
        language={node.sourceInfo || node.info}
        variant={variant}
        isLast={isLastBlockChild(node, parentNodes)}
      />
    )

    const imageRule = {
      image: (
        node: { key: string; attributes: { src?: string; alt?: string } },
        _children: unknown,
        _parent: unknown,
        _styles: { image?: object }
      ) => {
        const rawSrc = parseImageSrcWithoutWidth(node.attributes.src ?? '')
        const {
          resolveImageUri: currentResolve,
          loadImageUri: currentLoad,
          onImagePress: currentPress,
          enableImagePreview: currentEnablePreview
        } = imageCallbacksRef.current
        const syncUri = currentResolve?.(rawSrc) ?? rawSrc
        const imageStyle = [
          legacyStyles.image,
          variant === 'preview' ? legacyStyles.imagePreview : null,
          legacyStyles.imageBlock
        ]

        return (
          <NativeMarkdownImage
            key={node.key}
            rawSrc={rawSrc}
            alt={node.attributes.alt}
            imageStyle={imageStyle}
            syncUri={syncUri}
            loadImageUri={currentLoad}
            onPress={currentEnablePreview ? currentPress : undefined}
          />
        )
      }
    }

    const streamingRules =
      variant !== 'preview'
        ? buildStreamingMarkdownRules({
            tailFadeCharsRef,
            defaultTextColor: defaultBodyColor,
            selectable,
            memoizer,
            leafCache,
            revision: tailDrainRevision
          })
        : {}

    return {
      ...streamingRules,
      ...blockRules,
      fence: renderCodeFenceRule,
      code_block: renderCodeFenceRule,
      ...previewTextRules,
      ...imageRule
    }
  }, [
    defaultBodyColor,
    imageCallbacksRef,
    keepLastBlockMargin,
    selectable,
    tailDrainRevision,
    variant
  ])

  return (
    <Markdown
      style={markdownStyles}
      rules={rules}
      markdownit={markdownit}
      onLinkPress={handleLinkPress}
    >
      {content}
    </Markdown>
  )
})

/** 异步 attachment 图片等场景回退到 react-native-markdown-display */
export const LegacyMarkdownRenderer: React.FC<MarkdownRendererProps> = React.memo(
  function LegacyMarkdownRenderer({
    content,
    style,
    variant = 'default',
    selectable,
    streamingTailFadeChars = 0,
    resolveImageUri,
    loadImageUri,
    onImagePress,
    enableImagePreview = true,
    headingColors
  }) {
    const { colors } = useNativeTheme()
    const { isIgnoredHref } = useMarkdownLinkPress()
    const defaultBodyColor = variant === 'ancillary' ? colors.textSecondary : colors.textPrimary
    const h1 = headingColors?.h1
    const h2 = headingColors?.h2
    const h3 = headingColors?.h3
    const h4 = headingColors?.h4
    const h5 = headingColors?.h5
    const h6 = headingColors?.h6
    const normalizedHeadingColors = useMemo(
      () => normalizeDiaryHeadingColors({ h1, h2, h3, h4, h5, h6 }),
      [h1, h2, h3, h4, h5, h6]
    )
    const markdownStyles = useMemo(
      () => buildLegacyMarkdownStyles(colors, variant, normalizedHeadingColors),
      [colors, variant, normalizedHeadingColors]
    )
    const displayContent = useMemo(
      () => stripImageWidthInMarkdown(content.replace(/\u200B/g, '')),
      [content]
    )
    const imageCallbacksRef = React.useRef<ImageCallbacksSnapshot>({
      resolveImageUri,
      loadImageUri,
      onImagePress,
      enableImagePreview
    })
    imageCallbacksRef.current = {
      resolveImageUri,
      loadImageUri,
      onImagePress,
      enableImagePreview
    }
    const handleLinkPress = React.useCallback((url: string) => !isIgnoredHref(url), [isIgnoredHref])

    const blocks = useMemo(() => {
      if (variant !== 'chat' && variant !== 'ancillary') {
        return [displayContent]
      }
      const split = splitStreamingMarkdownBlocks(displayContent)
      return split.length > 0 ? split : [displayContent]
    }, [displayContent, variant])

    const blockFadeChars = useMemo(() => {
      if (streamingTailFadeChars <= 0) return null
      if (blocks.length === 1) return [streamingTailFadeChars]
      const fades = new Array<number>(blocks.length).fill(0)
      let remaining = streamingTailFadeChars
      for (let i = blocks.length - 1; i >= 0 && remaining > 0; i--) {
        const take = Math.min(blocks[i]!.length, remaining)
        fades[i] = take
        remaining -= take
      }
      return fades
    }, [blocks, streamingTailFadeChars])

    return (
      <View
        style={[
          variant === 'default' ? legacyStyles.containerDefault : legacyStyles.containerCompact,
          style
        ]}
      >
        {blocks.map((block, index) => (
          <LegacyMarkdownBlock
            key={index}
            content={block}
            markdownStyles={markdownStyles}
            markdownit={SHARED_MARKDOWN_IT}
            variant={variant}
            selectable={selectable}
            defaultBodyColor={defaultBodyColor}
            streamingTailFadeChars={blockFadeChars ? (blockFadeChars[index] ?? 0) : 0}
            keepLastBlockMargin={index < blocks.length - 1}
            handleLinkPress={handleLinkPress}
            imageCallbacksRef={imageCallbacksRef}
          />
        ))}
      </View>
    )
  }
)

const legacyStyles = StyleSheet.create({
  /** ScrollView 内勿用 flex:1，否则测高/测宽异常导致正文被裁切 */
  containerDefault: {
    alignSelf: 'stretch',
    width: '100%',
    minWidth: 0
  },
  containerCompact: {
    alignSelf: 'stretch',
    width: '100%'
  },
  lastBlock: {
    marginBottom: 0
  },
  paragraphWithImages: {
    flexDirection: 'column',
    flexWrap: 'nowrap',
    alignItems: 'stretch',
    gap: sharedTokens.spacing.xs
  },
  image: {
    width: '100%',
    maxHeight: 360,
    flex: 0,
    flexGrow: 0,
    flexShrink: 0,
    marginVertical: sharedTokens.spacing.xsPlus
  },
  imagePreview: {
    maxHeight: 168
  },
  imageBlock: {
    backgroundColor: 'transparent'
  }
})
