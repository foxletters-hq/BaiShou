import { useTranslation } from 'react-i18next'
import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react'
import { countDiaryNetWords, normalizeWeatherId, normalizeMoodId } from '@baishou/shared'
import { CodeMirrorEditor, CodeMirrorEditorHandle } from './CodeMirrorEditor'
import { DiaryEditorHeader } from './DiaryEditorHeader'
import { DiaryEditorTitleBar } from './DiaryEditorTitleBar'
import { DiaryHistoryModal } from './DiaryHistoryModal'
import { DiaryMarkdownToolbar } from './DiaryMarkdownToolbar'
import { DiaryTimelineOutline } from './DiaryTimelineOutline'
import type {
  DiaryEditorHistoryManagement,
  DiaryHistoryPreviewResult,
  DiaryHistoryVersionItem
} from './diary-history.types'
import { DiaryAttachmentItem, getInsertMarkdown } from './AttachmentUploader'
import {
  fileToBase64,
  mapUploadResultToAttachment,
  partitionDiaryImageFiles,
  SUPPORTED_DIARY_IMAGE_EXT_RE
} from './attachment-uploader.utils'
import { toast } from '../Toast/useToast'
import { matchesShortcutChord, useDiaryEditorShortcuts } from './diary-editor-shortcuts'
import {
  buildDiaryHeadingColorCssVars,
  useDiaryEditorHeadingColors,
  type DiaryHeadingColorsMap
} from './diary-editor-heading-colors'
import './DiaryEditor.css'

export interface DiaryEditorProps {
  content: string
  title?: string
  selectedDate: Date
  isSummaryMode?: boolean
  weather?: string
  mood?: string
  isFavorite?: boolean
  mediaPaths?: string[]
  isSaving?: boolean
  /** 是否有尚未保存的修改 */
  isDirty?: boolean
  /** 保存按钮阶段：idle / saving / leaving */
  savePhase?: 'idle' | 'saving' | 'leaving'
  /** 最近一次原地保存完成的时间 */
  lastSavedAt?: Date | null
  onContentChange: (content: string) => void
  onTitleChange?: (title: string) => void
  onGenerateTitle?: () => void
  isGeneratingTitle?: boolean
  onDateChange: (date: Date) => void
  onWeatherChange?: (weather: string) => void
  onMoodChange?: (mood: string) => void
  onFavoriteChange?: (isFavorite: boolean) => void
  onMediaPathsChange?: (mediaPaths: string[]) => void
  onSave?: (content: string, date: Date) => void
  /** 原地保存（不退出编辑页） */
  onQuickSave?: (content: string, date: Date) => void
  onCancel?: () => void
  onReadAloud?: () => void
  isTtsPlaying?: boolean
  /** 由页面层预取时传入，避免编辑器挂载后再二次刷新图片装饰 */
  attachmentBasePath?: string
  /** 同步或磁盘附件到达后递增，通知编辑器原地重试失败/未加载的本地图片 */
  imageRefreshRevision?: number
  /** Markdown H1–H6 标题自定义颜色（未传时自动订阅编辑器设置桥接） */
  headingColors?: DiaryHeadingColorsMap
  /** 加载当前日记的历史版本列表（本地快照 / 云端快照） */
  onLoadHistoryVersions?: (date: Date) => Promise<DiaryHistoryVersionItem[]>
  /** 加载并解密/读取指定历史版本的完整预览 */
  onPreviewHistoryVersion?: (
    version: DiaryHistoryVersionItem,
    date: Date
  ) => Promise<DiaryHistoryPreviewResult | null>
  /** 恢复指定历史版本并保存 */
  onRestoreHistoryVersion?: (
    version: DiaryHistoryVersionItem,
    preview: DiaryHistoryPreviewResult,
    date: Date
  ) => Promise<void>
  /** 历史快照保留上限配置与单删/清空操作 */
  historyManagement?: DiaryEditorHistoryManagement
}

const LARGE_DOC_CHAR_COUNT_THRESHOLD = 4096
const TIMELINE_MIN_STAGE_WIDTH = 1360

