import React, { useCallback, useEffect, useRef } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button, DiaryEditor } from '@baishou/ui'
import './DiaryEditorPage.css'
import { useDiaryEditorPage } from './hooks/useDiaryEditorPage'
import { useDiaryEditorHistory } from './hooks/useDiaryEditorHistory'
import { useTts } from '../agent/hooks/useTts'
import { motion } from 'framer-motion'

const DIARY_TTS_PLAYBACK_ID = 'diary-editor'

function DiaryEditorLoadingSkeleton() {
  return (
    <div className="diary-editor-skeleton" aria-busy="true" aria-label="Loading">
      <div className="diary-editor-skeleton-appbar">
        <div className="diary-editor-skeleton-appbar-left">
          <div className="diary-editor-skeleton-square" />
          <div className="diary-editor-skeleton-pill diary-editor-skeleton-pill--title" />
          <div className="diary-editor-skeleton-pill" />
          <div className="diary-editor-skeleton-pill" />
        </div>
        <div className="diary-editor-skeleton-pill diary-editor-skeleton-pill--action" />
      </div>

      <div className="diary-editor-skeleton-content">
        <div className="diary-editor-skeleton-lines">
          <div className="diary-editor-skeleton-line" style={{ width: '26%' }} />
          <div className="diary-editor-skeleton-line" style={{ width: '64%' }} />
          <div className="diary-editor-skeleton-line" style={{ width: '88%' }} />
          <div className="diary-editor-skeleton-line" style={{ width: '74%' }} />
          <div className="diary-editor-skeleton-line" style={{ width: '48%' }} />
        </div>
        <div className="diary-editor-skeleton-toolbar">
          <div className="diary-editor-skeleton-pill diary-editor-skeleton-pill--sm" />
          <div className="diary-editor-skeleton-square diary-editor-skeleton-square--sm" />
          <div className="diary-editor-skeleton-square diary-editor-skeleton-square--sm" />
          <div className="diary-editor-skeleton-square diary-editor-skeleton-square--sm" />
          <div className="diary-editor-skeleton-square diary-editor-skeleton-square--sm" />
          <div className="diary-editor-skeleton-square diary-editor-skeleton-square--sm" />
        </div>
      </div>
    </div>
  )
}

export const DiaryEditorPage: React.FC = () => {
  const editor = useDiaryEditorPage()
  const tts = useTts(editor.t)

  const getLatestContent = editor.getLatestContent
  const latestMetaRef = useRef({
    weather: editor.weather,
    mood: editor.mood,
    isFavorite: editor.isFavorite
  })
  latestMetaRef.current = {
    weather: editor.weather,
    mood: editor.mood,
    isFavorite: editor.isFavorite
  }

  const getCurrentDraft = useCallback(
    () => ({
      content: getLatestContent(),
      ...latestMetaRef.current
    }),
    [getLatestContent]
  )

  const history = useDiaryEditorHistory({
    getCurrentDraft,
    onApplyRestoredEntry: editor.applyRestoredEntry
  })

  useEffect(() => {
    return () => {
      tts.stopTts()
    }
  }, [tts])

  const handleReadAloud = useCallback(() => {
    void tts.handleTtsReadAloud(getLatestContent(), DIARY_TTS_PLAYBACK_ID)
  }, [tts, getLatestContent])

  if (editor.isLoading) {
    return <DiaryEditorLoadingSkeleton />
  }

  const isLeaving = editor.savePhase === 'leaving'

  return (
    <motion.div
      className="diary-editor-page-container"
      style={{
        pointerEvents: isLeaving ? 'none' : 'auto'
      }}
      initial={{ opacity: 0, y: 10 }}
      animate={isLeaving ? { opacity: 0, y: 10, scale: 0.992 } : { opacity: 1, y: 0, scale: 1 }}
      transition={{
        duration: isLeaving ? 0.24 : 0.26,
        ease: [0.22, 1, 0.36, 1]
      }}
    >
      {editor.hasRemoteUpdate ? (
        <div className="diary-remote-update-banner" role="status" aria-live="polite">
          <div className="diary-remote-update-banner__text">
            <RefreshCw size={14} className="diary-remote-update-banner__icon" aria-hidden="true" />
            <span>{editor.t('diary.remote_updated_notice', '另一台设备刚刚更新了这篇日记')}</span>
          </div>
          <div className="diary-remote-update-banner__actions">
            <Button
              variant="outlined"
              size="small"
              onClick={() => void editor.reloadRemoteUpdate()}
            >
              {editor.t('diary.remote_updated_reload', '加载最新版本')}
            </Button>
            <Button variant="outlined" size="small" onClick={editor.dismissRemoteUpdate}>
              {editor.t('diary.remote_updated_keep_local', '保留当前编辑')}
            </Button>
          </div>
        </div>
      ) : null}
      <DiaryEditor
        content={editor.content}
        title={editor.title}
        selectedDate={editor.selectedDate}
        attachmentBasePath={editor.attachmentBasePath}
        imageRefreshRevision={editor.imageRefreshRevision}
        weather={editor.weather}
        mood={editor.mood}
        isFavorite={editor.isFavorite}
        mediaPaths={editor.mediaPaths}
        isSaving={editor.savePhase !== 'idle'}
        isDirty={editor.isDirty}
        savePhase={editor.savePhase}
        lastSavedAt={editor.lastSavedAt}
        onContentChange={editor.handleContentChange}
        onTitleChange={editor.setTitle}
        onGenerateTitle={() => void editor.handleGenerateTitle()}
        isGeneratingTitle={editor.isGeneratingTitle}
        onDateChange={editor.setSelectedDate}
        onWeatherChange={editor.setWeather}
        onMoodChange={editor.setMood}
        onFavoriteChange={editor.setIsFavorite}
        onMediaPathsChange={editor.setMediaPaths}
        onSave={editor.handleSave}
        onQuickSave={editor.handleQuickSave}
        onCancel={editor.handleBack}
        onReadAloud={handleReadAloud}
        isTtsPlaying={tts.ttsPlayingMsgId === DIARY_TTS_PLAYBACK_ID}
        onLoadHistoryVersions={history.handleLoadHistoryVersions}
        onPreviewHistoryVersion={history.handlePreviewHistoryVersion}
        onRestoreHistoryVersion={history.handleRestoreHistoryVersion}
        historyManagement={history.historyManagement}
      />
    </motion.div>
  )
}
