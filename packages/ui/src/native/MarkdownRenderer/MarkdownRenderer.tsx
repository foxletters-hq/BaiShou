import React, { useCallback, useMemo, useRef, useState } from 'react'
import { NativeImagePreviewModal } from '../DiaryEditor/NativeImagePreviewModal'
import type { DiaryHeadingColorsMap } from '../../shared/diary-heading-colors.util'
import { LegacyMarkdownRenderer } from './LegacyMarkdownRenderer'
import {
  prepareNativeStreamdownMarkdown,
  preserveChatDisplayNewlines
} from './streamdown-markdown.util'

export type MarkdownRendererVariant = 'default' | 'chat' | 'ancillary' | 'preview'

export interface MarkdownRendererProps {
  content: string
  style?: object
  /** 流式进行中：commonmark + 稳定 selectable，减轻块级重排闪烁 */
  isStreaming?: boolean
  /** Gemini 风格流式尾部渐显字符窗口长度 */
  streamingTailFadeChars?: number
  /** chat：气泡正文；ancillary：思考块等附属内容 */
  variant?: MarkdownRendererVariant
  /** 主线程同步 remend，避免首帧高度与点击后布局突变 */
  preferSyncRemend?: boolean
  /** 覆盖默认可选行为；阅读页可关闭以减轻点击时原生选区抖动 */
  selectable?: boolean
  /** 将 attachment/xxx 转为可加载的 file:// URI */
  resolveImageUri?: (src: string) => string | null | undefined
  /** 异步解析 attachment/xxx（Android 外部存储需 data: URI） */
  loadImageUri?: (src: string) => Promise<string | null>
  /** 点击内置预览时按原图尺寸异步升级 URI（如列表缩略图升级为高清 preview） */
  loadPreviewImageUri?: (src: string) => Promise<string | null>
  onShareImage?: (uri: string) => Promise<void> | void
  onImagePress?: (src: string, resolvedUri: string) => void
  /** 是否启用点击图片弹出大图预览器（默认 true；卡片摘要等预览态传 false 让点击穿透给外层容器） */
  enableImagePreview?: boolean
  /** 自定义标题颜色映射（h1–h6 → #rrggbb） */
  headingColors?: DiaryHeadingColorsMap
}

/**
 * 移动端 Markdown 全程走 Legacy。
 * 日记卡片预览若走另一套原生渲染，会在卡片挂载时抛 Property 'Platform' doesn't exist，
 * 并少报高度裁切正文。
 */
export const MarkdownRenderer: React.FC<MarkdownRendererProps> = React.memo((props) => {
  const {
    content,
    variant = 'default',
    resolveImageUri,
    loadPreviewImageUri,
    onShareImage,
    onImagePress,
    enableImagePreview = true
  } = props
  const [builtinPreviewUri, setBuiltinPreviewUri] = useState<string | null>(null)
  const previewReqIdRef = useRef(0)
  const useTrailingMargin = variant === 'chat' || variant === 'ancillary'

  const handleBuiltinImagePress = useCallback(
    (src: string, resolvedUri: string) => {
      const reqId = ++previewReqIdRef.current
      setBuiltinPreviewUri(resolvedUri)
      if (!loadPreviewImageUri) return
      void loadPreviewImageUri(src)
        .then((highRes) => {
          if (previewReqIdRef.current === reqId && highRes) {
            setBuiltinPreviewUri(highRes)
          }
        })
        .catch(() => {})
    },
    [loadPreviewImageUri]
  )

  const handleCloseBuiltinPreview = useCallback(() => {
    previewReqIdRef.current += 1
    setBuiltinPreviewUri(null)
  }, [])

  const wrappedOnShareImage = useMemo<((uri: string) => Promise<void>) | undefined>(
    () =>
      onShareImage
        ? (uri: string) => Promise.resolve(onShareImage(uri)).then(() => undefined)
        : undefined,
    [onShareImage]
  )

  const effectiveImagePress = enableImagePreview
    ? (onImagePress ?? handleBuiltinImagePress)
    : undefined

  const displayContent = useMemo(() => {
    const isChatLike = variant === 'chat' || variant === 'ancillary'
    const prepared = prepareNativeStreamdownMarkdown(content, resolveImageUri, {
      chat: isChatLike
    })
    return useTrailingMargin ? preserveChatDisplayNewlines(prepared) : prepared
  }, [content, resolveImageUri, useTrailingMargin, variant])

  if (!displayContent) return null

  return (
    <>
      <LegacyMarkdownRenderer
        {...props}
        content={displayContent}
        enableImagePreview={enableImagePreview}
        onImagePress={effectiveImagePress}
      />
      {enableImagePreview && !onImagePress && builtinPreviewUri ? (
        <NativeImagePreviewModal
          uri={builtinPreviewUri}
          onClose={handleCloseBuiltinPreview}
          onShareImage={wrappedOnShareImage}
        />
      ) : null}
    </>
  )
})
