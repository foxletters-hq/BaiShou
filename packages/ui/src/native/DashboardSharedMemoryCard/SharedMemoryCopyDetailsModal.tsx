import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import type { SharedMemoryCopyPreview } from '@baishou/shared'
import { useNativeTheme } from '../../native/theme'
import { Modal } from '../Modal/Modal'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { buildSharedMemoryPreviewChips } from '../../shared/shared-memory-preview.util'
import { formatCompactTokenCount } from '../../shared/token-usage-display'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export interface SharedMemoryCopyDetailsModalProps {
  visible: boolean
  onClose: () => void
  lookbackMonths: number
  preview?: SharedMemoryCopyPreview | null
}

export function SharedMemoryCopyDetailsModal({
  visible,
  onClose,
  lookbackMonths,
  preview
}: SharedMemoryCopyDetailsModalProps) {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()

  if (!visible || !preview || preview.total === 0) return null

  const items = buildSharedMemoryPreviewChips(preview, (key, fallback) => t(key, fallback))
  const unit = t('summary.copy_preview_unit', '篇')
  const lookbackLabel = t('summary.lookback_period', '过去 $months 个月').replace(
    '$months',
    String(lookbackMonths)
  )

  return (
    <Modal visible={visible} onClose={onClose} avoidKeyboard={false}>
      <View style={styles.header}>
        <View style={styles.titleGroup}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>
            {t('summary.copy_preview_title', '复制将包含')}
          </Text>
          <Text style={[styles.subtitle, { color: colors.textTertiary }]}>{lookbackLabel}</Text>
        </View>
        <Pressable
          onPress={onClose}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel={t('common.close', '关闭')}
          style={[styles.closeBtn, { backgroundColor: colors.bgSurfaceNormal }]}
        >
          <X size={16} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </Pressable>
      </View>

      <View style={styles.list}>
        {items.map((item) => (
          <View
            key={item.key}
            style={[
              styles.row,
              {
                backgroundColor: colors.bgSurfaceLowest,
                borderColor: colors.borderMuted
              }
            ]}
          >
            <Text style={[styles.rowLabel, { color: colors.textPrimary }]}>{item.label}</Text>
            <View style={[styles.rowBadge, { backgroundColor: colors.primaryLight }]}>
              <Text style={[styles.rowBadgeText, { color: colors.primary }]}>
                {item.count}
                {unit}
              </Text>
            </View>
          </View>
        ))}
      </View>

      <View style={[styles.footer, { borderTopColor: colors.borderSubtle }]}>
        <Text style={[styles.footerTotal, { color: colors.textPrimary }]}>
          {t('summary.copy_preview_total', '共 {{count}} 项', { count: preview.total })}
        </Text>
        <Text style={[styles.footerMeta, { color: colors.textTertiary }]}>
          {t('summary.copy_preview_estimated_size', '约 {{chars}} 字 · 约 {{tokens}} tokens', {
            chars: preview.estimatedChars.toLocaleString(),
            tokens: formatCompactTokenCount(preview.estimatedTokens)
          })}
        </Text>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm,
    marginBottom: sharedTokens.spacing.mdTight
  },
  titleGroup: {
    flex: 1,
    minWidth: 0,
    gap: sharedTokens.spacing.xxs
  },
  title: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: '600'
  },
  subtitle: {
    fontSize: mobileTypography.caption.fontSize
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: sharedTokens.radius.full,
    alignItems: 'center',
    justifyContent: 'center'
  },
  list: {
    gap: sharedTokens.spacing.xsPlus
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: sharedTokens.spacing.mdSnug,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: StyleSheet.hairlineWidth
  },
  rowLabel: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '500'
  },
  rowBadge: {
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full
  },
  rowBadgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  footer: {
    marginTop: sharedTokens.spacing.md,
    paddingTop: sharedTokens.spacing.smPlus,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xs
  },
  footerTotal: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  footerMeta: {
    fontSize: mobileTypography.caption.fontSize
  }
})
