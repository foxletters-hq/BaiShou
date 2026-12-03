import React from 'react'
import { StatusBar } from 'react-native'
import { ScreenSafeArea } from '@/src/components/ScreenSafeArea'
import { DiaryEditor, useNativeTheme } from '@baishou/ui/native'
import { useDiaryEditorWebViewSource } from '@/src/hooks/useDiaryEditorWebViewSource'
import { useMarkdownToolbarOrder } from '../../../hooks/useMarkdownToolbarOrder'
import { parseSummaryBoundaryDate } from '../utils/summary-detail.helpers'
import type { CachedSummaryDetail } from '../utils/summaryDetailCache'

type SummaryDetailEditorPaneProps = {
  summary: CachedSummaryDetail
  editContent: string
  isSaving: boolean
  onContentChange: (content: string) => void
  onSave: (content: string) => void
  onCancel: () => void
}

const EMPTY_TAGS: string[] = []
const NOOP = () => {}

export const SummaryDetailEditorPane: React.FC<SummaryDetailEditorPaneProps> = ({
  summary,
  editContent,
  isSaving,
  onContentChange,
  onSave,
  onCancel
}) => {
  const { colors, isDark } = useNativeTheme()
  const editorWebViewSource = useDiaryEditorWebViewSource()
  const { toolOrder, saveToolOrder } = useMarkdownToolbarOrder()
  const boundaryDate = React.useMemo(
    () => parseSummaryBoundaryDate(summary.startDate),
    [summary.startDate]
  )
  const handleSave = React.useCallback(
    (content: string) => {
      if (isSaving) return
      onSave(content)
    },
    [isSaving, onSave]
  )

  return (
    <ScreenSafeArea preset="screen" style={{ backgroundColor: colors.bgSurface }}>
      <StatusBar
        barStyle={isDark ? 'light-content' : 'dark-content'}
        backgroundColor={colors.bgSurface}
      />
      <DiaryEditor
        content={editContent}
        tags={EMPTY_TAGS}
        selectedDate={boundaryDate}
        isSummaryMode
        editorWebViewSource={editorWebViewSource}
        webViewActive
        onContentChange={onContentChange}
        onTagsChange={NOOP}
        onDateChange={NOOP}
        markdownToolbarOrder={toolOrder}
        onMarkdownToolbarOrderChange={saveToolOrder}
        onSave={handleSave}
        onCancel={onCancel}
      />
    </ScreenSafeArea>
  )
}
