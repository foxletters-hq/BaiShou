import React, { memo } from 'react'
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView
} from 'react-native'
import { useTranslation } from 'react-i18next'
import { FolderOpen, FolderX, Edit3 } from 'lucide-react-native'
import {
  PageSizeSelector,
  Pagination,
  ShimmerLoadingText,
  StoragePermissionPrompt,
  useNativeTheme
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { DIARY_PAGE_SIZE_OPTIONS } from '../diary-filter-state.util'

export type DiaryPaginationBarProps = {
  placement: 'top' | 'bottom'
  paginationInfo: string
  pageSize: number
  safeCurrentPage: number
  totalPages: number
  width: number
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void
}

export const DiaryPaginationBar = memo(function DiaryPaginationBar({
  placement,
  paginationInfo,
  pageSize,
  safeCurrentPage,
  totalPages,
  width,
  onPageChange,
  onPageSizeChange
}: DiaryPaginationBarProps) {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()

  return (
    <View
      style={[
        stateStyles.paginationBar,
        placement === 'top' ? stateStyles.paginationBarTop : stateStyles.paginationBarBottom,
        { borderColor: colors.borderSubtle }
      ]}
    >
      <View style={stateStyles.paginationMetaRow}>
        <Text
          style={[stateStyles.paginationInfo, { color: colors.textTertiary }]}
          numberOfLines={1}
        >
          {paginationInfo}
        </Text>
        <PageSizeSelector
          value={pageSize}
          options={[...DIARY_PAGE_SIZE_OPTIONS]}
          label={t('diary.per_page', '条/页')}
          onChange={(size) => {
            onPageSizeChange(size)
            onPageChange(1)
          }}
        />
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        bounces={false}
        style={stateStyles.paginationNavScroll}
        contentContainerStyle={stateStyles.paginationNavContent}
      >
        <Pagination
          current={safeCurrentPage}
          total={totalPages}
          onChange={onPageChange}
          siblingCount={width >= 400 ? 1 : 0}
          showJumper
        />
      </ScrollView>
    </View>
  )
})

export interface DiaryListStatusViewProps {
  entriesCount: number
  totalCount: number
  selectedMonth: Date | null
  hasActiveSearchOrFilter?: boolean
  loading: boolean
  storagePending?: boolean
  storageSlow?: boolean
  storageMountFailed?: boolean
  vaultSwitching?: boolean
  storageIndexing?: boolean
  showStoragePermission?: boolean
  onRequestStoragePermission?: () => void | Promise<void>
  onRetryStorageMount?: () => void | Promise<void>
  onViewAll: () => void
}

export function shouldShowDiaryListStatusView({
  entriesCount,
  totalCount,
  loading,
  storagePending = false,
  storageSlow = false,
  storageMountFailed = false,
  vaultSwitching = false,
  storageIndexing = false,
  showStoragePermission,
  onRequestStoragePermission
}: Pick<
  DiaryListStatusViewProps,
  | 'entriesCount'
  | 'totalCount'
  | 'loading'
  | 'storagePending'
  | 'storageSlow'
  | 'storageMountFailed'
  | 'vaultSwitching'
  | 'storageIndexing'
  | 'showStoragePermission'
  | 'onRequestStoragePermission'
>): boolean {
  if (showStoragePermission && onRequestStoragePermission) return true
  if (storagePending && entriesCount === 0) return true
  if ((storageSlow || storageMountFailed) && entriesCount === 0) return true
  if (vaultSwitching || (storageIndexing && entriesCount === 0 && totalCount === 0)) {
    return true
  }
  if (loading && entriesCount === 0) return true
  if (totalCount === 0) return true
  return false
}

export function DiaryListStatusView({
  entriesCount,
  totalCount,
  selectedMonth,
  hasActiveSearchOrFilter = false,
  loading,
  storagePending = false,
  storageSlow = false,
  storageMountFailed = false,
  vaultSwitching = false,
  storageIndexing = false,
  showStoragePermission,
  onRequestStoragePermission,
  onRetryStorageMount,
  onViewAll
}: DiaryListStatusViewProps): React.ReactElement | null {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()

  if (showStoragePermission && onRequestStoragePermission) {
    return (
      <View style={stateStyles.centered}>
        <StoragePermissionPrompt onRequest={onRequestStoragePermission} compact mode="required" />
      </View>
    )
  }

  if (storagePending && entriesCount === 0) {
    return (
      <View style={stateStyles.centered}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={[stateStyles.loadingText, { color: colors.textSecondary }]}>
          {t('storage.mounting', '正在准备日记存储…')}
        </Text>
        <Text style={[stateStyles.storageHintText, { color: colors.textTertiary }]}>
          {t(
            'storage.mounting_data_safe_hint',
            '正在连接 BaiShou_Root，本地日记仍保存在原目录，不会被清空。'
          )}
        </Text>
      </View>
    )
  }

  if ((storageSlow || storageMountFailed) && entriesCount === 0) {
    return (
      <View style={stateStyles.centered}>
        {storageMountFailed ? (
          <FolderX size={56} color={colors.primary} strokeWidth={2} style={{ opacity: 0.65 }} />
        ) : (
          <FolderOpen size={56} color={colors.primary} strokeWidth={2} style={{ opacity: 0.65 }} />
        )}
        <Text style={[stateStyles.storageTitle, { color: colors.textPrimary }]}>
          {storageMountFailed
            ? t(
                'storage.external_access_error',
                '无法访问外部 BaiShou_Root，请确认已开启「管理所有文件」权限。'
              )
            : t('storage.mounting_slow_title', '正在后台准备日记存储')}
        </Text>
        <Text style={[stateStyles.storageHintText, { color: colors.textSecondary }]}>
          {t(
            'storage.mounting_slow_desc',
            '数据没有丢失。白守正在连接 /storage/emulated/0/BaiShou_Root 并恢复索引，数据较多时可能需要一点时间。'
          )}
        </Text>
        {storageMountFailed && onRetryStorageMount ? (
          <TouchableOpacity
            style={[stateStyles.retryStorageButton, { backgroundColor: colors.primary }]}
            onPress={() => void onRetryStorageMount()}
            activeOpacity={0.85}
          >
            <Text style={[stateStyles.retryStorageButtonText, { color: colors.textOnPrimary }]}>
              {t('common.retry', '重试')}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
    )
  }

  if (vaultSwitching || (storageIndexing && entriesCount === 0 && totalCount === 0)) {
    return (
      <View style={stateStyles.centered}>
        <ShimmerLoadingText
          visible
          mode="inline"
          label={t('storage.indexing_title', '正在恢复日记索引')}
          fadeInMs={0}
          style={stateStyles.indexingShimmer}
        />
        <Text style={[stateStyles.storageHintText, { color: colors.textSecondary }]}>
          {t(
            'storage.indexing_desc',
            '数据没有丢失。白守已经连接到本地存储，正在扫描日记、会话和总结；数据较多时可能需要约一分钟。'
          )}
        </Text>
      </View>
    )
  }

  if (loading && entriesCount === 0) {
    return (
      <ShimmerLoadingText
        visible
        mode="inline"
        label={t('diary.loading_diary', '正在加载日记…')}
        fadeInMs={0}
      />
    )
  }

  if (totalCount === 0) {
    return (
      <View style={stateStyles.centered}>
        <Edit3 size={64} color={colors.primary} strokeWidth={2} style={{ opacity: 0.5 }} />
        <Text
          style={[
            stateStyles.emptyText,
            { color: colors.textTertiary, marginTop: sharedTokens.spacing.md }
          ]}
        >
          {hasActiveSearchOrFilter
            ? t('diary.no_matching_diaries', '未找到匹配的日记')
            : selectedMonth
              ? t('diary.no_diaries_month')
              : t('diary.no_diaries')}
        </Text>
        {selectedMonth && !hasActiveSearchOrFilter && (
          <TouchableOpacity onPress={onViewAll}>
            <Text style={[stateStyles.viewAllBtn, { color: colors.primary }]}>
              {t('common.view_all')}
            </Text>
          </TouchableOpacity>
        )}
      </View>
    )
  }

  return null
}

const stateStyles = StyleSheet.create({
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: sharedTokens.spacing.xl,
    gap: sharedTokens.spacing.md
  },
  loadingText: {
    marginTop: sharedTokens.spacing.mdTight,
    fontSize: mobileTypography.secondary.fontSize
  },
  storageTitle: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: '600',
    textAlign: 'center'
  },
  indexingShimmer: {
    flex: 0,
    paddingHorizontal: 0
  },
  storageHintText: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 22,
    textAlign: 'center'
  },
  retryStorageButton: {
    marginTop: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.mdPlus,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md
  },
  retryStorageButtonText: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  emptyText: {
    fontSize: mobileTypography.primary.fontSize,
    textAlign: 'center'
  },
  viewAllBtn: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '500'
  },
  paginationBar: { gap: sharedTokens.spacing.smPlus },
  paginationBarTop: {
    paddingTop: sharedTokens.spacing.xs,
    paddingBottom: sharedTokens.spacing.mdTight,
    marginBottom: sharedTokens.spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  paginationBarBottom: {
    paddingTop: sharedTokens.spacing.md,
    marginTop: sharedTokens.spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth
  },
  paginationMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  paginationInfo: { flex: 1, fontSize: mobileTypography.secondary.fontSize },
  paginationNavScroll: { alignSelf: 'stretch' },
  paginationNavContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: sharedTokens.spacing.xxs
  }
})
