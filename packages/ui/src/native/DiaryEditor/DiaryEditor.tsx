import { useTranslation } from 'react-i18next'
import React, {
  forwardRef,
  useState,
  useRef,
  useEffect,
  useCallback,
  useImperativeHandle,
  useMemo
} from 'react'
import { View, Keyboard, LayoutAnimation, Platform, type LayoutChangeEvent } from 'react-native'
import { MarkdownToolbar } from '../MarkdownToolbar/MarkdownToolbar'
import type { MarkdownToolbarToolId } from '../MarkdownToolbar/markdown-toolbar.types'
import { ShimmerLoadingText } from '../ShimmerLoadingText'
import { useNativeTheme } from '../theme'
import { useKeyboardHeight } from '../hooks/useKeyboardHeight'
import {
  NativeDiaryCodeMirrorEditor,
  type NativeDiaryCodeMirrorEditorHandle,
  type DiaryEditorWebViewDocument
} from './NativeDiaryCodeMirrorEditor'
import { NativeImagePreviewModal, type NativeShareImageHandler } from './NativeImagePreviewModal'
import { useDialog } from '../Dialog'
import type {
  DiaryTagColorRegistry,
  DiaryCmImageActionPayload,
  DiaryCmPastedImageItem,
  DiaryCmTheme
} from '../../shared/diary-codemirror/types'
import { countDiaryNetWords } from '@baishou/shared'
import { TableChromeBottomSheet } from './TableChromeBottomSheet'
import { DiaryEditorChrome } from './DiaryEditorChrome'
import { DiaryHistoryModal } from './DiaryHistoryModal'
import type {
  DiaryHistoryPreviewResult,
  DiaryHistoryRetentionUpdateResult,
  DiaryHistoryVersionItem
} from './diary-history.types'
import { useDiaryEditorInsert } from './useDiaryEditorInsert'
import { useDiaryEditorTableSheet } from './useDiaryEditorTableSheet'
import { diaryEditorStyles as styles } from './diary-editor.styles'

export interface DiaryEditorHandle {
  flushContent: () => Promise<string>
  replaceContent: (content: string) => void
}

interface DiaryEditorProps {
  content: string
  /** 权威外部数据源替换计数（如恢复历史快照、加载远端更新），变化时强制同步至 WebView */
  externalContentRevision?: number
  /** 同步或磁盘附件更新计数，变化时清除失败态并重试解析未加载图片 */
  attachmentRefreshRevision?: number
  tags: string[]
  selectedDate: Date
  title?: string
  onTitleChange?: (title: string) => void
  onGenerateTitle?: () => void
  isGeneratingTitle?: boolean
  isSummaryMode?: boolean
  weather?: string
  mood?: string
  isFavorite?: boolean
  onDirty?: () => void
  onContentChange: (content: string) => void
  onTagsChange: (tags: string[]) => void
  tagColorRegistry?: DiaryTagColorRegistry
  onDateChange: (date: Date) => void
  onWeatherChange?: (weather: string) => void
  onMoodChange?: (mood: string) => void
  onFavoriteChange?: (isFavorite: boolean) => void
  onSave?: (content: string, tags: string[], date: Date) => void
  onCancel?: () => void
  savePhase?: 'idle' | 'saving' | 'leaving'
  isDirty?: boolean
  lastSavedAt?: Date | null
  headingColors?: DiaryCmTheme['headingColors']
  onShareImage?: NativeShareImageHandler | null
  onPickImages?: () => Promise<string[]>
  onPasteImages?: (images: DiaryCmPastedImageItem[]) => Promise<string[]>
  onPasteUnsupportedFile?: () => void
  pickingImages?: boolean
  editorWebViewSource: DiaryEditorWebViewDocument | null
  webViewActive?: boolean
  resolveAttachmentUrl?: (src: string) => Promise<string | null>
  markdownToolbarOrder?: MarkdownToolbarToolId[]
  onMarkdownToolbarOrderChange?: (order: MarkdownToolbarToolId[]) => void
  onReadAloud?: () => void
  isTtsPlaying?: boolean
  onLoadHistoryVersions?: (date: Date) => Promise<DiaryHistoryVersionItem[]>
  onPreviewHistoryVersion?: (
    version: DiaryHistoryVersionItem,
    date: Date
  ) => Promise<DiaryHistoryPreviewResult | null>
  onRestoreHistoryVersion?: (
    version: DiaryHistoryVersionItem,
    preview: DiaryHistoryPreviewResult,
    date: Date
  ) => Promise<void>
  historyMaxSnapshots?: number
  onChangeHistoryMaxSnapshots?: (
    nextMax: number
  ) => Promise<DiaryHistoryRetentionUpdateResult | void> | DiaryHistoryRetentionUpdateResult | void
  onDeleteHistoryVersion?: (version: DiaryHistoryVersionItem, date: Date) => Promise<void>
  onDeleteHistoryVersions?: (versions: DiaryHistoryVersionItem[], date: Date) => Promise<void>
}

