import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import type { useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export const OfficialCloudMobileSetupGuideList: React.FC<{ colors: ThemeColors }> = ({
  colors
}) => {
  const { t } = useTranslation()
  const guideItems = [
    {
      num: '1',
      title: t('official_cloud.key_guide_1_title', '它是独立的「云同步加密密码」（专属内容锁）'),
      desc: t(
        'official_cloud.key_guide_1_desc',
        '这不是手机本地锁屏密码，也不是白守账号登录密码，而是专门用来在上传云端前加密你私密日记与文件的独立密码。'
      )
    },
    {
      num: '2',
      title: t('official_cloud.key_guide_2_title', '上传前在本机完成加密，防止隐私泄露'),
      desc: t(
        'official_cloud.key_guide_2_desc',
        '日记、图片和 AI 记忆在离开这台设备前就会完成端到端加密，连白守官方服务器也无法查看任何明文内容。'
      )
    },
    {
      num: '3',
      title: t('official_cloud.key_guide_3_title', '无法通过邮箱重置，务必存好恢复码'),
      desc: t(
        'official_cloud.key_guide_3_desc',
        '正因官方不保存这把加密密码，一旦遗忘无法找回；下一步生成的「应急恢复码」是唯一备用钥匙。'
      )
    }
  ]

  return (
    <View style={styles.guideList}>
      {guideItems.map((g) => (
        <View
          key={g.num}
          style={[
            styles.guideCard,
            { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
          ]}
        >
          <View style={[styles.guideNum, { backgroundColor: colors.primaryLight }]}>
            <Text style={[styles.guideNumText, { color: colors.primary }]}>{g.num}</Text>
          </View>
          <View style={styles.flex1}>
            <Text style={[styles.guideTitle, { color: colors.textPrimary }]}>{g.title}</Text>
            <Text style={[styles.guideDesc, { color: colors.textSecondary }]}>{g.desc}</Text>
          </View>
        </View>
      ))}
    </View>
  )
}

export const OfficialCloudMobileRecoveryUsageGuide: React.FC<{ colors: ThemeColors }> = ({
  colors
}) => {
  const { t } = useTranslation()
  return (
    <View
      style={[
        styles.usageCard,
        { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
      ]}
    >
      <Text style={[styles.guideTitle, { color: colors.textPrimary }]}>
        {t('official_cloud.recovery_purpose_title', '用途说明')}
      </Text>
      <Text style={[styles.guideDesc, { color: colors.textSecondary }]}>
        {t(
          'official_cloud.recovery_purpose_desc',
          '当你忘记「云同步加密密码」时，它是唯一能解密找回云端日记并重设密码的备用钥匙。'
        )}
      </Text>
      <Text style={[styles.guideTitle, styles.sectionGap, { color: colors.textPrimary }]}>
        {t('official_cloud.recovery_where_title', '在哪里填写？')}
      </Text>
      <Text style={[styles.guideDesc, { color: colors.textSecondary }]}>
        {t(
          'official_cloud.recovery_where_1',
          '① 换新手机 / 新电脑首次登录验证时，在解锁弹窗切换至「用应急恢复码解锁」填写；'
        )}
      </Text>
      <Text style={[styles.guideDesc, { color: colors.textSecondary }]}>
        {t(
          'official_cloud.recovery_where_2',
          '② 在已登录设备上忘记原密码想重设时，点击「修改加密密码」→ 切换至「用应急恢复码重设」即可重设新密码。'
        )}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  flex1: { flex: 1, minWidth: 0 },
  guideList: { gap: sharedTokens.spacing.xsPlus },
  guideCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: sharedTokens.spacing.xsPlus,
    padding: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1
  },
  guideNum: {
    width: 20,
    height: 20,
    borderRadius: sharedTokens.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1
  },
  guideNumText: { fontSize: mobileTypography.caption.fontSize, fontWeight: '700' },
  guideTitle: { fontSize: mobileTypography.caption.fontSize, fontWeight: '600' },
  guideDesc: { fontSize: mobileTypography.caption.fontSize, lineHeight: 17, marginTop: 2 },
  usageCard: {
    padding: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    gap: 2
  },
  sectionGap: { marginTop: sharedTokens.spacing.xs }
})
