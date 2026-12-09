import React from 'react'
import { Pressable, Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { IdCard } from 'lucide-react-native'
import { useNativeTheme } from '../theme'
import type { NativeIdentitySettingsCardProps } from './identity-settings.types'
import { SettingsListLeadingIcon } from '../settings/SettingsListLeadingIcon'
import { settingsHubListStyles as hubStyles } from '../settings/settings-hub.styles'
import { HelpTooltip } from '../Tooltip/HelpTooltip'
import { DEFAULT_STROKE_WIDTH, NAV_ICON_SIZE } from '../../shared/icons/icon-sizes'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export const IdentitySettingsCard: React.FC<NativeIdentitySettingsCardProps> = ({
  profile,
  onManageIdentity
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const activeId = profile.activePersonaId || ''

  const usageItems = [
    t(
      'settings.identity_help_item_facts',
      '记录常驻背景信息（如称呼、生日、职业、生活习惯与相处偏好）'
    ),
    t(
      'settings.identity_help_item_multi',
      '创建多张身份卡（如日常、工作、创作），应对不同交流场景'
    ),
    t(
      'settings.identity_help_item_bind',
      '既可设置默认身份卡，也可为不同 AI 伙伴单独绑定专属身份卡'
    )
  ]

  const identityHelpContent = (
    <View style={{ gap: sharedTokens.spacing.mdTight }}>
      <Text
        style={{
          fontSize: mobileTypography.secondary.fontSize,
          color: colors.textPrimary,
          lineHeight: 20
        }}
      >
        {t(
          'settings.identity_help_intro',
          '身份卡用于设定你在 AI 伙伴眼中的个人资料、称呼偏好与背景信息。对话与生成总结时，伙伴会自动读取当前绑定的身份卡，无需在每次聊天中重复介绍自己。'
        )}
      </Text>
      <View style={{ gap: sharedTokens.spacing.xsPlus }}>
        <Text
          style={{
            fontSize: mobileTypography.secondary.fontSize,
            fontWeight: '600',
            color: colors.textPrimary
          }}
        >
          {t('settings.identity_help_usage_title', '你可以这样使用：')}
        </Text>
        <View
          style={{
            gap: sharedTokens.spacing.xsPlus,
            paddingLeft: sharedTokens.spacing.xxs
          }}
        >
          {usageItems.map((item) => (
            <View
              key={item}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: sharedTokens.spacing.sm
              }}
            >
              <View
                style={{
                  width: 5,
                  height: 5,
                  borderRadius: 2.5,
                  backgroundColor: colors.primary
                }}
              />
              <Text
                style={{
                  fontSize: mobileTypography.secondary.fontSize,
                  color: colors.textSecondary,
                  lineHeight: 18,
                  flex: 1
                }}
              >
                {item}
              </Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  )

  return (
    <Pressable
      onPress={() => onManageIdentity?.()}
      disabled={!onManageIdentity}
      style={({ pressed }) => [
        hubStyles.row,
        { opacity: !onManageIdentity ? 0.45 : pressed ? 0.7 : 1 }
      ]}
      accessibilityRole="button"
      accessibilityLabel={t('settings.identity_card')}
    >
      <SettingsListLeadingIcon>
        <IdCard
          size={NAV_ICON_SIZE}
          strokeWidth={DEFAULT_STROKE_WIDTH}
          color={colors.textSecondary}
        />
      </SettingsListLeadingIcon>
      <View style={{ flex: 1 }}>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', gap: sharedTokens.spacing.xsPlus }}
        >
          <Text style={[hubStyles.rowTitle, { color: colors.textPrimary }]}>
            {t('settings.identity_card')}
          </Text>
          <View
            onStartShouldSetResponder={() => true}
            onTouchEnd={(e) => {
              e.stopPropagation()
            }}
          >
            <HelpTooltip content={identityHelpContent} />
          </View>
        </View>
        <Text
          style={{
            color: colors.textSecondary,
            marginTop: sharedTokens.spacing.xxs,
            fontSize: mobileTypography.secondary.fontSize
          }}
        >
          {t('settings.identity_current_named', { name: activeId })}
        </Text>
      </View>
      <Text style={[hubStyles.hubChevron, { color: colors.textTertiary }]}>›</Text>
    </Pressable>
  )
}
