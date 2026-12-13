import React, { useMemo } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { RotateCcw, ShieldCheck, Trash2 } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { Button } from '../Button/Button'
import { SegmentedControl } from '../SegmentedControl/SegmentedControl'
import { ShimmerLoadingText } from '../ShimmerLoadingText'
import { scrollIndicatorStyle, useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import {
  computeDiaryLineDiff,
  hasLocalHistorySource,
  isProtectedCloudHeadVersionItem,
  isProtectedHistoryVersionItem,
  type DiaryHistoryPreviewResult,
  type DiaryHistoryVersionItem
} from './diary-history.types'
import { diaryHistoryModalStyles as styles } from './diary-history-modal.styles'

export type DiaryHistoryViewMode = 'preview' | 'diff'

export interface DiaryHistoryPreviewPaneProps {
  selectedVersion: DiaryHistoryVersionItem | null
  isSelectedLatest?: boolean
  activePreview: DiaryHistoryPreviewResult | null
  currentContent: string
  currentCharCount: number
  isLoadingPreview: boolean
  previewError: string | null
  viewMode: DiaryHistoryViewMode
  onChangeViewMode: (mode: DiaryHistoryViewMode) => void
  confirmingRestore: boolean
  onChangeConfirmingRestore: (next: boolean) => void
  isRestoring: boolean
  onConfirmRestore: () => void
  confirmingDelete?: boolean
  onChangeConfirmingDelete?: (next: boolean) => void
  isDeleting?: boolean
  onConfirmDelete?: () => void
}

export const DiaryHistoryPreviewPane: React.FC<DiaryHistoryPreviewPaneProps> = ({
  selectedVersion,
  isSelectedLatest = false,
  activePreview,
  currentContent,
  currentCharCount,
  isLoadingPreview,
  previewError,
  viewMode,
  onChangeViewMode,
  confirmingRestore,
  onChangeConfirmingRestore,
  isRestoring,
  onConfirmRestore,
  confirmingDelete = false,
  onChangeConfirmingDelete,
  isDeleting = false,
  onConfirmDelete
}) => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()

  const isLatest = Boolean(isSelectedLatest || selectedVersion?.isLatest)
  const isProtectedHead = useMemo(
    () => isProtectedCloudHeadVersionItem(selectedVersion),
    [selectedVersion]
  )
  const isProtected = isLatest || isProtectedHead || isProtectedHistoryVersionItem(selectedVersion)

  const diffLines = useMemo(() => {
    if (viewMode !== 'diff' || !activePreview) return []
    return computeDiaryLineDiff(currentContent || '', activePreview.editorContent)
  }, [viewMode, activePreview, currentContent])

  const charDelta = activePreview ? activePreview.charCount - currentCharCount : 0
  const charDeltaLabel = useMemo(() => {
    if (!activePreview) return ''
    if (charDelta > 0) {
      return t('diary.history_delta_more', '较当前 +{{count}} 字', { count: charDelta })
    }
    if (charDelta < 0) {
      return t('diary.history_delta_less', '较当前 {{count}} 字', { count: charDelta })
    }
    return t('diary.history_same_length', '字数与当前一致')
  }, [activePreview, charDelta, t])

  const viewOptions = useMemo(
    () => [
      { value: 'preview' as const, label: t('diary.history_tab_preview', '全文预览') },
      { value: 'diff' as const, label: t('diary.history_tab_diff', '差异对比') }
    ],
    [t]
  )

  const canRenderDelete = Boolean(
    onConfirmDelete && onChangeConfirmingDelete && selectedVersion && !isProtected
  )
  const canRenderRestore = Boolean(selectedVersion && !isLatest)
  const isBusy = isRestoring || isDeleting

  return (
    <>
      <View style={styles.previewPane}>
        <View style={styles.previewToolbar}>
          <SegmentedControl
            size="small"
            stretch={false}
            value={viewMode}
            options={viewOptions}
            onChange={onChangeViewMode}
            accessibilityLabel={t('diary.history_view_mode', '快照查看模式')}
          />
          <View style={styles.previewMetaRight}>
            {isLatest ? (
              <View
                style={[
                  styles.protectedHeadBadge,
                  {
                    backgroundColor: colors.primaryLight,
                    borderColor: colors.primary
                  }
                ]}
              >
                <ShieldCheck size={12} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
                <Text style={[styles.protectedHeadBadgeText, { color: colors.primary }]}>
                  {t('diary.history_latest_badge', '当前最新版')}
                </Text>
              </View>
            ) : isProtectedHead ? (
              <View
                style={[
                  styles.protectedHeadBadge,
                  {
                    backgroundColor: colors.primaryLight,
                    borderColor: colors.primary
                  }
                ]}
              >
                <ShieldCheck size={12} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
                <Text style={[styles.protectedHeadBadgeText, { color: colors.primary }]}>
                  {t('diary.history_cloud_head_badge', '当前云端最新版')}
                </Text>
              </View>
            ) : null}
            {activePreview ? (
              <>
                <View
                  style={[
                    styles.deltaPill,
                    { backgroundColor: colors.bgApp, borderColor: colors.borderMuted }
                  ]}
                >
                  <Text style={[styles.deltaPillText, { color: colors.textSecondary }]}>
                    {t('diary.history_version_chars', '此版本 {{count}} 字', {
                      count: activePreview.charCount
                    })}
                  </Text>
                </View>
                <View
                  style={[
                    styles.deltaPill,
                    { backgroundColor: colors.bgApp, borderColor: colors.borderMuted }
                  ]}
                >
                  <Text
                    style={[
                      styles.deltaPillText,
                      {
                        color:
                          charDelta > 0
                            ? colors.success
                            : charDelta < 0
                              ? colors.warning
                              : colors.textSecondary
                      }
                    ]}
                  >
                    {charDeltaLabel}
                  </Text>
                </View>
              </>
            ) : null}
          </View>
        </View>

        {viewMode === 'diff' && activePreview ? (
          <View style={styles.diffLegendRow}>
            <View style={styles.diffLegendItem}>
              <View style={[styles.diffLegendDot, { backgroundColor: colors.error }]} />
              <Text style={[styles.diffLegendText, { color: colors.textSecondary }]}>
                {t('diary.history_diff_remove_hint', '红色行为恢复后将被移除的当前内容')}
              </Text>
            </View>
            <View style={styles.diffLegendItem}>
              <View style={[styles.diffLegendDot, { backgroundColor: colors.success }]} />
              <Text style={[styles.diffLegendText, { color: colors.textSecondary }]}>
                {t('diary.history_diff_add_hint', '绿色行为该历史快照中的内容')}
              </Text>
            </View>
          </View>
        ) : null}

        <ScrollView
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          style={[
            styles.contentScroll,
            { backgroundColor: colors.bgApp, borderColor: colors.borderMuted }
          ]}
          contentContainerStyle={[
            styles.contentScrollInner,
            isLoadingPreview ? { flexGrow: 1 } : null
          ]}
          indicatorStyle={scrollIndicatorStyle(isDark)}
        >
          {isLoadingPreview ? (
            <ShimmerLoadingText
              visible
              mode="inline"
              label={
                selectedVersion && !hasLocalHistorySource(selectedVersion)
                  ? t('diary.decrypting_snapshot', '正在解密云端快照…')
                  : t('diary.loading_snapshot', '正在加载快照…')
              }
              fadeInMs={0}
              style={[styles.stateBox, { flexBasis: 'auto', flexShrink: 0 }]}
            />
          ) : previewError ? (
            <View style={styles.stateBox}>
              <Text style={[styles.stateDesc, { color: colors.error }]}>{previewError}</Text>
            </View>
          ) : !activePreview ? null : viewMode === 'preview' ? (
            activePreview.editorContent ? (
              <Text selectable style={[styles.previewBodyText, { color: colors.textPrimary }]}>
                {activePreview.editorContent}
              </Text>
            ) : (
              <View style={styles.stateBox}>
                <Text style={[styles.stateDesc, { color: colors.textTertiary }]}>
                  {t('diary.history_empty_body', '（此版本内容为空）')}
                </Text>
              </View>
            )
          ) : (
            diffLines.map((line, idx) => {
              const isAdd = line.type === 'add'
              const isRemove = line.type === 'remove'
              const isChanged = isAdd || isRemove
              return (
                <View
                  key={`${idx}-${line.type}`}
                  style={[
                    isChanged ? styles.diffLineRow : styles.diffLineRowSame,
                    isAdd && { backgroundColor: colors.primaryContainer },
                    isRemove && { backgroundColor: colors.errorContainer }
                  ]}
                >
                  {isChanged ? (
                    <Text
                      style={[styles.diffPrefix, { color: isAdd ? colors.success : colors.error }]}
                    >
                      {isAdd ? '+' : '-'}
                    </Text>
                  ) : null}
                  <Text
                    selectable
                    style={[
                      styles.diffLineText,
                      {
                        color: isRemove ? colors.onErrorContainer : colors.textPrimary
                      }
                    ]}
                  >
                    {line.text || ' '}
                  </Text>
                </View>
              )
            })
          )}
        </ScrollView>
      </View>

      {canRenderDelete || canRenderRestore ? (
        <View style={[styles.footer, { borderTopColor: colors.borderSubtle }]}>
          <View style={styles.footerGroup}>
            {canRenderDelete && onChangeConfirmingDelete && onConfirmDelete ? (
              confirmingDelete ? (
                <>
                  <Button
                    size="sm"
                    variant="outlined"
                    disabled={isBusy}
                    onPress={() => onChangeConfirmingDelete(false)}
                  >
                    {t('common.cancel', '取消')}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    destructive
                    isLoading={isDeleting}
                    disabled={isBusy}
                    onPress={onConfirmDelete}
                  >
                    {isDeleting
                      ? t('diary.history_deleting', '删除中...')
                      : t('diary.history_delete_confirm', '确认删除')}
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outlined"
                  destructive
                  disabled={isBusy}
                  onPress={() => {
                    onChangeConfirmingRestore(false)
                    onChangeConfirmingDelete(true)
                  }}
                >
                  <Trash2 size={14} color={colors.error} strokeWidth={DEFAULT_STROKE_WIDTH} />
                  {t('diary.history_delete_action', '删除此版本')}
                </Button>
              )
            ) : null}
          </View>

          {canRenderRestore ? (
            <View style={styles.footerGroup}>
              {confirmingRestore ? (
                <>
                  <Button
                    size="sm"
                    variant="outlined"
                    disabled={isBusy}
                    onPress={() => onChangeConfirmingRestore(false)}
                  >
                    {t('common.cancel', '取消')}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    isLoading={isRestoring}
                    disabled={!activePreview || isLoadingPreview || isBusy}
                    onPress={onConfirmRestore}
                  >
                    {isRestoring
                      ? t('diary.history_restoring', '恢复中...')
                      : t('diary.history_restore_confirm', '确认恢复并保存')}
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!activePreview || isLoadingPreview || isBusy}
                  onPress={() => {
                    onChangeConfirmingDelete?.(false)
                    onChangeConfirmingRestore(true)
                  }}
                >
                  <RotateCcw size={14} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
                  {t('diary.history_restore_action', '恢复到此版本')}
                </Button>
              )}
            </View>
          ) : null}
        </View>
      ) : null}
    </>
  )
}