export const DiaryEditor: React.FC<DiaryEditorProps> = ({
  content,
  title = '',
  selectedDate,
  isSummaryMode = false,
  weather = '',
  mood = '',
  isFavorite = false,
  mediaPaths = [],
  isSaving = false,
  isDirty = false,
  savePhase = 'idle',
  lastSavedAt = null,
  onContentChange,
  onTitleChange,
  onGenerateTitle,
  isGeneratingTitle = false,
  onDateChange,
  onWeatherChange,
  onMoodChange,
  onFavoriteChange,
  onMediaPathsChange,
  onSave,
  onQuickSave,
  onCancel,
  onReadAloud,
  isTtsPlaying = false,
  attachmentBasePath: attachmentBasePathProp,
  imageRefreshRevision,
  headingColors: headingColorsProp,
  onLoadHistoryVersions,
  onPreviewHistoryVersion,
  onRestoreHistoryVersion,
  historyManagement
}) => {
  const { t } = useTranslation()
  const [, setAttachments] = useState<DiaryAttachmentItem[]>([])
  const [attachmentBasePathState, setAttachmentBasePathState] = useState('')
  const attachmentBasePath = attachmentBasePathProp || attachmentBasePathState
  const editorRef = useRef<CodeMirrorEditorHandle>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const [pickingImages, setPickingImages] = useState(false)
  const [selectedCharCount, setSelectedCharCount] = useState(0)
  const [activeLine, setActiveLine] = useState(1)
  const [stageWidth, setStageWidth] = useState(0)
  const [isHistoryOpen, setIsHistoryOpen] = useState(false)
  const [historySnapshotContent, setHistorySnapshotContent] = useState('')
  const mediaPathsRef = useRef(mediaPaths)
  const shortcuts = useDiaryEditorShortcuts()
  const storedHeadingColors = useDiaryEditorHeadingColors()
  const headingColorStyle = useMemo(
    () => buildDiaryHeadingColorCssVars(headingColorsProp ?? storedHeadingColors),
    [headingColorsProp, storedHeadingColors]
  )
  const saveShortcutRef = useRef(shortcuts.save)
  saveShortcutRef.current = shortcuts.save

  useEffect(() => {
    mediaPathsRef.current = mediaPaths
  }, [mediaPaths])

  useEffect(() => {
    const el = stageRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    setStageWidth(el.clientWidth)
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) setStageWidth(entry.contentRect.width)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (attachmentBasePathProp) return

    const fetchAttachmentDir = async () => {
      try {
        if (typeof window !== 'undefined' && (window as any).api?.diary) {
          const dateStr = [
            selectedDate.getFullYear(),
            String(selectedDate.getMonth() + 1).padStart(2, '0'),
            String(selectedDate.getDate()).padStart(2, '0')
          ].join('-')
          const result = await (window as any).api.diary.getAttachmentDir(dateStr)
          if (result?.success && result.path) {
            setAttachmentBasePathState(result.path)
          }
        }
      } catch (err) {
        console.error('Failed to get attachment dir:', err)
      }
    }
    void fetchAttachmentDir()
  }, [selectedDate, attachmentBasePathProp])

  useEffect(() => {
    if (mediaPaths.length > 0) {
      const initialAttachments: DiaryAttachmentItem[] = mediaPaths.map((path, index) => ({
        id: `existing-${index}`,
        fileName: path.split('/').pop() || path,
        filePath: path,
        relativePath: path,
        isImage: SUPPORTED_DIARY_IMAGE_EXT_RE.test(path),
        isVideo: /\.(mp4|webm|ogg|mov)$/i.test(path),
        isAudio: /\.(mp3|wav|ogg|aac)$/i.test(path)
      }))
      setAttachments(initialAttachments)
    }
  }, [mediaPaths])

  const handlePasteFiles = useCallback(
    async (files: File[]): Promise<string[]> => {
      const { imageFiles, rejectedCount } = partitionDiaryImageFiles(files)
      if (rejectedCount > 0) {
        toast.showWarning(t('common.diary_image_only_toast', '日记仅支持插入图片文件'))
      }
      if (imageFiles.length === 0) {
        return []
      }

      const dateStr = [
        selectedDate.getFullYear(),
        String(selectedDate.getMonth() + 1).padStart(2, '0'),
        String(selectedDate.getDate()).padStart(2, '0')
      ].join('-')

      const attachmentInputs = await Promise.all(
        imageFiles.map(async (file) => ({
          fileName: file.name,
          data: await fileToBase64(file),
          mimeType: file.type
        }))
      )

      const results = await (window as any).api.diary.uploadAttachments({
        date: dateStr,
        attachments: attachmentInputs
      })

      if (
        rejectedCount === 0 &&
        Array.isArray(results) &&
        results.some((r: any) => !r?.success && r?.code === 'UNSUPPORTED_NON_IMAGE')
      ) {
        toast.showWarning(t('common.diary_image_only_toast', '日记仅支持插入图片文件'))
      }

      const markdowns: string[] = []
      const newAttachments: DiaryAttachmentItem[] = []

      results
        .filter((r: any) => r.success)
        .forEach((r: any) => {
          const att = mapUploadResultToAttachment(r)
          newAttachments.push(att)
          markdowns.push(getInsertMarkdown(att))
        })

      if (newAttachments.length > 0) {
        setAttachments((prev) => [...prev, ...newAttachments])
        onMediaPathsChange?.([
          ...mediaPathsRef.current,
          ...newAttachments.map((a) => a.relativePath)
        ])
      }

      return markdowns
    },
    [selectedDate, onMediaPathsChange, t]
  )

  const normalizedWeather = normalizeWeatherId(weather)
  useEffect(() => {
    if (normalizedWeather && normalizedWeather !== weather) {
      onWeatherChange?.(normalizedWeather)
    }
  }, [normalizedWeather, weather, onWeatherChange])

  const normalizedMood = normalizeMoodId(mood)
  useEffect(() => {
    if (normalizedMood && normalizedMood !== mood) {
      onMoodChange?.(normalizedMood)
    }
  }, [normalizedMood, mood, onMoodChange])

  const handleInsertText = useCallback(
    (prefix: string, suffix = '') => editorRef.current?.insertWrappedText(prefix, suffix),
    []
  )
  const handleToggleLinePrefix = useCallback(
    (prefix: string) => editorRef.current?.toggleLinePrefix(prefix),
    []
  )
  const handleInsertCodeBlock = useCallback(() => editorRef.current?.insertCodeBlock(), [])
  const handleInsertTimestamp = useCallback(() => editorRef.current?.insertTimestamp(), [])
  const handleInsertLink = useCallback(() => editorRef.current?.insertLink(), [])
  const handleInsertTable = useCallback(() => editorRef.current?.insertTable(), [])
  const handleInsertHorizontalRule = useCallback(
    () => editorRef.current?.insertHorizontalRule(),
    []
  )
  const handleSelectOutlinePos = useCallback(
    (pos: number) => editorRef.current?.scrollToPos(pos),
    []
  )
  const handleUndo = useCallback(() => editorRef.current?.undo(), [])
  const handleRedo = useCallback(() => editorRef.current?.redo(), [])
  const handleToggleMark = useCallback(
    (marker: '**' | '*' | '`' | '~~') => editorRef.current?.toggleMarkdownMark(marker),
    []
  )

  const [bodyCharCount, setBodyCharCount] = useState(() => countDiaryNetWords(content || ''))
  useEffect(() => {
    const raw = content || ''
    if (raw.length <= LARGE_DOC_CHAR_COUNT_THRESHOLD) {
      setBodyCharCount(countDiaryNetWords(raw))
      return
    }
    const timer = setTimeout(() => setBodyCharCount(countDiaryNetWords(raw)), 120)
    return () => clearTimeout(timer)
  }, [content])

  const saveCtxRef = useRef({
    content,
    selectedDate,
    isSaving,
    savePhase,
    onContentChange,
    onQuickSave,
    onSave,
    onCancel
  })
  saveCtxRef.current = {
    content,
    selectedDate,
    isSaving,
    savePhase,
    onContentChange,
    onQuickSave,
    onSave,
    onCancel
  }

  const flushLiveContent = useCallback((): string => {
    const live = editorRef.current?.getContent() ?? saveCtxRef.current.content
    if (live !== saveCtxRef.current.content) saveCtxRef.current.onContentChange(live)
    return live
  }, [])

  const triggerInPlaceSave = useCallback(() => {
    const ctx = saveCtxRef.current
    if (ctx.isSaving || ctx.savePhase !== 'idle') return
    const live = flushLiveContent()
    if (ctx.onQuickSave) ctx.onQuickSave(live, ctx.selectedDate)
    else ctx.onSave?.(live, ctx.selectedDate)
  }, [flushLiveContent])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || window.location.hash.startsWith('#/settings')) return
      if (matchesShortcutChord(event, saveShortcutRef.current)) {
        event.preventDefault()
        triggerInPlaceSave()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [triggerInPlaceSave])

  const handleCancelClick = useCallback(() => {
    flushLiveContent()
    saveCtxRef.current.onCancel?.()
  }, [flushLiveContent])

  const handleEditorChange = useCallback(
    (val: string) => onContentChange(val || ''),
    [onContentChange]
  )

  const handlePickImages = useCallback(() => imageInputRef.current?.click(), [])

  const handleImageInputChange = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files ?? [])
      event.target.value = ''
      if (!files.length) return

      setPickingImages(true)
      try {
        const markdowns = await handlePasteFiles(files)
        if (!markdowns.length) return
        const block = `${markdowns.length > 1 ? '\n\n' : ''}${markdowns.join('\n\n')}\n`
        editorRef.current?.insertAtCursor(block)
      } finally {
        setPickingImages(false)
      }
    },
    [handlePasteFiles]
  )

  const hasHistorySupport =
    !isSummaryMode &&
    Boolean(onLoadHistoryVersions && onPreviewHistoryVersion && onRestoreHistoryVersion)

  const handleOpenHistory = useCallback(() => {
    setHistorySnapshotContent(flushLiveContent())
    setIsHistoryOpen(true)
  }, [flushLiveContent])

  const handleCloseHistory = useCallback(() => setIsHistoryOpen(false), [])

  return (
    <div className="diary-editor-scaffold" style={headingColorStyle}>
      <DiaryEditorHeader
        selectedDate={selectedDate}
        isSummaryMode={isSummaryMode}
        normalizedWeather={normalizedWeather}
        normalizedMood={normalizedMood}
        isFavorite={isFavorite}
        isTtsPlaying={isTtsPlaying}
        hasNonEmptyContent={bodyCharCount > 0 || /\S/.test(content.slice(0, 64))}
        bodyCharCount={bodyCharCount}
        selectedCharCount={selectedCharCount}
        isDirty={isDirty}
        isSaving={isSaving}
        savePhase={savePhase}
        lastSavedAt={lastSavedAt}
        saveShortcutChord={shortcuts.save}
        onDateChange={onDateChange}
        onWeatherChange={onWeatherChange}
        onMoodChange={onMoodChange}
        onFavoriteChange={onFavoriteChange}
        onReadAloud={onReadAloud}
        onOpenHistory={hasHistorySupport ? handleOpenHistory : undefined}
        onBackClick={handleCancelClick}
        onSaveClick={triggerInPlaceSave}
      />

      {hasHistorySupport &&
      onLoadHistoryVersions &&
      onPreviewHistoryVersion &&
      onRestoreHistoryVersion ? (
        <DiaryHistoryModal
          isOpen={isHistoryOpen}
          selectedDate={selectedDate}
          currentContent={isHistoryOpen ? historySnapshotContent : ''}
          onClose={handleCloseHistory}
          onLoadVersions={onLoadHistoryVersions}
          onPreviewVersion={onPreviewHistoryVersion}
          onRestoreVersion={onRestoreHistoryVersion}
          management={historyManagement}
        />
      ) : null}

      <div className="de-content-section">
        {!isSummaryMode && onTitleChange ? (
          <DiaryEditorTitleBar
            title={title}
            onTitleChange={onTitleChange}
            onGenerateTitle={onGenerateTitle}
            isGeneratingTitle={isGeneratingTitle}
            hasContent={bodyCharCount > 0 || /\S/.test(content.slice(0, 64))}
          />
        ) : null}
        <div ref={stageRef} className="de-editor-stage">
          <CodeMirrorEditor
            ref={editorRef}
            content={content}
            onChange={handleEditorChange}
            onSelectionCountChange={setSelectedCharCount}
            onActiveLineChange={setActiveLine}
            placeholder={t('diary.tag_editor_hint', '首行输入 #标签 后按回车，再写正文…')}
            basePath={attachmentBasePath}
            imageRefreshRevision={imageRefreshRevision}
            onPasteFiles={handlePasteFiles}
            onDropFiles={handlePasteFiles}
          />
          <DiaryTimelineOutline
            content={content}
            activeLine={activeLine}
            visible={!isSummaryMode && stageWidth >= TIMELINE_MIN_STAGE_WIDTH}
            onSelectPos={handleSelectOutlinePos}
          />
        </div>
        {!isSummaryMode && (
          <>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(event) => void handleImageInputChange(event)}
            />
            <DiaryMarkdownToolbar
              onInsertText={handleInsertText}
              onToggleLinePrefix={handleToggleLinePrefix}
              onInsertCodeBlock={handleInsertCodeBlock}
              onInsertTimestamp={handleInsertTimestamp}
              onInsertLink={handleInsertLink}
              onInsertTable={handleInsertTable}
              onInsertHorizontalRule={handleInsertHorizontalRule}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onToggleMark={handleToggleMark}
              onPickImages={handlePickImages}
              pickingImages={pickingImages}
            />
          </>
        )}
      </div>
    </div>
  )
}
