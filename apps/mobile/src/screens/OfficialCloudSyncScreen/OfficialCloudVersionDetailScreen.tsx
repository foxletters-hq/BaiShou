import React from 'react'
import { Pressable, ScrollView, Text, TouchableOpacity, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  Cloud,
  Folder,
  HardDrive,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2
} from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  Button,
  formatHistoryByteSize,
  formatHistoryTimestamp,
  hasLocalHistorySource,
  resolveHistoryVersionSources,
  SegmentedControl,
  ShimmerLoadingText,
  scrollIndicatorStyle,
  useDialog,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import { sharedTokens } from '@baishou/ui/theme/tokens'
import { StackScreenLayout } from '../../components/StackScreenLayout'
import { getStackScreenChrome } from '../../components/stackScreenChrome'
import { useBaishou } from '../../providers/BaishouProvider'
import { officialCloudVersionDetailStyles as styles } from './official-cloud-version-detail.styles'
import {
  resolveMobileVersionDetailFooterState,
  resolveMobileVersionDetailStateBadge
} from './official-cloud-versions-view.util'
import {
  useOfficialCloudVersionDetail,
  type PreviewViewMode
} from './useOfficialCloudVersionDetail'

function pickParam(raw: string | string[] | undefined): string {
  if (Array.isArray(raw)) return (raw[0] ?? '').trim()
  return (raw ?? '').trim()
}