/** 工具栏遮挡 + 额外留白，供 WebView 内计算安全滚动区域 */
const EDITOR_BOTTOM_SCROLL_INSET_BUFFER = 20
const CHAR_COUNT_DEBOUNCE_MS = 240
const NON_WHITESPACE_RE = /\S/

export const DiaryEditor = React.memo(
  forwardRef<DiaryEditorHandle, DiaryEditorProps>(function DiaryEditor(
    {
      content,
      externalContentRevision,
      attachmentRefreshRevision,
      tags,
      selectedDate,
      title = '',
      onTitleChange,
      onGenerateTitle,
      isGeneratingTitle = false,
      isSummaryMode = false,
      weather = '',
      mood = '',
      isFavorite = false,
      onDirty,
      onContentChange,
      onTagsChange: _onTagsChange,
      tagColorRegistry,
      onDateChange,
      onWeatherChange,
      onMoodChange,
      onFavoriteChange,
      onSave,
      onCancel,
      savePhase = 'idle',
      isDirty = false,
      lastSavedAt = null,
      headingColors,
      onShareImage,
      onPickImages,
      onPasteImages,
      onPasteUnsupportedFile,
      pickingImages = false,
      editorWebViewSource,
      webViewActive = true,
      resolveAttachmentUrl,
      markdownToolbarOrder,
      onMarkdownToolbarOrderChange,
      onReadAloud,
      isTtsPlaying = false,
      onLoadHistoryVersions,
      onPreviewHistoryVersion,
      onRestoreHistoryVersion,
      historyMaxSnapshots,
      onChangeHistoryMaxSnapshots,
      onDeleteHistoryVersion,
      onDeleteHistoryVersions
    },
    ref
  ) {
    const { t } = useTranslation()
    const { colors, isDark } = useNativeTheme()
    const dialog = useDialog()
    const [previewImageUri, setPreviewImageUri] = useState<string | null>(null)
    const [historyOpen, setHistoryOpen] = useState(false)
    const [internalRestoreRevision, setInternalRestoreRevision] = useState(0)
    const [selectedRange, setSelectedRange] = useState<{ start: number; end: number } | null>(null)
    const [toolbarHeight, setToolbarHeight] = useState(61)
    const [totalCharCount, setTotalCharCount] = useState(() => countDiaryNetWords(content || ''))
    const prevCountedLenRef = useRef(content.length)
    const editorRef = useRef<NativeDiaryCodeMirrorEditorHandle>(null)
    const keyboardInsetLockedRef = useRef(false)
    const toolbarInsertingRef = useRef(false)

    useImperativeHandle(
      ref,
      () => ({
        flushContent: async () => (await editorRef.current?.flushContent()) ?? content,
        replaceContent: (nextContent: string) => {
          editorRef.current?.replaceContent(nextContent)
        }
      }),
      [content]
    )

    useEffect(() => {
      const nextText = content || ''
      const lenDelta = Math.abs(nextText.length - prevCountedLenRef.current)
      if (nextText.length === 0 || prevCountedLenRef.current === 0 || lenDelta > 160) {
        prevCountedLenRef.current = nextText.length
        const nextCount = countDiaryNetWords(nextText)
        setTotalCharCount((prev) => (prev === nextCount ? prev : nextCount))
        return
      }
      const timer = setTimeout(() => {
        prevCountedLenRef.current = nextText.length
        const nextCount = countDiaryNetWords(nextText)
        setTotalCharCount((prev) => (prev === nextCount ? prev : nextCount))
      }, CHAR_COUNT_DEBOUNCE_MS)
      return () => clearTimeout(timer)
    }, [content])

    const { keyboardHeight, syncFromMetrics, resetKeyboard } = useKeyboardHeight({
      shouldIgnoreShow: () => keyboardInsetLockedRef.current,
      shouldIgnoreHide: () => toolbarInsertingRef.current,
      onHide: () => {
        keyboardInsetLockedRef.current = false
      }
    })

    useEffect(() => {
      resetKeyboard()
      return () => resetKeyboard()
    }, [resetKeyboard])

    const insert = useDiaryEditorInsert({
      content,
      editorRef,
      toolbarInsertingRef,
      syncFromMetrics
    })
    const tableSheet = useDiaryEditorTableSheet(keyboardInsetLockedRef)

    const handleUndo = useCallback(() => {
      insert.runEditorCommand(() => editorRef.current?.undo())
    }, [insert])

    const handleRedo = useCallback(() => {
      insert.runEditorCommand(() => editorRef.current?.redo())
    }, [insert])

    const handleToggleMark = useCallback(
      (marker: '**' | '*' | '`' | '~~') => {
        insert.runEditorCommand(() => editorRef.current?.toggleMarkdownMark(marker))
      },
      [insert]
    )

    const handlePickImages = useCallback(() => {
      if (!onPickImages) return
      void (async () => {
        await editorRef.current?.flushContent()
        const anchor = { ...insert.selectionRef.current }
        const markdowns = await onPickImages()
        if (!markdowns.length) return
        const block = (markdowns.length > 1 ? '\n\n' : '') + markdowns.join('\n\n') + '\n'
        insert.insertAtPosition(anchor.start, anchor.end, block)
      })()
    }, [insert, onPickImages])

    const handlePasteImages = useCallback(
      (images: DiaryCmPastedImageItem[]) => {
        if (!onPasteImages || !images.length) return
        void (async () => {
          await editorRef.current?.flushContent()
          const anchor = { ...insert.selectionRef.current }
          const markdowns = await onPasteImages(images)
          if (!markdowns.length) return
          const block = (markdowns.length > 1 ? '\n\n' : '') + markdowns.join('\n\n') + '\n'
          insert.insertAtPosition(anchor.start, anchor.end, block)
        })()
      },
      [insert, onPasteImages]
    )

    const handleSelectionChange = useCallback(
      (start: number, end: number) => {
        if (toolbarInsertingRef.current) return
        insert.syncSelection({ start, end })
        if (start === end) {
          setSelectedRange((prev) => (prev === null ? prev : null))
          return
        }
        setSelectedRange((prev) =>
          prev && prev.start === start && prev.end === end ? prev : { start, end }
        )
      },
      [insert]
    )

    const snapKeyboardChromeAway = useCallback(() => {
      keyboardInsetLockedRef.current = true
      LayoutAnimation.configureNext(
        LayoutAnimation.create(0, LayoutAnimation.Types.linear, 'opacity')
      )
      resetKeyboard()
      editorRef.current?.blur()
      Keyboard.dismiss()
    }, [resetKeyboard])

    const handleImagePreview = useCallback((_srcRaw: string, resolvedUrl: string) => {
      setPreviewImageUri(resolvedUrl)
    }, [])

    const handleImageAction = useCallback(
      (payload: DiaryCmImageActionPayload) => {
        if (payload.action !== 'delete') return
        void dialog
          .confirm(t('diary.delete_image_confirm', '确定删除这张图片吗？'), {
            confirmText: t('common.delete', '删除'),
            cancelText: t('common.cancel', '取消'),
            destructive: true
          })
          .then((confirmed) => {
            if (confirmed) {
              editorRef.current?.deleteRange(payload.from, payload.to)
            }
          })
      },
      [dialog, t]
    )

    const toolbarDockBottom = keyboardHeight
    const handleDismissEditorKeyboard = useCallback(() => {
      Keyboard.dismiss()
    }, [])
    const handleEditorFocus = useCallback(() => {
      keyboardInsetLockedRef.current = false
      if (Platform.OS === 'android') {
        requestAnimationFrame(syncFromMetrics)
      }
    }, [syncFromMetrics])
    const handleToolbarLayout = useCallback((e: LayoutChangeEvent) => {
      const h = e.nativeEvent.layout.height
      if (h > 0) setToolbarHeight((prev) => (prev === h ? prev : h))
    }, [])
    const handleInsertTimestamp = useCallback(() => {
      insert.handleInsertTimestamp()
    }, [insert])
    const handleCloseImagePreview = useCallback(() => {
      setPreviewImageUri(null)
    }, [])
    const handleCloseHistory = useCallback(() => {
      setHistoryOpen(false)
    }, [])
    const saveArgsRef = useRef({ onSave, content, tags, selectedDate })
    saveArgsRef.current = { onSave, content, tags, selectedDate }
    const handleChromeSave = useCallback(() => {
      void (async () => {
        const flushed = (await editorRef.current?.flushContent()) ?? saveArgsRef.current.content
        const cur = saveArgsRef.current
        cur.onSave?.(flushed, cur.tags, cur.selectedDate)
      })()
    }, [])
    const hasSpeakableContent = NON_WHITESPACE_RE.test(content) || isDirty
    const selectedCharCount = useMemo(() => {
      if (!selectedRange) return 0
      const start = Math.max(0, Math.min(selectedRange.start, content.length))
      const end = Math.max(start, Math.min(selectedRange.end, content.length))
      return end > start ? countDiaryNetWords(content.slice(start, end)) : 0
    }, [content, selectedRange])
    const hasHistoryFeature = Boolean(
      !isSummaryMode && onLoadHistoryVersions && onPreviewHistoryVersion && onRestoreHistoryVersion
    )
    const handleOpenHistory = useCallback(() => {
      void (async () => {
        await editorRef.current?.flushContent()
        editorRef.current?.blur()
        Keyboard.dismiss()
        setHistoryOpen(true)
      })()
    }, [])
    const handleRestoreVersionWithSync = useCallback(
      async (
        version: DiaryHistoryVersionItem,
        preview: DiaryHistoryPreviewResult,
        date: Date
      ): Promise<void> => {
        if (!onRestoreHistoryVersion) return
        await onRestoreHistoryVersion(version, preview, date)
        if (externalContentRevision === undefined) {
          setInternalRestoreRevision((n) => n + 1)
        }
      },
      [externalContentRevision, onRestoreHistoryVersion]
    )
    const effectiveExternalRevision = externalContentRevision ?? internalRestoreRevision
    const editorPlaceholder = t('diary.tag_editor_hint', '首行输入 #标签 后按回车，再写正文…')
    const editorLoadingLabel = isSummaryMode
      ? t('summary.loading_summary', '正在加载总结…')
      : t('diary.loading_diary', '正在加载日记…')

    return (
      <View style={[styles.container, { backgroundColor: colors.bgSurface }]}>
        <DiaryEditorChrome
          colors={colors}
          isDark={isDark}
          isSummaryMode={isSummaryMode}
          selectedDate={selectedDate}
          onDateChange={onDateChange}
          savePhase={savePhase}
          isDirty={isDirty}
          lastSavedAt={lastSavedAt}
          weather={weather}
          mood={mood}
          isFavorite={isFavorite}
          title={title}
          onTitleChange={onTitleChange}
          onGenerateTitle={onGenerateTitle}
          isGeneratingTitle={isGeneratingTitle}
          totalCharCount={totalCharCount}
          selectedCharCount={selectedCharCount}
          hasSpeakableContent={hasSpeakableContent}
          isTtsPlaying={isTtsPlaying}
          onCancel={onCancel}
          onSave={handleChromeSave}
          onWeatherChange={onWeatherChange}
          onMoodChange={onMoodChange}
          onFavoriteChange={onFavoriteChange}
          onReadAloud={onReadAloud}
          onOpenHistory={hasHistoryFeature ? handleOpenHistory : undefined}
          snapKeyboardChromeAway={snapKeyboardChromeAway}
        />

        <View style={styles.editorBody}>
          <View style={styles.editorPane}>
            {editorWebViewSource ? (
              <NativeDiaryCodeMirrorEditor
                ref={editorRef}
                editorWebViewSource={editorWebViewSource}
                active={webViewActive}
                content={content}
                externalContentRevision={effectiveExternalRevision}
                attachmentRefreshRevision={attachmentRefreshRevision}
                editable
                placeholder={editorPlaceholder}
                onDirty={onDirty}
                onChange={onContentChange}
                onSelectionChange={handleSelectionChange}
                onFocus={handleEditorFocus}
                onImagePreview={handleImagePreview}
                onImageAction={handleImageAction}
                onPasteImages={onPasteImages ? handlePasteImages : undefined}
                onPasteUnsupportedFile={onPasteUnsupportedFile}
                resolveAttachmentUrl={resolveAttachmentUrl}
                tagColorRegistry={tagColorRegistry}
                headingColors={headingColors}
                keyboardInset={keyboardHeight}
                bottomScrollInset={toolbarHeight + EDITOR_BOTTOM_SCROLL_INSET_BUFFER}
                bottomAccessoryHeight={toolbarHeight}
                loadingLabel={editorLoadingLabel}
                fillViewport
                style={styles.editorFill}
                onDismissKeyboard={handleDismissEditorKeyboard}
                onTableSheetRequest={tableSheet.handleTableSheetRequest}
              />
            ) : (
              <ShimmerLoadingText
                visible
                mode="inline"
                label={editorLoadingLabel}
                bottomOffset={toolbarHeight}
                fadeInMs={0}
              />
            )}
          </View>

          {tableSheet.tableSheet ? (
            <TableChromeBottomSheet
              visible
              title={tableSheet.tableSheet.title}
              sections={tableSheet.tableSheet.sections}
              bottomOffset={toolbarDockBottom}
              onPick={(itemId) => void tableSheet.handleTableSheetPick(itemId)}
              onDismiss={tableSheet.closeTableSheet}
            />
          ) : null}

          <View
            style={[styles.toolbarDock, { bottom: toolbarDockBottom }]}
            onLayout={handleToolbarLayout}
          >
            <MarkdownToolbar
              onInsertText={insert.handleInsertText}
              onInsertTimestamp={handleInsertTimestamp}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onToggleMark={handleToggleMark}
              onPickImages={onPickImages ? handlePickImages : undefined}
              pickingImages={pickingImages}
              toolOrder={markdownToolbarOrder}
              onToolOrderChange={onMarkdownToolbarOrderChange}
            />
          </View>
        </View>

        {previewImageUri ? (
          <NativeImagePreviewModal
            uri={previewImageUri}
            onClose={handleCloseImagePreview}
            onShareImage={onShareImage}
          />
        ) : null}

        {historyOpen &&
        hasHistoryFeature &&
        onLoadHistoryVersions &&
        onPreviewHistoryVersion &&
        onRestoreHistoryVersion ? (
          <DiaryHistoryModal
            visible={historyOpen}
            selectedDate={selectedDate}
            currentContent={content}
            onClose={handleCloseHistory}
            onLoadVersions={onLoadHistoryVersions}
            onPreviewVersion={onPreviewHistoryVersion}
            onRestoreVersion={handleRestoreVersionWithSync}
            maxSnapshots={historyMaxSnapshots}
            onChangeMaxSnapshots={onChangeHistoryMaxSnapshots}
            onDeleteVersion={onDeleteHistoryVersion}
            onDeleteVersions={onDeleteHistoryVersions}
          />
        ) : null}
      </View>
    )
  })
)
