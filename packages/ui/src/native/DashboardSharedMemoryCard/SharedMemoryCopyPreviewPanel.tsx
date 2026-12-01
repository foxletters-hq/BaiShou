import { useTranslation } from 'react-i18next'
import React from 'react'
import { View, Text, StyleSheet, ActivityIndicator, Pressable } from 'react-native'
import { ChevronRight } from 'lucide-react-native'
import type { SharedMemoryCopyPreview } from '@baishou/shared'
import { useNativeTheme } from '../../native/theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { formatCompactTokenCount } from '../../shared/token-usage-display'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export function SharedMemoryCopyPreviewPanel({
  preview,
  loading,
  onOpenDetails
}: {
  preview?: SharedMemoryCopyPreview | null
  loading?: boolean
  onOpenDetails?: () => void
}) {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()

  if (loading && !preview) {
    return (
      <View
        style={[
          previewStyles.panel,
          previewStyles.panelLoading,
          { backgroundColor: colors.bgSurfaceLowest, borderColor: colors.borderMuted }
        ]}
      >
        <ActivityIndicator size="small" color={colors.primary} />
        <Text style={[previewStyles.loadingText, { color: colors.textSecondary }]}>
          {t('summary.copy_preview_loading', '正在统计可复制内容…')}
        </Text>
      </View>
    )
  }

  if (!preview) return null

  if (preview.total === 0) {
    return (
      <View
        style={[
          previewStyles.panel,
          { backgroundColor: colors.bgSurfaceLowest, borderColor: colors.borderMuted }
        ]}
      >
        <Text style={[previewStyles.emptyText, { color: colors.textSecondary }]}>
          {t('summary.copy_preview_empty', '当前回溯范围内暂无可复制内容')}
        </Text>
      </View>
    )
  }

  return (
    <Pressable
      onPress={onOpenDetails}
      disabled={!onOpenDetails}
      accessibilityRole={onOpenDetails ? 'button' : undefined}
      style={({ pressed }) => [
        previewStyles.panel,
        previewStyles.interactiveBar,
        {
          backgroundColor: colors.bgSurfaceLowest,
          borderColor: colors.borderMuted,
          opacity: pressed && onOpenDetails ? 0.85 : 1
        }
      ]}
    >
      <View style={previewStyles.barLeft}>
        <View style={previewStyles.line1}>
          <Text style={[previewStyles.title, { color: colors.textPrimary }]}>
            {t('summary.copy_preview_title', '复制将包含')}
          </Text>
          <Text style={[previewStyles.sep, { color: colors.textTertiary }]}>·</Text>
          <Text style={[previewStyles.count, { color: colors.textSecondary }]}>
            {t('summary.copy_preview_total', '共 {{count}} 项', { count: preview.total })}
          </Text>
          {loading ? <ActivityIndicator size={12} color={colors.textTertiary} /> : null}
        </View>
        <Text style={[previewStyles.size, { color: colors.textTertiary }]}>
          {t('summary.copy_preview_estimated_size', '约 {{chars}} 字 · 约 {{tokens}} tokens', {
            chars: preview.estimatedChars.toLocaleString(),
            tokens: formatCompactTokenCount(preview.estimatedTokens)
          })}
        </Text>
      </View>
      {onOpenDetails ? (
        <View style={previewStyles.barAction}>
          <Text style={[previewStyles.actionText, { color: colors.primary }]}>
            {t('summary.copy_preview_view_details', '查看明细')}
          </Text>
          <ChevronRight size={14} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </View>
      ) : null}
    </Pressable>
  )
}

const previewStyles = StyleSheet.create({
  panel: {
    marginTop: sharedTokens.spacing.md,
    marginBottom: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.mdTight,
    paddingHorizontal: sharedTokens.spacing.mdSnug,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    gap: sharedTokens.spacing.sm
  },
  panelLoading: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  interactiveBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  barLeft: {
    flex: 1,
    minWidth: 0,
    gap: sharedTokens.spacing.xxs
  },
  line1: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xs
  },
  title: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  sep: {
    fontSize: mobileTypography.caption.fontSize
  },
  count: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  loadingText: {
    fontSize: mobileTypography.caption.fontSize
  },
  size: {
    fontSize: mobileTypography.caption.fontSize
  },
  barAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0
  },
  actionText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  emptyText: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  }
})
