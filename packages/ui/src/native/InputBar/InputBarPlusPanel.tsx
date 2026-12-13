import React, { useMemo } from 'react'
import { Pressable, Text, View, useWindowDimensions } from 'react-native'
import { useTranslation } from 'react-i18next'
import {
  Camera,
  FileUp,
  Globe,
  Image as ImageIcon,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  Zap,
  type LucideIcon as LucideIconType
} from 'lucide-react-native'
import { LucideIcon } from '../icons/LucideIcon'
import { useNativeTheme } from '../theme'
import { sharedTokens } from '../../theme/tokens'
import type { AttachmentSourceChoice } from './attachment-picker.util'
import type { ContextUsageRingProps } from './ContextUsageRing'
import { ContextUsageStatusBar } from './ContextUsageStatusBar'
import type { InputBarModelSelector, InputBarProps } from './input-bar.types'
import {
  BAISHOU_PAPER_MIST_DARK,
  BAISHOU_PAPER_MIST_LIGHT,
  inputBarPlusPanelStyles as styles
} from './input-bar-plus-panel.styles'
import { ModelReasoningControl } from './ModelReasoningControl'
import { ReasoningEffortControl } from './ReasoningEffortControl'

export { BAISHOU_PAPER_MIST_DARK, BAISHOU_PAPER_MIST_LIGHT } from './input-bar-plus-panel.styles'

export interface InputBarPlusPanelProps {
  colors: ReturnType<typeof useNativeTheme>['colors']
  isDark: boolean
  hasChatBackground?: boolean
  modelSelector?: InputBarModelSelector
  reasoningEffort?: InputBarProps['reasoningEffort']
  contextUsage?: ContextUsageRingProps | null
  onPressContextUsage?: () => void
  searchMode?: boolean
  onToggleSearchMode?: () => void
  ttsMode?: 'always' | 'manual'
  onToggleTtsMode?: () => void
  onPickSource: (source: AttachmentSourceChoice) => void
  onShortcutPress: () => void
  onCreateSkill?: () => void
  onRecall?: () => void
  onOpenTools?: () => void
}

interface PlusActionTileItem {
  key: string
  label: string
  icon: LucideIconType
  active?: boolean
  disabled?: boolean
  onPress: () => void
}

