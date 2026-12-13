import React, { useCallback, useState } from 'react'
import { Image, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { ImagePlus } from 'lucide-react-native'
import {
  CHAT_BACKGROUND_BLUR_MAX,
  CHAT_BACKGROUND_BLUR_MIN,
  CHAT_BACKGROUND_CROP_ASPECT,
  CHAT_BACKGROUND_OVERLAY_TRANSPARENCY_MAX,
  CHAT_BACKGROUND_OVERLAY_TRANSPARENCY_MIN,
  chatBackgroundOverlayAlpha,
  chatBackgroundOverlayOpacityFromTransparency,
  chatBackgroundOverlayTransparencyFromOpacity,
  normalizeChatBackgroundBlur,
  normalizeChatBackgroundOverlayOpacity
} from '@baishou/shared'
import { DEFAULT_STROKE_WIDTH, NAV_ICON_SIZE } from '../../shared/icons/icon-sizes'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import { Button } from '../Button'
import { Modal, modalActionsStyle } from '../Modal/Modal'
import { SettingsListLeadingIcon } from '../settings/SettingsListLeadingIcon'
import { SettingsSliderRow } from '../settings/SettingsSliderRow'
import { settingsHubListStyles } from '../settings/settings-hub.styles'
import { useNativeTheme } from '../theme'

const STAGE_ASPECT_RATIO = CHAT_BACKGROUND_CROP_ASPECT[0] / CHAT_BACKGROUND_CROP_ASPECT[1]

export interface ChatBackgroundSettingsProps {
  backgroundPath?: string | null
  resolvedBackgroundUri?: string | null
  blur?: number
  overlayOpacity?: number
  /** 当前活跃小窝名称；用于提示按小窝独立生效 */
  activeVaultName?: string | null
  onPickBackground: () => void
  onClearBackground: () => void
  onBlurChange?: (value: number) => void
  onOverlayOpacityChange?: (value: number) => void
  embedded?: boolean
  isLast?: boolean
}

export const ChatBackgroundSettingsCard: React.FC<ChatBackgroundSettingsProps> = ({
  backgroundPath,
  resolvedBackgroundUri,
  blur = 0,
  overlayOpacity = 0,
  activeVaultName,
  onPickBackground,
  onClearBackground,
  onBlurChange,
  onOverlayOpacityChange,
  embedded = false,
  isLast = false
}) => {
  const { t } = useTranslation()
  const { colors, tokens } = useNativeTheme()
  const [modalOpen, setModalOpen] = useState(false)
  const [liveBlur, setLiveBlur] = useState<number | null>(null)
  const [liveTransparency, setLiveTransparency] = useState<number | null>(null)

  const persistedBlur = normalizeChatBackgroundBlur(blur)
  const persistedOpacity = normalizeChatBackgroundOverlayOpacity(overlayOpacity)
  const persistedTransparency = chatBackgroundOverlayTransparencyFromOpacity(persistedOpacity)

  const stageBlur = liveBlur ?? persistedBlur
  const stageTransparency = liveTransparency ?? persistedTransparency
  const stageScrimAlpha = chatBackgroundOverlayAlpha(
    chatBackgroundOverlayOpacityFromTransparency(stageTransparency)
  )

  const hasWallpaper = Boolean(backgroundPath)
  const baseSummaryLabel = hasWallpaper
    ? t('settings.chat_background_custom', '已启用自定义图片')
    : t('settings.chat_background_default', '默认纯色')
  const vaultScopeHint = activeVaultName
    ? t('settings.chat_background_vault_scoped_hint', '仅当前小窝「{{name}}」生效', {
        name: activeVaultName
      })
    : null

  const handleCloseSheet = useCallback(() => {
    setLiveBlur(null)
    setLiveTransparency(null)
    setModalOpen(false)
  }, [])

  const handleBlurCommit = useCallback(
    (nextValue: number) => {
      setLiveBlur(null)
      onBlurChange?.(nextValue)
    },
    [onBlurChange]
  )

  const handleTransparencyCommit = useCallback(
    (nextTransparency: number) => {
      setLiveTransparency(null)
      onOverlayOpacityChange?.(chatBackgroundOverlayOpacityFromTransparency(nextTransparency))
    },
    [onOverlayOpacityChange]
  )

  const handleClearPress = useCallback(() => {
    setLiveBlur(null)
    setLiveTransparency(null)
    onClearBackground()
  }, [onClearBackground])

  const entryTile = (
    <TouchableOpacity
      onPress={() => setModalOpen(true)}
      activeOpacity={0.65}
      hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
      accessibilityRole="button"
      accessibilityLabel={t('settings.chat_background', '对话壁纸')}
      style={[
        settingsHubListStyles.row,
        embedded &&
          !isLast && [settingsHubListStyles.rowDivider, { borderBottomColor: colors.borderSubtle }],
        !embedded && sheetStyles.standaloneTilePadding
      ]}
    >
      <SettingsListLeadingIcon>
        <ImagePlus
          size={NAV_ICON_SIZE}
          strokeWidth={DEFAULT_STROKE_WIDTH}
          color={colors.textSecondary}
        />
      </SettingsListLeadingIcon>
      <View style={sheetStyles.entryTextCol}>
        <Text style={[settingsHubListStyles.rowTitle, { color: colors.textPrimary }]}>
          {t('settings.chat_background', '对话壁纸')}
        </Text>
        <Text style={[sheetStyles.entrySubtitle, { color: colors.textSecondary }]}>
          {baseSummaryLabel}
        </Text>
        {vaultScopeHint ? (
          <Text style={[sheetStyles.entryScopeHint, { color: colors.textTertiary }]}>
            {vaultScopeHint}
          </Text>
        ) : null}
      </View>
      <Text style={[settingsHubListStyles.hubChevron, { color: colors.textTertiary }]}>›</Text>
    </TouchableOpacity>
  )

  const pickerDialog = (
    <Modal
      visible={modalOpen}
      title={t('settings.chat_background', '对话壁纸')}
      onClose={handleCloseSheet}
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        bounces={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={sheetStyles.scrollContainer}
      >
        <TouchableOpacity
          activeOpacity={0.82}
          onPress={onPickBackground}
          style={[
            sheetStyles.stageFrame,
            {
              borderColor: colors.borderMuted,
              backgroundColor: colors.bgApp
            }
          ]}
        >
          {resolvedBackgroundUri ? (
            <View style={sheetStyles.stageCanvas}>
              <Image
                source={{ uri: resolvedBackgroundUri }}
                style={sheetStyles.stageImage}
                resizeMode="cover"
                blurRadius={stageBlur}
              />
              {stageScrimAlpha > 0 ? (
                <View
                  pointerEvents="none"
                  style={[
                    sheetStyles.stageScrim,
                    { backgroundColor: colors.bgOverlay, opacity: Math.min(1, stageScrimAlpha * 2) }
                  ]}
                />
              ) : null}
              <View style={[sheetStyles.stageActionBadge, { backgroundColor: colors.bgOverlay }]}>
                <ImagePlus
                  size={20}
                  color={colors.textOnPrimary}
                  strokeWidth={DEFAULT_STROKE_WIDTH}
                />
                <Text style={[sheetStyles.stageActionLabel, { color: colors.textOnPrimary }]}>
                  {t('settings.chat_background_change', '更换图片')}
                </Text>
              </View>
            </View>
          ) : (
            <View
              style={[
                sheetStyles.emptyStage,
                { backgroundColor: colors.bgApp, borderColor: colors.borderMuted }
              ]}
            >
              <ImagePlus
                size={34}
                color={colors.textSecondary}
                strokeWidth={DEFAULT_STROKE_WIDTH}
              />
              <Text style={[sheetStyles.emptyStageHint, { color: colors.textSecondary }]}>
                {t('settings.chat_background_pick_hint', '点击此处从本地选取壁纸图片')}
              </Text>
            </View>
          )}
        </TouchableOpacity>

        {hasWallpaper ? (
          <>
            <View style={sheetStyles.tuningStack}>
              <SettingsSliderRow
                title={t('settings.chat_background_blur', '画面柔焦半径')}
                value={persistedBlur}
                min={CHAT_BACKGROUND_BLUR_MIN}
                max={CHAT_BACKGROUND_BLUR_MAX}
                step={1}
                onChange={handleBlurCommit}
                onPreviewChange={setLiveBlur}
                formatValue={(radius) => `${radius}px`}
              />
              <SettingsSliderRow
                title={t('settings.chat_background_overlay', '暗角遮罩透光度')}
                value={persistedTransparency}
                min={CHAT_BACKGROUND_OVERLAY_TRANSPARENCY_MIN}
                max={CHAT_BACKGROUND_OVERLAY_TRANSPARENCY_MAX}
                step={1}
                onChange={handleTransparencyCommit}
                onPreviewChange={setLiveTransparency}
                formatValue={(percent) => `${percent}%`}
              />
            </View>

            <TouchableOpacity
              activeOpacity={0.65}
              onPress={handleClearPress}
              style={[sheetStyles.clearButton, { borderColor: colors.borderControl }]}
            >
              <Text style={[sheetStyles.clearButtonLabel, { color: colors.error }]}>
                {t('settings.chat_background_reset', '恢复默认')}
              </Text>
            </TouchableOpacity>
          </>
        ) : null}

        <View style={modalActionsStyle}>
          {hasWallpaper ? (
            <>
              <Button variant="outlined" size="sm" onPress={onPickBackground}>
                {t('settings.chat_background_change', '更换图片')}
              </Button>
              <Button size="sm" onPress={handleCloseSheet}>
                {t('common.done', '完成')}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outlined" size="sm" onPress={handleCloseSheet}>
                {t('common.cancel', '取消')}
              </Button>
              <Button size="sm" onPress={onPickBackground}>
                {t('settings.chat_background_select', '选取图片')}
              </Button>
            </>
          )}
        </View>
      </ScrollView>
    </Modal>
  )

  if (embedded) {
    return (
      <View>
        {entryTile}
        {pickerDialog}
      </View>
    )
  }

  return (
    <View
      style={[
        sheetStyles.standaloneSurface,
        {
          backgroundColor: colors.bgSurface,
          borderRadius: tokens.radius.lg
        }
      ]}
    >
      {entryTile}
      {pickerDialog}
    </View>
  )
}

const sheetStyles = StyleSheet.create({
  standaloneSurface: {
    marginBottom: sharedTokens.spacing.mdTight,
    overflow: 'hidden'
  },
  standaloneTilePadding: {
    paddingHorizontal: sharedTokens.spacing.mdSnug,
    paddingVertical: sharedTokens.spacing.mdSnug
  },
  entryTextCol: {
    flex: 1
  },
  entrySubtitle: {
    fontSize: mobileTypography.secondary.fontSize,
    marginTop: sharedTokens.spacing.xxs,
    fontWeight: '400'
  },
  entryScopeHint: {
    fontSize: mobileTypography.caption.fontSize,
    marginTop: sharedTokens.spacing.xxs,
    fontWeight: '400'
  },
  scrollContainer: {
    paddingBottom: sharedTokens.spacing.xs
  },
  stageFrame: {
    width: 180,
    aspectRatio: STAGE_ASPECT_RATIO,
    alignSelf: 'center',
    borderRadius: sharedTokens.radius.md,
    overflow: 'hidden',
    position: 'relative',
    borderWidth: 1,
    marginBottom: sharedTokens.spacing.sm
  },
  stageCanvas: {
    width: '100%',
    height: '100%'
  },
  stageImage: {
    width: '100%',
    height: '100%'
  },
  stageScrim: {
    ...StyleSheet.absoluteFillObject
  },
  stageActionBadge: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  stageActionLabel: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  },
  emptyStage: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.sm,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: sharedTokens.radius.md,
    paddingHorizontal: sharedTokens.spacing.sm
  },
  emptyStageHint: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '500',
    textAlign: 'center'
  },
  tuningStack: {
    marginTop: sharedTokens.spacing.sm,
    gap: sharedTokens.spacing.xs
  },
  clearButton: {
    marginTop: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.md,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1,
    alignItems: 'center'
  },
  clearButtonLabel: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '500'
  }
})