export const OfficialCloudVersionDetailScreen: React.FC = () => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const dialog = useDialog()
  const toast = useNativeToast()
  const { services } = useBaishou()

  const params = useLocalSearchParams<{
    vaultName?: string
    vaultDirName?: string
    vaultKey?: string
    relPath?: string
    dateKey?: string
    displayName?: string
    isDeleted?: string
  }>()

  const vaultName =
    pickParam(params.vaultName) || t('official_cloud.versions_unknown_vault', '小窝')
  const vaultDirName = pickParam(params.vaultDirName) || vaultName
  const vaultKey = pickParam(params.vaultKey) || vaultDirName
  const relPath = pickParam(params.relPath)
  const dateKey = pickParam(params.dateKey)
  const displayName = pickParam(params.displayName) || dateKey || relPath
  const initialDeleted = pickParam(params.isDeleted) === '1'

  const detail = useOfficialCloudVersionDetail({
    services,
    vaultName,
    vaultDirName,
    vaultKey,
    relPath,
    dateKey,
    displayName,
    initialDeleted,
    t,
    toast,
    dialog,
    onBack: () => router.back()
  })

  const chrome = getStackScreenChrome(colors)
  const stateBadge = resolveMobileVersionDetailStateBadge({
    isDeletedEntry: detail.isDeletedEntry,
    loading: detail.loading,
    versionCount: detail.versions.length,
    colors,
    t
  })
  const footerState = resolveMobileVersionDetailFooterState({
    isDeletedEntry: detail.isDeletedEntry,
    isSelectedProtected: detail.isSelectedProtected,
    hasPurgeableHistory: detail.hasPurgeableHistory,
    hasSelectedVersion: Boolean(detail.selectedVersion),
    canRestoreSelected: detail.canRestoreSelected,
    busyAction: detail.busyAction,
    loadingPreview: detail.loadingPreview,
    t
  })

  return (
    <StackScreenLayout
      title={displayName}
      {...chrome}
      rightAction={
        <TouchableOpacity
          onPress={() => void detail.loadVersions()}
          disabled={detail.loading || detail.busyAction !== null}
          hitSlop={8}
          style={styles.headerIconBtn}
          accessibilityRole="button"
          accessibilityLabel={t('official_cloud.btn_refresh_overview', '刷新状态')}
        >
          <RefreshCw size={18} color={colors.textPrimary} strokeWidth={2} />
        </TouchableOpacity>
      }
    >
      <View style={styles.container}>
        <View
          style={[
            styles.metaBar,
            { backgroundColor: colors.bgSurface, borderBottomColor: colors.borderSubtle }
          ]}
        >
          <View style={styles.metaBarLeft}>
            <View
              style={[
                styles.vaultBadge,
                { backgroundColor: colors.bgApp, borderColor: colors.borderMuted }
              ]}
            >
              <Folder size={12} color={colors.textSecondary} strokeWidth={2} />
              <Text style={[styles.badgeText, { color: colors.textPrimary }]} numberOfLines={1}>
                {vaultName}
              </Text>
            </View>
            <View
              style={[
                styles.stateBadge,
                {
                  backgroundColor: stateBadge.backgroundColor,
                  ...(stateBadge.borderColor
                    ? { borderWidth: 1, borderColor: stateBadge.borderColor }
                    : null)
                }
              ]}
            >
              <Text style={[styles.badgeText, { color: stateBadge.textColor }]}>
                {stateBadge.label}
              </Text>
            </View>
          </View>
          <Text style={[styles.countText, { color: colors.textTertiary }]}>
            {t('diary.history_count', '共 {{count}} 个', { count: detail.versions.length })}
          </Text>
        </View>

        {detail.loading ? (
          <ShimmerLoadingText
            visible
            mode="inline"
            label={t('diary.loading_history', '正在加载历史版本…')}
            fadeInMs={0}
            style={styles.centerBox}
          />
        ) : detail.loadError ? (
          <View style={styles.centerBox}>
            <Text style={[styles.caption, { color: colors.error }]}>{detail.loadError}</Text>
          </View>
        ) : detail.versions.length === 0 ? (
          <View style={styles.centerBox}>
            <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
              {t('official_cloud.versions_empty_list', '该文件暂无历史版本记录')}
            </Text>
            <Text style={[styles.caption, styles.emptyDesc, { color: colors.textSecondary }]}>
              {t(
                'official_cloud.versions_detail_empty_hint',
                '该日记当前没有留存的云端或本机历史快照（可能尚未产生修改历史、已超期或因空间回收被清理，或已被手动清除）。'
              )}
            </Text>
          </View>
        ) : (
          <>
            <View
              style={[
                styles.timelineStrip,
                { backgroundColor: colors.bgSurface, borderBottomColor: colors.borderSubtle }
              ]}
            >
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.timelineRow}
              >
                {detail.versions.map((item, idx) => {
                  const selected = item.id === detail.selectedId
                  const sources = resolveHistoryVersionSources(item)
                  const showCurrentBadge =
                    (!detail.isDeletedEntry && idx === 0) || Boolean(item.isCloudHead)
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => detail.setSelectedId(item.id)}
                      style={[
                        styles.versionChip,
                        {
                          backgroundColor: selected ? colors.primaryLight : colors.bgApp,
                          borderColor: selected ? colors.primary : colors.borderMuted
                        }
                      ]}
                    >
                      <Text
                        style={[
                          styles.versionTime,
                          { color: selected ? colors.primary : colors.textPrimary }
                        ]}
                        numberOfLines={1}
                      >
                        {formatHistoryTimestamp(item.createdAt, detail.timestampLabels)}
                      </Text>
                      <View style={styles.chipBadgesRow}>
                        {showCurrentBadge ? (
                          <View
                            style={[styles.miniPill, { backgroundColor: colors.primaryContainer }]}
                          >
                            <ShieldCheck size={10} color={colors.primary} strokeWidth={2} />
                            <Text style={[styles.miniPillText, { color: colors.primary }]}>
                              {t('diary.history_latest_badge', '当前最新版')}
                            </Text>
                          </View>
                        ) : null}
                        {sources.includes('cloud') ? (
                          <View
                            style={[styles.miniPill, { backgroundColor: colors.primaryContainer }]}
                          >
                            <Cloud size={10} color={colors.primary} strokeWidth={2} />
                            <Text style={[styles.miniPillText, { color: colors.primary }]}>
                              {t('diary.history_source_cloud', '白守云')}
                            </Text>
                          </View>
                        ) : null}
                        {sources.includes('local') ? (
                          <View
                            style={[
                              styles.miniPill,
                              { backgroundColor: colors.secondaryContainer }
                            ]}
                          >
                            <HardDrive size={10} color={colors.textSecondary} strokeWidth={2} />
                            <Text style={[styles.miniPillText, { color: colors.textSecondary }]}>
                              {t('diary.history_source_local', '本机')}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text
                        style={[styles.chipMeta, { color: colors.textTertiary }]}
                        numberOfLines={1}
                      >
                        {formatHistoryByteSize(item.sizeBytes)}
                        {item.summaryLabel ? ` · ${item.summaryLabel}` : ''}
                      </Text>
                    </Pressable>
                  )
                })}
              </ScrollView>
            </View>

            <View style={styles.previewWrap}>
              <View style={styles.previewHeaderRow}>
                {detail.currentDiskContent !== null ? (
                  <SegmentedControl<PreviewViewMode>
                    size="small"
                    stretch={false}
                    value={detail.viewMode}
                    onChange={detail.setViewMode}
                    options={[
                      { value: 'preview', label: t('diary.history_tab_preview', '全文预览') },
                      { value: 'diff', label: t('diary.history_tab_diff', '差异对比') }
                    ]}
                  />
                ) : (
                  <Text style={[styles.previewTitle, { color: colors.textPrimary }]}>
                    {t('diary.history_tab_preview', '全文预览')}
                  </Text>
                )}
                {detail.activePreview ? (
                  <Text style={[styles.caption, { color: colors.textSecondary }]}>
                    {t('diary.history_version_chars', '此版本 {{count}} 字', {
                      count: detail.activePreview.charCount
                    })}
                  </Text>
                ) : null}
              </View>

              <ScrollView
                style={[
                  styles.previewBox,
                  { backgroundColor: colors.bgSurface, borderColor: colors.borderCard }
                ]}
                contentContainerStyle={[
                  styles.previewContent,
                  detail.loadingPreview ? { flexGrow: 1 } : null
                ]}
                indicatorStyle={scrollIndicatorStyle(isDark)}
                keyboardShouldPersistTaps="handled"
              >
                {detail.loadingPreview ? (
                  <ShimmerLoadingText
                    visible
                    mode="inline"
                    label={
                      detail.selectedVersion && !hasLocalHistorySource(detail.selectedVersion)
                        ? t('diary.decrypting_snapshot', '正在解密云端快照…')
                        : t('diary.loading_snapshot', '正在加载快照…')
                    }
                    fadeInMs={0}
                    style={[styles.centerBox, { minHeight: sharedTokens.spacing.xxxl * 2 }]}
                  />
                ) : detail.previewError ? (
                  <Text style={[styles.caption, { color: colors.error }]}>
                    {detail.previewError}
                  </Text>
                ) : !detail.activePreview ? null : detail.viewMode === 'preview' ? (
                  <Text selectable style={[styles.bodyText, { color: colors.textPrimary }]}>
                    {detail.activePreview.editorContent ||
                      t('diary.history_empty_body', '（此版本内容为空）')}
                  </Text>
                ) : (
                  detail.diffLines.map((line, idx) => {
                    const isAdd = line.type === 'add'
                    const isRemove = line.type === 'remove'
                    return (
                      <View
                        key={`${idx}-${line.type}`}
                        style={[
                          styles.diffRow,
                          isAdd && { backgroundColor: colors.primaryContainer },
                          isRemove && { backgroundColor: colors.errorContainer }
                        ]}
                      >
                        {isAdd || isRemove ? (
                          <Text
                            style={[
                              styles.diffPrefix,
                              { color: isAdd ? colors.success : colors.error }
                            ]}
                          >
                            {isAdd ? '+' : '-'}
                          </Text>
                        ) : null}
                        <Text
                          selectable
                          style={[
                            styles.diffText,
                            { color: isRemove ? colors.onErrorContainer : colors.textPrimary }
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

            <View
              style={[
                styles.footerBar,
                {
                  backgroundColor: colors.bgSurface,
                  borderTopColor: colors.borderSubtle,
                  paddingBottom: Math.max(insets.bottom, sharedTokens.spacing.smPlus)
                }
              ]}
            >
              {footerState.protectedHint ? (
                <Text style={[styles.protectedHintText, { color: colors.textSecondary }]}>
                  {footerState.protectedHint}
                </Text>
              ) : null}

              <View style={styles.footerActionsRow}>
                <View style={styles.footerLeft}>
                  <Button
                    variant="outlined"
                    size="sm"
                    destructive
                    isLoading={detail.busyAction === 'purge'}
                    isDisabled={footerState.isPurgeDisabled}
                    onPress={() => void detail.handlePurgeAll()}
                  >
                    {detail.busyAction !== 'purge' ? (
                      <Trash2 size={13} color={colors.error} strokeWidth={2} />
                    ) : null}
                    {t('official_cloud.btn_purge_all_history', '彻底清除历史')}
                  </Button>
                  <Button
                    variant="outlined"
                    size="sm"
                    destructive
                    isLoading={detail.busyAction === 'delete'}
                    isDisabled={footerState.isDeleteDisabled}
                    onPress={() => void detail.handleDeleteSelected()}
                  >
                    {t('diary.history_delete_action', '删除此版本')}
                  </Button>
                </View>

                <Button
                  variant="brand"
                  size="sm"
                  isLoading={detail.busyAction === 'restore'}
                  isDisabled={footerState.isRestoreDisabled}
                  onPress={() => void detail.handleRestoreSelected()}
                >
                  {detail.busyAction !== 'restore' ? (
                    <RotateCcw size={13} color={colors.textOnPrimary} strokeWidth={2} />
                  ) : null}
                  {t('official_cloud.btn_restore_version', '恢复此版本')}
                </Button>
              </View>
            </View>
          </>
        )}
      </View>
    </StackScreenLayout>
  )
}