export const InputBarPlusPanel = React.memo(function InputBarPlusPanel({
  colors,
  isDark,
  hasChatBackground = false,
  modelSelector,
  reasoningEffort,
  contextUsage,
  onPressContextUsage,
  searchMode = false,
  onToggleSearchMode,
  ttsMode = 'manual',
  onToggleTtsMode,
  onPickSource,
  onShortcutPress,
  onRecall,
  onOpenTools
}: InputBarPlusPanelProps) {
  const { t } = useTranslation()
  const { width: windowWidth } = useWindowDimensions()

  const tileWidth = useMemo(() => {
    const reserved = sharedTokens.spacing.smPlus * 2 + sharedTokens.spacing.sm * 3 + 2
    return Math.floor(Math.max(240, windowWidth - reserved) / 4)
  }, [windowWidth])

  const enabledBadgeLabel = t('agent.chat.plus_panel_enabled')
  const isAutoTtsEnabled = ttsMode === 'always'

  const tiles = useMemo<PlusActionTileItem[]>(() => {
    const base: PlusActionTileItem[] = [
      {
        key: 'album',
        label: t('agent.chat.plus_panel_album'),
        icon: ImageIcon,
        onPress: () => onPickSource('album')
      },
      {
        key: 'camera',
        label: t('agent.chat.plus_panel_camera'),
        icon: Camera,
        onPress: () => onPickSource('camera')
      },
      {
        key: 'files',
        label: t('agent.chat.plus_panel_files'),
        icon: FileUp,
        onPress: () => onPickSource('files')
      },
      {
        key: 'shortcuts',
        label: t('agent.chat.plus_panel_shortcuts'),
        icon: Zap,
        onPress: onShortcutPress
      },
      {
        key: 'recall',
        label: t('agent.chat.plus_panel_recall'),
        icon: Sparkles,
        disabled: !onRecall,
        onPress: () => onRecall?.()
      },
      {
        key: 'web_search',
        label: t('agent.chat.plus_panel_web_search'),
        icon: Globe,
        active: Boolean(searchMode),
        disabled: !onToggleSearchMode,
        onPress: () => onToggleSearchMode?.()
      },
      {
        key: 'auto_tts',
        label: t('agent.chat.plus_panel_auto_tts'),
        icon: Volume2,
        active: isAutoTtsEnabled,
        disabled: !onToggleTtsMode,
        onPress: () => onToggleTtsMode?.()
      },
      {
        key: 'tools',
        label: t('agent.chat.plus_panel_tools'),
        icon: SlidersHorizontal,
        disabled: !onOpenTools,
        onPress: () => onOpenTools?.()
      }
    ]
    return base
  }, [
    isAutoTtsEnabled,
    onOpenTools,
    onPickSource,
    onRecall,
    onShortcutPress,
    onToggleSearchMode,
    onToggleTtsMode,
    searchMode,
    t
  ])

  const trayBackground = colors.bgSurface
  const trayBorderColor = colors.borderSubtle
  const tileSurface = isDark ? BAISHOU_PAPER_MIST_DARK : BAISHOU_PAPER_MIST_LIGHT

  const hasTopModelOrReasoning = Boolean(
    modelSelector || (reasoningEffort && reasoningEffort.options.length > 0)
  )
  const hasModelContextCard = hasTopModelOrReasoning || Boolean(contextUsage)
  const groupedCardBg = tileSurface
  const groupedCardBorder = colors.borderSubtle
  const groupedDividerColor = colors.borderMuted

  return (
    <View
      style={[
        styles.trayCard,
        { backgroundColor: trayBackground, borderTopColor: trayBorderColor }
      ]}
    >
      {hasModelContextCard ? (
        <View
          style={[
            styles.modelContextCard,
            { backgroundColor: groupedCardBg, borderColor: groupedCardBorder }
          ]}
        >
          {modelSelector ? (
            <ModelReasoningControl
              currentProviderId={modelSelector.currentProviderId}
              currentModelId={modelSelector.currentModelId}
              currentProviderType={modelSelector.currentProviderType}
              displayModelName={modelSelector.displayModelName}
              providers={modelSelector.providers}
              onSelectModel={modelSelector.onSelectModel}
              onManageProviders={modelSelector.onManageProviders}
              reasoningEffort={modelSelector.reasoningEffort || reasoningEffort}
              hasChatBackground={hasChatBackground}
              fullWidth
              grouped
            />
          ) : reasoningEffort && reasoningEffort.options.length > 0 ? (
            <View style={styles.reasoningFallbackStrip}>
              <ReasoningEffortControl
                value={reasoningEffort.value}
                options={reasoningEffort.options}
                onChange={reasoningEffort.onChange}
              />
            </View>
          ) : null}

          {hasTopModelOrReasoning && contextUsage ? (
            <View style={[styles.modelContextDivider, { backgroundColor: groupedDividerColor }]} />
          ) : null}

          {contextUsage ? (
            <ContextUsageStatusBar {...contextUsage} grouped onPress={onPressContextUsage} />
          ) : null}
        </View>
      ) : null}

      <View style={styles.grid}>
        {tiles.map((tile) => {
          const isActive = Boolean(tile.active)
          const tileBg = isActive
            ? isDark
              ? colors.bgSurfaceHigh
              : colors.primaryLight
            : tileSurface
          const tileBorder = isActive ? colors.primary : colors.borderSubtle
          const haloBg = isActive
            ? `rgba(${colors.primaryRgb}, ${isDark ? 0.28 : 0.16})`
            : colors.bgSurfaceHigh

          return (
            <Pressable
              key={tile.key}
              disabled={tile.disabled}
              onPress={tile.onPress}
              accessibilityRole="button"
              accessibilityState={{ selected: isActive, disabled: tile.disabled }}
              accessibilityLabel={isActive ? `${tile.label} ${enabledBadgeLabel}` : tile.label}
              style={({ pressed }) => [
                styles.tile,
                {
                  width: tileWidth,
                  backgroundColor: tileBg,
                  borderColor: tileBorder,
                  opacity: tile.disabled ? 0.45 : pressed ? 0.8 : 1
                }
              ]}
            >
              {isActive ? (
                <View style={[styles.enabledBadge, { backgroundColor: colors.primary }]}>
                  <Text style={[styles.enabledBadgeText, { color: colors.textOnPrimary }]}>
                    {enabledBadgeLabel}
                  </Text>
                </View>
              ) : null}
              <View style={[styles.iconHalo, { backgroundColor: haloBg }]}>
                <LucideIcon
                  icon={tile.icon}
                  size={18}
                  color={isActive ? colors.primary : colors.textPrimary}
                />
              </View>
              <Text
                style={[
                  styles.tileLabel,
                  {
                    color: isActive ? colors.primary : colors.textSecondary,
                    fontWeight: isActive ? '600' : '500'
                  }
                ]}
                numberOfLines={1}
              >
                {tile.label}
              </Text>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
})
