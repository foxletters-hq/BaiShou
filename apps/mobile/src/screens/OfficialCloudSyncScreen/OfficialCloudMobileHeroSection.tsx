import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import type { LucideIcon } from 'lucide-react-native'
import { Clock, ShieldCheck, Smartphone } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import type { useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileHeroSectionProps {
  colors: ThemeColors
  embedded?: boolean
}

export const OfficialCloudMobileHeroSection: React.FC<OfficialCloudMobileHeroSectionProps> = ({
  colors,
  embedded = false
}) => {
  const { t } = useTranslation()

  const highlights: Array<{
    id: string
    icon: LucideIcon
    title: string
    desc: string
  }> = [
    {
      id: 'e2ee',
      icon: ShieldCheck,
      title: t('official_cloud.feat_e2ee_title', '零知识端到端加密'),
      desc: t(
        'official_cloud.feat_e2ee_desc',
        '独立云同步密码在本机完成加密后再上传，云端仅托管密文，官方也无法查看。'
      )
    },
    {
      id: 'history',
      icon: Clock,
      title: t('official_cloud.feat_history_clean_title', '30 天历史版本控制'),
      desc: t(
        'official_cloud.feat_history_clean_desc',
        '每次修改与误删自动留存最近 30 天加密历史快照，随时一键回退。'
      )
    },
    {
      id: 'multi',
      icon: Smartphone,
      title: t('official_cloud.feat_multi_title', '多端实时互通与设备吊销'),
      desc: t(
        'official_cloud.feat_multi_desc',
        '桌面端与移动端无缝加密协同，随时查看在线设备并一键撤回遗失设备授权。'
      )
    }
  ]

  return (
    <View
      style={[
        embedded ? styles.embeddedWrap : styles.listCard,
        !embedded && { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
      ]}
    >
      {highlights.map((f, index) => {
        const Icon = f.icon
        return (
          <View
            key={f.id}
            style={[
              styles.listRow,
              index > 0 && {
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: colors.borderSubtle
              }
            ]}
          >
            <View style={[styles.featIconBox, { backgroundColor: colors.primaryLight }]}>
              <Icon size={15} color={colors.primary} strokeWidth={2} />
            </View>
            <View style={styles.flex1}>
              <Text style={[styles.featTitle, { color: colors.textPrimary }]}>{f.title}</Text>
              <Text style={[styles.caption, { color: colors.textSecondary }]}>{f.desc}</Text>
            </View>
          </View>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  listCard: {
    borderRadius: sharedTokens.radius.lg,
    borderWidth: 1,
    overflow: 'hidden'
  },
  embeddedWrap: {
    overflow: 'hidden'
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: sharedTokens.spacing.smPlus,
    paddingHorizontal: sharedTokens.spacing.mdSnug,
    paddingVertical: sharedTokens.spacing.mdTight
  },
  featIconBox: {
    width: 30,
    height: 30,
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1
  },
  featTitle: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600',
    marginBottom: 2
  },
  caption: { fontSize: mobileTypography.caption.fontSize, lineHeight: 18 },
  flex1: { flex: 1, minWidth: 0 }
})
