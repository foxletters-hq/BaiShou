import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { Copy, LifeBuoy, Mail, Users } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { useNativeToast, type useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export const MOBILE_OFFICIAL_QQ_GROUP_1 = '234030411'
export const MOBILE_OFFICIAL_QQ_GROUP_2 = '618635637'
export const MOBILE_OFFICIAL_SUPPORT_EMAIL = 'ansontrio1004@gmail.com'

export interface OfficialCloudMobileSupportCardProps {
  colors: ThemeColors
}

export const OfficialCloudMobileSupportCard: React.FC<OfficialCloudMobileSupportCardProps> = ({
  colors
}) => {
  const { t } = useTranslation()
  const toast = useNativeToast()

  const handleCopy = async (value: string, successText: string) => {
    try {
      await Clipboard.setStringAsync(value)
      toast.showSuccess(successText)
    } catch {
      toast.showError(t('common.copy_failed', '复制失败，请手动复制'))
    }
  }

  return (
    <View
      style={[styles.card, { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }]}
    >
      <View style={styles.headerRow}>
        <LifeBuoy size={15} color={colors.textSecondary} strokeWidth={2} />
        <Text style={[styles.title, { color: colors.textPrimary }]}>
          {t('official_cloud.support_section_title', '联系官方与帮助支持')}
        </Text>
      </View>

      <Text style={[styles.caption, { color: colors.textSecondary }]}>
        {t(
          'official_cloud.support_section_desc',
          '如遇订阅账单疑问、多端同步异常或加密恢复问题，推荐加入白守官方 QQ 群反馈（群内联系可获优先处理），也可复制官方邮箱联系我们。'
        )}
      </Text>

      <View style={styles.chipsWrap}>
        <TouchableOpacity
          style={[
            styles.chip,
            { backgroundColor: colors.bgSurface, borderColor: colors.borderControl }
          ]}
          activeOpacity={0.75}
          onPress={() =>
            void handleCopy(
              MOBILE_OFFICIAL_QQ_GROUP_1,
              t('official_cloud.toast_copied_qq_1', '已复制白守 1 群群号：234030411')
            )
          }
          accessibilityRole="button"
        >
          <Users size={13} color={colors.textSecondary} />
          <Text style={[styles.chipLabel, { color: colors.textSecondary }]}>
            {t('official_cloud.support_qq_group_1', '白守 1 群')}
          </Text>
          <Text style={[styles.chipVal, { color: colors.textPrimary }]}>
            {MOBILE_OFFICIAL_QQ_GROUP_1}
          </Text>
          <Copy size={12} color={colors.textTertiary} />
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.chip,
            { backgroundColor: colors.bgSurface, borderColor: colors.borderControl }
          ]}
          activeOpacity={0.75}
          onPress={() =>
            void handleCopy(
              MOBILE_OFFICIAL_QQ_GROUP_2,
              t('official_cloud.toast_copied_qq_2', '已复制白守 2 群群号：618635637')
            )
          }
          accessibilityRole="button"
        >
          <Users size={13} color={colors.textSecondary} />
          <Text style={[styles.chipLabel, { color: colors.textSecondary }]}>
            {t('official_cloud.support_qq_group_2', '白守 2 群')}
          </Text>
          <Text style={[styles.chipVal, { color: colors.textPrimary }]}>
            {MOBILE_OFFICIAL_QQ_GROUP_2}
          </Text>
          <Copy size={12} color={colors.textTertiary} />
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.chip,
            { backgroundColor: colors.bgSurface, borderColor: colors.borderControl }
          ]}
          activeOpacity={0.75}
          onPress={() =>
            void handleCopy(
              MOBILE_OFFICIAL_SUPPORT_EMAIL,
              t('official_cloud.toast_copied_email', '已复制官方联系邮箱：ansontrio1004@gmail.com')
            )
          }
          accessibilityRole="button"
        >
          <Mail size={13} color={colors.textSecondary} />
          <Text style={[styles.chipVal, { color: colors.textPrimary }]}>
            {MOBILE_OFFICIAL_SUPPORT_EMAIL}
          </Text>
          <Copy size={12} color={colors.textTertiary} />
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    borderRadius: sharedTokens.radius.lg,
    borderWidth: 1,
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.xsPlus
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  title: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  caption: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus,
    marginTop: 2
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: 6,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1
  },
  chipLabel: {
    fontSize: mobileTypography.caption.fontSize
  },
  chipVal: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  }
})
