import React from 'react'
import { Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { resolveUserTitleVisualConfig, type BaiShouCloudUserTitleDto } from '@baishou/shared'
import {
  Button,
  CloudUserTitleBadge,
  CrystalGlobeKeepsake,
  deriveCrystalGlobePalette,
  resolveCloudUserTitleDescription,
  resolveCloudUserTitleLabel,
  resolveCloudUserTitlePreset,
  resolveKeepsakeLeatherTheme,
  resolveKeepsakeSeasonName,
  resolveKeepsakeSeasonPalette,
  type useNativeTheme
} from '@baishou/ui/native'
import { officialCloudKeepsakeCardStyles as cardStyles } from './official-cloud-keepsake-cards.styles'
import { formatOfficialCloudLocalDateTime } from './official-cloud-mobile.utils'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileTitleShowcaseCardProps {
  item: BaiShouCloudUserTitleDto
  isEquipped: boolean
  isBusy: boolean
  isDark: boolean
  colors: ThemeColors
  animationsPaused?: boolean
  onToggleEquip: (item: BaiShouCloudUserTitleDto) => void
}

export const OfficialCloudMobileTitleShowcaseCard: React.FC<
  OfficialCloudMobileTitleShowcaseCardProps
> = ({ item, isEquipped, isBusy, isDark, colors, animationsPaused = false, onToggleEquip }) => {
  const { t } = useTranslation()
  const visualConfig = resolveUserTitleVisualConfig(item)
  const leather = resolveKeepsakeLeatherTheme(isDark)
  const resolvedDesc = resolveCloudUserTitleDescription(item, t)

  if (visualConfig) {
    const globePalette = deriveCrystalGlobePalette(
      visualConfig.foregroundColor,
      visualConfig.backgroundColor
    )
    const resolvedTitle = resolveCloudUserTitleLabel(item, t)
    const plaqueText = visualConfig.innerContent.plaqueText

    return (
      <View
        testID={`mobile-keepsake-title-${item.id}`}
        style={[
          cardStyles.titleShowcaseCard,
          {
            backgroundColor: colors.bgSurface,
            borderColor: isEquipped ? colors.primary : colors.borderControl
          }
        ]}
      >
        <View style={cardStyles.titleTopRow}>
          <View style={cardStyles.titleSeriesRow}>
            <Text
              style={[
                cardStyles.titleSeriesLabel,
                { color: isDark ? globePalette.fgLight : globePalette.fgDark }
              ]}
            >
              {t('official_cloud.keepsake_crystal_globe_tag', '水晶球信物')}
            </Text>
            {isEquipped ? (
              <View
                style={[
                  cardStyles.equippedStatusPill,
                  {
                    backgroundColor: colors.primaryLight,
                    borderColor: colors.primary
                  }
                ]}
              >
                <View style={[cardStyles.equippedDot, { backgroundColor: colors.primary }]} />
                <Text style={[cardStyles.equippedStatusText, { color: colors.primary }]}>
                  {t('official_cloud.keepsake_title_equipped_status', '当前佩戴中')}
                </Text>
              </View>
            ) : null}
          </View>

          <View
            style={[
              cardStyles.permanentPill,
              {
                backgroundColor: leather.softBadgeBg,
                borderColor: leather.borderColor
              }
            ]}
          >
            <Text style={[cardStyles.permanentPillText, { color: leather.titleAccentColor }]}>
              {t('official_cloud.keepsake_title_permanent_tag', '永久珍藏')}
            </Text>
          </View>
        </View>

        <View
          testID={`mobile-keepsake-title-pedestal-${item.id}`}
          style={[
            cardStyles.globeStage,
            {
              backgroundColor: colors.bgApp,
              borderColor: colors.borderMuted
            }
          ]}
        >
          <CrystalGlobeKeepsake
            testID={`mobile-keepsake-title-globe-${item.id}`}
            config={visualConfig}
            size={184}
            paused={animationsPaused}
          />
          <Text style={[cardStyles.globeHint, { color: colors.textTertiary }]}>
            {t('official_cloud.keepsake_crystal_globe_shake_hint', '轻触摇晃')}
          </Text>
        </View>

        <View style={cardStyles.globeMetaBlock}>
          {resolvedTitle ? (
            <Text
              testID={`mobile-keepsake-title-label-${item.id}`}
              style={[cardStyles.globeTitleText, { color: colors.textPrimary }]}
            >
              {resolvedTitle}
            </Text>
          ) : null}
          {plaqueText ? (
            <View
              testID={`mobile-keepsake-title-plaque-${item.id}`}
              style={[
                cardStyles.globePlaquePill,
                {
                  backgroundColor: colors.bgApp,
                  borderColor: colors.borderMuted
                }
              ]}
            >
              <Text style={[cardStyles.globePlaqueLabel, { color: colors.textTertiary }]}>
                {t('official_cloud.keepsake_crystal_globe_plaque_label', '铭牌镌刻')}
              </Text>
              <Text style={[cardStyles.globePlaqueValue, { color: colors.textSecondary }]}>
                {plaqueText}
              </Text>
            </View>
          ) : null}
        </View>

        {resolvedDesc ? (
          <Text style={[cardStyles.titleDesc, { color: colors.textSecondary }]}>
            {resolvedDesc}
          </Text>
        ) : null}

        <View style={[cardStyles.titleFooterRow, { borderTopColor: colors.borderSubtle }]}>
          <Text style={[cardStyles.titleMeta, { color: colors.textTertiary }]}>
            {t('official_cloud.keepsake_title_granted_at', '获得于 {{date}}', {
              date: formatOfficialCloudLocalDateTime(item.grantedAt)
            })}
          </Text>

          <Button
            testID={`mobile-keepsake-title-equip-${item.id}`}
            variant={isEquipped ? 'outline' : 'brand'}
            size="sm"
            isLoading={isBusy}
            isDisabled={isBusy}
            onPress={() => onToggleEquip(item)}
          >
            {isEquipped
              ? t('official_cloud.keepsake_title_equipped_unequip_btn', '已佩戴（点击卸下）')
              : t('official_cloud.keepsake_title_equip_btn', '佩戴')}
          </Button>
        </View>
      </View>
    )
  }

  const preset = resolveCloudUserTitlePreset(item)
  const palette = resolveKeepsakeSeasonPalette(preset, isDark)
  const seriesLabel = resolveKeepsakeSeasonName(preset, t)

  return (
    <View
      testID={`mobile-keepsake-title-${item.id}`}
      style={[
        cardStyles.titleShowcaseCard,
        {
          backgroundColor: colors.bgSurface,
          borderColor: isEquipped ? palette.borderColor : colors.borderControl
        }
      ]}
    >
      <View style={cardStyles.titleTopRow}>
        <View style={cardStyles.titleSeriesRow}>
          <Text style={[cardStyles.titleSeriesLabel, { color: palette.textColor }]}>
            {seriesLabel}
          </Text>
          {isEquipped ? (
            <View
              style={[
                cardStyles.equippedStatusPill,
                {
                  backgroundColor: colors.primaryLight,
                  borderColor: colors.primary
                }
              ]}
            >
              <View style={[cardStyles.equippedDot, { backgroundColor: colors.primary }]} />
              <Text style={[cardStyles.equippedStatusText, { color: colors.primary }]}>
                {t('official_cloud.keepsake_title_equipped_status', '当前佩戴中')}
              </Text>
            </View>
          ) : null}
        </View>

        <View
          style={[
            cardStyles.permanentPill,
            {
              backgroundColor: leather.softBadgeBg,
              borderColor: leather.borderColor
            }
          ]}
        >
          <Text style={[cardStyles.permanentPillText, { color: leather.titleAccentColor }]}>
            {t('official_cloud.keepsake_title_permanent_tag', '永久珍藏')}
          </Text>
        </View>
      </View>

      <View
        testID={`mobile-keepsake-title-pedestal-${item.id}`}
        style={[
          cardStyles.titlePedestal,
          {
            backgroundColor: palette.pedestalBg,
            borderColor: palette.pedestalBorder
          }
        ]}
      >
        <CloudUserTitleBadge title={item} size="md" />
      </View>

      {resolvedDesc ? (
        <Text style={[cardStyles.titleDesc, { color: colors.textSecondary }]}>{resolvedDesc}</Text>
      ) : null}

      <View style={[cardStyles.titleFooterRow, { borderTopColor: colors.borderSubtle }]}>
        <Text style={[cardStyles.titleMeta, { color: colors.textTertiary }]}>
          {t('official_cloud.keepsake_title_granted_at', '获得于 {{date}}', {
            date: formatOfficialCloudLocalDateTime(item.grantedAt)
          })}
        </Text>

        <Button
          testID={`mobile-keepsake-title-equip-${item.id}`}
          variant={isEquipped ? 'outline' : 'brand'}
          size="sm"
          isLoading={isBusy}
          isDisabled={isBusy}
          onPress={() => onToggleEquip(item)}
        >
          {isEquipped
            ? t('official_cloud.keepsake_title_equipped_unequip_btn', '已佩戴（点击卸下）')
            : t('official_cloud.keepsake_title_equip_btn', '佩戴')}
        </Button>
      </View>
    </View>
  )
}
