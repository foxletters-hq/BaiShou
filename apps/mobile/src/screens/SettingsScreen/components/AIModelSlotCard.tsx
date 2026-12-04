import React from 'react'
import { Text, TouchableOpacity, View, type ViewStyle } from 'react-native'
import type { LucideIcon } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { Button, HelpTooltip, useNativeTheme } from '@baishou/ui/native'
import { ProviderBrandIcon } from './ProviderBrandIcon'
import { aiModelsSectionStyles as styles } from './ai-models-section.styles'
import type { MobileModelSlotPresentation } from './ai-models-section.util'

export interface AIModelSlotCardProps {
  icon: LucideIcon
  label: string
  tooltip: string
  forEmbedding: boolean
  cardStyle: ViewStyle
  isSet: boolean
  providerId: string
  providerType?: string
  displayModelText: string
  presentation: MobileModelSlotPresentation
  onPressSelector: () => void
  onEditInGlobal: () => void
  onResetToGlobal?: () => void
}

export const AIModelSlotCard: React.FC<AIModelSlotCardProps> = ({
  icon: RouteIcon,
  label,
  tooltip,
  forEmbedding,
  cardStyle,
  isSet,
  providerId,
  providerType,
  displayModelText,
  presentation,
  onPressSelector,
  onEditInGlobal,
  onResetToGlobal
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const {
    isEmbeddingLocked,
    isSlotOverridden,
    showStatusRow,
    showInlineFollowingBadge,
    emptyLabelKind
  } = presentation

  return (
    <View style={[styles.routingCard, cardStyle]}>
      <View style={styles.routeHeader}>
        <View
          style={[
            styles.routeIcon,
            {
              backgroundColor: forEmbedding ? colors.errorContainer : colors.primaryContainer
            }
          ]}
        >
          <RouteIcon
            size={20}
            color={forEmbedding ? colors.error : colors.primary}
            strokeWidth={2}
          />
        </View>
        <View style={styles.titleRow}>
          <Text style={[styles.routeName, { color: colors.textPrimary }]}>{label}</Text>
          <HelpTooltip content={tooltip} size={16} />
        </View>
      </View>

      <TouchableOpacity
        style={[
          styles.selectorBtn,
          {
            backgroundColor: colors.bgSurface,
            borderColor: colors.borderControl,
            opacity: isEmbeddingLocked ? 0.72 : 1
          }
        ]}
        activeOpacity={0.7}
        onPress={onPressSelector}
      >
        <View style={styles.selectorValueWrap}>
          {isSet ? (
            <ProviderBrandIcon providerId={providerId} providerType={providerType} size={18} />
          ) : null}
          <Text
            style={[
              styles.selectorValue,
              { color: isSet ? colors.textPrimary : colors.textTertiary }
            ]}
            numberOfLines={3}
          >
            {isSet
              ? displayModelText
              : emptyLabelKind === 'following_global'
                ? t('ai_config.slot_following_global', '跟随全局默认')
                : t('models.click_to_assign', '点击分配默认处理模型')}
          </Text>
        </View>
        <View style={styles.selectorTrailing}>
          {showInlineFollowingBadge ? (
            <View
              style={[styles.selectorFollowingBadge, { backgroundColor: colors.bgSurfaceNormal }]}
            >
              <Text
                style={[styles.selectorFollowingBadgeText, { color: colors.textSecondary }]}
                numberOfLines={1}
              >
                {t('ai_config.slot_following_global', '跟随全局默认')}
              </Text>
            </View>
          ) : null}
          <Text style={[styles.chevron, { color: colors.textTertiary }]}>›</Text>
        </View>
      </TouchableOpacity>

      {showStatusRow ? (
        <View style={styles.statusRow}>
          {isEmbeddingLocked ? (
            <>
              <View style={[styles.statusBadge, { backgroundColor: colors.bgSurfaceNormal }]}>
                <Text style={[styles.statusBadgeText, { color: colors.textSecondary }]}>
                  {t('ai_config.embedding_global_only_badge', '全局共用')}
                </Text>
              </View>
              <Button size="sm" variant="outlined" onPress={onEditInGlobal}>
                {t('ai_config.edit_in_global', '前往全局修改')}
              </Button>
            </>
          ) : isSlotOverridden && onResetToGlobal ? (
            <>
              <View style={[styles.statusBadge, { backgroundColor: colors.primaryContainer }]}>
                <Text style={[styles.statusBadgeText, { color: colors.primary }]}>
                  {t('ai_config.slot_vault_overridden', '本小窝专属')}
                </Text>
              </View>
              <Button size="sm" variant="outlined" onPress={onResetToGlobal}>
                {t('ai_config.reset_slot_to_global', '恢复跟随全局')}
              </Button>
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}
