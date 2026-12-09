import React, { useEffect, useRef } from 'react'
import { Animated, Easing, ScrollView, StyleSheet, Text, View } from 'react-native'
import { CheckCircle2, PackagePlus } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import type { BaiShouCloudPlanTier } from '@baishou/shared'
import {
  Button,
  Modal,
  modalActionsStyle,
  scrollIndicatorStyle,
  useNativeTheme
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import {
  formatOfficialCloudLocalDateTime,
  resolveMobileTierHeroDisplay
} from './official-cloud-mobile.utils'
import { useOfficialCloudModalMaxHeight } from './official-cloud-modal-layout.util'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileCelebrationModalProps {
  visible: boolean
  planTitle: string
  tier?: BaiShouCloudPlanTier | null
  expiresAt?: string | null
  readonlyDeadline?: string | null
  isRenewal?: boolean
  isKeyUnlocked?: boolean
  colors: ThemeColors
  onClose: () => void
}

const CONFETTI_SEEDS = [
  { leftPct: '8%', tone: 'primary', size: 8 },
  { leftPct: '18%', tone: 'warning', size: 7 },
  { leftPct: '28%', tone: 'success', size: 9 },
  { leftPct: '39%', tone: 'primary', size: 7 },
  { leftPct: '50%', tone: 'warning', size: 8 },
  { leftPct: '61%', tone: 'success', size: 7 },
  { leftPct: '72%', tone: 'primary', size: 9 },
  { leftPct: '82%', tone: 'warning', size: 7 },
  { leftPct: '91%', tone: 'success', size: 8 }
] as const

export const OfficialCloudMobileCelebrationModal: React.FC<
  OfficialCloudMobileCelebrationModalProps
> = ({
  visible,
  planTitle,
  tier = 'sakura',
  expiresAt = null,
  readonlyDeadline = null,
  isRenewal = false,
  isKeyUnlocked = false,
  colors,
  onClose
}) => {
  const { t } = useTranslation()
  const { isDark } = useNativeTheme()
  const modalMaxHeight = useOfficialCloudModalMaxHeight()
  const badgeScale = useRef(new Animated.Value(0.45)).current
  const ringPulse = useRef(new Animated.Value(0)).current
  const confettiProgress = useRef(new Animated.Value(0)).current

  useEffect(() => {
    if (!visible) {
      badgeScale.setValue(0.45)
      ringPulse.setValue(0)
      confettiProgress.setValue(0)
      return
    }
    Animated.parallel([
      Animated.spring(badgeScale, {
        toValue: 1,
        friction: 5,
        tension: 92,
        useNativeDriver: true
      }),
      Animated.loop(
        Animated.timing(ringPulse, {
          toValue: 1,
          duration: 1900,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true
        })
      ),
      Animated.loop(
        Animated.timing(confettiProgress, {
          toValue: 1,
          duration: 2400,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true
        })
      )
    ]).start()
  }, [badgeScale, confettiProgress, ringPulse, visible])

  const heroMeta = resolveMobileTierHeroDisplay(tier, t)
  const displayPlanName = heroMeta.name || planTitle
  const isAddon = tier === 'addon'
  const isReadonlyAddon = isAddon && Boolean(readonlyDeadline?.trim())
  const formattedReadonlyDeadline = isReadonlyAddon
    ? formatOfficialCloudLocalDateTime(readonlyDeadline, false)
    : null
  const formattedExpiry = isReadonlyAddon
    ? formattedReadonlyDeadline
    : expiresAt
      ? formatOfficialCloudLocalDateTime(expiresAt, false)
      : null

  const statusLine = isAddon
    ? isReadonlyAddon
      ? t(
          'official_cloud.celebrate_addon_readonly_desc',
          '已为你开通 10GB 独立高速下载流量加油包，额度已实时生效。当前处于只读宽限期（截止至 {{deadline}}，不延长宽限期，请及时下载备份；30 天内续费会员可继续使用剩余额度）。',
          { deadline: formattedReadonlyDeadline ?? '' }
        )
      : t(
          'official_cloud.celebrate_addon_desc',
          '已为你开通 10GB 独立高速下载流量加油包（购买日起 30 天有效），额度已实时生效。'
        )
    : isRenewal
      ? t('official_cloud.celebrate_renewed_line', '感谢你的支持，云端加密守护已成功续期')
      : t('official_cloud.celebrate_activated_line', '感谢你的支持，云端加密守护已正式开启')

  const pulseScale = ringPulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.92, 1.32]
  })
  const pulseOpacity = ringPulse.interpolate({
    inputRange: [0, 0.7, 1],
    outputRange: [0.65, 0, 0]
  })

  return (
    <Modal
      visible={visible}
      title={t('official_cloud.celebration_modal_title', '会员权益已实时生效')}
      contentMaxHeight={modalMaxHeight}
      avoidKeyboard={false}
      onClose={onClose}
    >
      <View style={styles.modalRoot}>
        <ScrollView
          style={styles.modalScroll}
          contentContainerStyle={styles.modalScrollContent}
          showsVerticalScrollIndicator
          indicatorStyle={scrollIndicatorStyle(isDark)}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
          <View
            style={[
              styles.heroCard,
              { backgroundColor: colors.bgSurface, borderColor: colors.borderControl }
            ]}
          >
            <View style={styles.confettiLayer} pointerEvents="none">
              {CONFETTI_SEEDS.map((seed, idx) => {
                const dotColor =
                  seed.tone === 'warning'
                    ? colors.warning
                    : seed.tone === 'success'
                      ? colors.success
                      : colors.primary
                const translateY = confettiProgress.interpolate({
                  inputRange: [0, 1],
                  outputRange: [-8 - (idx % 3) * 6, 86 + (idx % 2) * 16]
                })
                const opacity = confettiProgress.interpolate({
                  inputRange: [0, 0.2, 0.85, 1],
                  outputRange: [0, 0.88, 0.8, 0]
                })
                return (
                  <Animated.View
                    key={seed.leftPct}
                    style={[
                      styles.confettiDot,
                      {
                        left: seed.leftPct,
                        width: seed.size,
                        height: seed.size,
                        backgroundColor: dotColor,
                        opacity,
                        transform: [{ translateY }]
                      }
                    ]}
                  />
                )
              })}
            </View>

            <View style={styles.emblemStage}>
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.pulseRing,
                  {
                    borderColor: colors.primary,
                    opacity: pulseOpacity,
                    transform: [{ scale: pulseScale }]
                  }
                ]}
              />
              <Animated.View
                style={[
                  styles.emblemCircle,
                  {
                    backgroundColor: colors.primaryLight,
                    borderColor: colors.primary,
                    transform: [{ scale: badgeScale }]
                  }
                ]}
              >
                {heroMeta.emblem ? (
                  <Text style={styles.emblemEmoji}>{heroMeta.emblem}</Text>
                ) : (
                  <PackagePlus size={28} color={colors.primary} strokeWidth={2.2} />
                )}
              </Animated.View>
            </View>

            <Text style={[styles.heroPlanTitle, { color: colors.textPrimary }]}>
              {displayPlanName}
            </Text>

            <Text style={[styles.planDesc, { color: colors.textSecondary }]}>{statusLine}</Text>

            {formattedExpiry ? (
              <View
                style={[
                  styles.expiryPill,
                  {
                    backgroundColor: isReadonlyAddon
                      ? colors.warningContainer
                      : colors.primaryLight,
                    borderColor: isReadonlyAddon ? colors.warning : colors.primary
                  }
                ]}
              >
                <CheckCircle2
                  size={13}
                  color={isReadonlyAddon ? colors.warning : colors.primary}
                  strokeWidth={2.2}
                />
                <Text
                  style={[
                    styles.expiryPillText,
                    { color: isReadonlyAddon ? colors.warning : colors.primary }
                  ]}
                >
                  {isReadonlyAddon
                    ? t(
                        'official_cloud.celebrate_addon_readonly_pill',
                        '当前可下载至 {{deadline}}（不延长宽限期）',
                        { deadline: formattedExpiry }
                      )
                    : t('official_cloud.sub_expires_at', '有效期至 {{date}}', {
                        date: formattedExpiry
                      })}
                </Text>
              </View>
            ) : null}
          </View>

          <View
            style={[
              styles.hintCard,
              {
                backgroundColor: isReadonlyAddon
                  ? colors.warningContainer
                  : isKeyUnlocked
                    ? colors.primaryLight
                    : colors.bgSurface,
                borderColor: isReadonlyAddon
                  ? colors.warning
                  : isKeyUnlocked
                    ? colors.primary
                    : colors.borderControl
              }
            ]}
          >
            <Text style={[styles.hintText, { color: colors.textSecondary }]}>
              {isReadonlyAddon
                ? t(
                    'official_cloud.celebrate_addon_readonly_hint',
                    '当前支持拉取云端更新与下载历史备份，请在只读宽限期截止前完成本地导出；续费任意四季会员方案即可恢复双向自动云同步。'
                  )
                : isKeyUnlocked
                  ? t(
                      'official_cloud.celebrate_auto_sync_ready',
                      '后台无感自动云同步已就绪，你的每一篇日记与珍贵记忆都将在端到端加密下安心留存。'
                    )
                  : t(
                      'official_cloud.celebrate_need_key_hint',
                      '完成最后一步：设置「云同步加密密码」，即可自动开启后台无感云同步。'
                    )}
            </Text>
          </View>
        </ScrollView>

        <View style={[modalActionsStyle, styles.footerActions]}>
          <Button variant="primary" size="sm" onPress={onClose}>
            {t('official_cloud.celebration_confirm_btn', '太棒了，开始安心记录')}
          </Button>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  modalRoot: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0
  },
  modalScroll: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0
  },
  modalScrollContent: {
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xs
  },
  heroCard: {
    borderRadius: sharedTokens.radius.lg,
    borderWidth: 1,
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.lg,
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    overflow: 'hidden',
    position: 'relative'
  },
  confettiLayer: {
    ...StyleSheet.absoluteFillObject
  },
  confettiDot: {
    position: 'absolute',
    top: 8,
    borderRadius: sharedTokens.radius.full
  },
  emblemStage: {
    width: 72,
    height: 72,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2
  },
  pulseRing: {
    position: 'absolute',
    width: 72,
    height: 72,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1.5
  },
  emblemCircle: {
    width: 64,
    height: 64,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center'
  },
  emblemEmoji: {
    fontSize: 30
  },
  heroPlanTitle: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: '700',
    textAlign: 'center'
  },
  planDesc: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20,
    textAlign: 'center'
  },
  expiryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: 4,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1,
    marginTop: 2
  },
  expiryPillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  footerActions: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    marginTop: sharedTokens.spacing.mdTight
  },
  hintCard: {
    marginTop: sharedTokens.spacing.smPlus,
    padding: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1
  },
  hintText: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18,
    textAlign: 'center'
  }
})
