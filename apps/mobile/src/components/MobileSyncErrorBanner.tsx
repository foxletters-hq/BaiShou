import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { CircleAlert } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import type { MobileSyncErrorInfo } from '../providers/sync-error-state.types'

export interface MobileSyncErrorBannerProps {
  error: MobileSyncErrorInfo | null | undefined
}

/**
 * 同步最近失败摘要横幅：当同步失败（含 409/网络/权限异常）时持续在设置卡片展示，
 * 避免用户错过瞬时 Toast 或在弹窗关闭前后漏看报错详情。
 */
export const MobileSyncErrorBanner: React.FC<MobileSyncErrorBannerProps> = ({ error }) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()

  if (!error) return null

  const showDetail = Boolean(error.detail && error.detail.trim() !== error.message.trim())

  return (
    <View
      testID="mobile-sync-error-banner"
      style={[
        styles.banner,
        {
          backgroundColor: colors.errorContainer,
          borderColor: colors.error
        }
      ]}
    >
      <View style={styles.titleRow}>
        <CircleAlert size={16} color={colors.error} strokeWidth={2} />
        <Text style={[styles.title, { color: colors.error }]}>
          {t('data_sync.last_sync_error_title', '最近一次同步失败')}
        </Text>
      </View>
      <Text style={[styles.message, { color: colors.textPrimary }]}>{error.message}</Text>
      {showDetail ? (
        <Text selectable style={[styles.detail, { color: colors.textTertiary }]}>
          {error.detail}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: sharedTokens.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: sharedTokens.spacing.smPlus,
    gap: sharedTokens.spacing.xs
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  title: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    lineHeight: 18
  },
  message: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  },
  detail: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 16
  }
})
