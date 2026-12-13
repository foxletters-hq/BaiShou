import { useEffect, useMemo, useRef } from 'react'
import { Animated, Easing, Modal as RNModal, Pressable, StyleSheet, Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { resolveBirthdayDisplayNickname } from '@baishou/shared'
import { useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export interface BirthdayCelebrationModalProps {
  visible: boolean
  nickname?: string | null
  onClose: () => void
}

type ConfettiTone = 'primary' | 'warning' | 'success' | 'accentPink' | 'accentBlue'
type ConfettiShape = 'ribbon' | 'petal' | 'dot'

interface ConfettiSeed {
  id: string
  xRatio: number
  yStartRatio: number
  drift: number
  size: number
  tone: ConfettiTone
  shape: ConfettiShape
  rotateDeg: number
  phaseOffset: number
}

export const FULLSCREEN_CONFETTI_SEEDS: readonly ConfettiSeed[] = Array.from(
  { length: 24 },
  (_, idx) => {
    const tones: readonly ConfettiTone[] = [
      'primary',
      'warning',
      'accentPink',
      'success',
      'accentBlue'
    ]
    const shapes: readonly ConfettiShape[] = ['ribbon', 'petal', 'dot']
    return {
      id: `m-fs-${idx}`,
      xRatio: 0.04 + ((idx * 17) % 92) / 100,
      yStartRatio: -0.08 - (idx % 5) * 0.1,
      drift: (idx % 2 === 0 ? -1 : 1) * (14 + (idx % 4) * 8),
      size: idx % 3 === 0 ? 10 : 8,
      tone: tones[idx % tones.length],
      shape: shapes[idx % shapes.length],
      rotateDeg: 220 + (idx % 4) * 70,
      phaseOffset: (idx % 6) * 0.14
    }
  }
)

export const CARD_CONFETTI_SEEDS: readonly ConfettiSeed[] = Array.from({ length: 12 }, (_, idx) => {
  const tones: readonly ConfettiTone[] = [
    'warning',
    'accentPink',
    'primary',
    'accentBlue',
    'success'
  ]
  const shapes: readonly ConfettiShape[] = ['petal', 'ribbon', 'dot']
  return {
    id: `m-card-${idx}`,
    xRatio: 0.06 + idx * 0.08,
    yStartRatio: 0,
    drift: (idx % 2 === 0 ? -1 : 1) * 10,
    size: idx % 2 === 0 ? 9 : 7,
    tone: tones[idx % tones.length],
    shape: shapes[idx % shapes.length],
    rotateDeg: 180 + (idx % 3) * 60,
    phaseOffset: (idx % 5) * 0.16
  }
})

export function resolveConfettiColor(
  colors: ReturnType<typeof useNativeTheme>['colors'],
  tone: ConfettiTone
): string {
  switch (tone) {
    case 'warning':
      return colors.warning
    case 'success':
      return colors.success
    case 'accentPink':
      return colors.accentPink
    case 'accentBlue':
      return colors.accentBlue
    case 'primary':
    default:
      return colors.primary
  }
}

export function BirthdayCelebrationModal({
  visible,
  nickname,
  onClose
}: BirthdayCelebrationModalProps) {
  const { t } = useTranslation()
  const { colors, tokens, screenWidth, screenHeight } = useNativeTheme()

  const badgeScale = useRef(new Animated.Value(0.55)).current
  const ringPulse = useRef(new Animated.Value(0)).current
  const confettiProgress = useRef(new Animated.Value(0)).current

  useEffect(() => {
    if (!visible) {
      return
    }
    badgeScale.setValue(0.55)
    ringPulse.setValue(0)
    confettiProgress.setValue(0)

    const springAnim = Animated.spring(badgeScale, {
      toValue: 1,
      friction: 5,
      tension: 110,
      useNativeDriver: true
    })
    const pulseAnim = Animated.loop(
      Animated.sequence([
        Animated.timing(ringPulse, {
          toValue: 1,
          duration: 1400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true
        }),
        Animated.timing(ringPulse, {
          toValue: 0,
          duration: 1400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true
        })
      ])
    )
    const confettiAnim = Animated.loop(
      Animated.timing(confettiProgress, {
        toValue: 1,
        duration: 3400,
        easing: Easing.linear,
        useNativeDriver: true
      })
    )

    springAnim.start()
    pulseAnim.start()
    confettiAnim.start()

    return () => {
      springAnim.stop()
      pulseAnim.stop()
      confettiAnim.stop()
    }
  }, [visible, badgeScale, ringPulse, confettiProgress])

  const displayNickname = resolveBirthdayDisplayNickname(nickname)
  const titleText = displayNickname
    ? t('birthday.title_named', '生日快乐，{{name}}！', { name: displayNickname })
    : t('birthday.title_default', '生日快乐！')

  const pulseScale = ringPulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.94, 1.12]
  })
  const pulseOpacity = ringPulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.35, 0.72]
  })

  const modalRadiusStyle = useMemo(
    () => ({
      borderRadius: tokens.radius.modal
    }),
    [tokens.radius.modal]
  )

  return (
    <RNModal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={[styles.backdrop, { backgroundColor: colors.bgOverlay }]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t('birthday.confirm_btn', '收下这份祝福')}
        />

        <View
          style={[
            styles.card,
            modalRadiusStyle,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderControl
            }
          ]}
        >
          <View style={styles.cardConfettiStage} pointerEvents="none">
            {CARD_CONFETTI_SEEDS.map((seed) => {
              const localProgress = Animated.modulo(
                Animated.add(confettiProgress, seed.phaseOffset),
                1
              )
              const translateY = localProgress.interpolate({
                inputRange: [0, 1],
                outputRange: [-12, 136]
              })
              const translateX = localProgress.interpolate({
                inputRange: [0, 1],
                outputRange: [0, seed.drift]
              })
              const rotate = localProgress.interpolate({
                inputRange: [0, 1],
                outputRange: ['0deg', `${seed.rotateDeg}deg`]
              })
              const opacity = localProgress.interpolate({
                inputRange: [0, 0.15, 0.85, 1],
                outputRange: [0, 0.92, 0.85, 0]
              })
              const particleColor = resolveConfettiColor(colors, seed.tone)
              return (
                <Animated.View
                  key={seed.id}
                  style={[
                    styles.confettiPiece,
                    seed.shape === 'ribbon'
                      ? styles.shapeRibbon
                      : seed.shape === 'petal'
                        ? styles.shapePetal
                        : styles.shapeDot,
                    {
                      left: `${Math.round(seed.xRatio * 100)}%`,
                      width: seed.shape === 'ribbon' ? 7 : seed.size,
                      height: seed.shape === 'ribbon' ? 14 : seed.size,
                      backgroundColor: particleColor,
                      opacity,
                      transform: [{ translateY }, { translateX }, { rotate }]
                    }
                  ]}
                />
              )
            })}
          </View>

          <View style={styles.cakeStage}>
            <Animated.View
              style={[
                styles.pulseRing,
                {
                  borderColor: colors.warning,
                  backgroundColor: colors.primaryLight,
                  opacity: pulseOpacity,
                  transform: [{ scale: pulseScale }]
                }
              ]}
            />
            <Animated.View
              style={[
                styles.cakeCircle,
                {
                  backgroundColor: colors.bgSurface,
                  borderColor: colors.warning,
                  transform: [{ scale: badgeScale }]
                }
              ]}
            >
              <Text
                style={styles.cakeEmoji}
                accessibilityLabel={t('birthday.cake_aria', '生日蛋糕')}
              >
                🎂
              </Text>
            </Animated.View>
          </View>

          <Text style={[styles.title, { color: colors.textPrimary }]}>{titleText}</Text>

          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            {t('birthday.subtitle', '今天是属于你的特别日子，白守陪你又走过了一岁光阴。')}
          </Text>

          <View
            style={[
              styles.wishCard,
              {
                backgroundColor: colors.primaryLight,
                borderColor: colors.borderControl
              }
            ]}
          >
            <Text style={[styles.wishText, { color: colors.textPrimary }]}>
              {t(
                'birthday.wish_card',
                '愿新的一岁平安顺遂、眼底常有星光，所有值得珍藏的小确幸都能如约而至，把日常认真写进生活的每一页。'
              )}
            </Text>
          </View>

          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel={t('birthday.confirm_btn', '收下这份祝福')}
            style={({ pressed }) => [
              styles.confirmBtn,
              {
                backgroundColor: pressed ? colors.primaryDark : colors.primary,
                borderRadius: sharedTokens.radius.control
              }
            ]}
          >
            <Text style={[styles.confirmBtnText, { color: colors.textOnPrimary }]}>
              {t('birthday.confirm_btn', '收下这份祝福')}
            </Text>
          </Pressable>
        </View>

        <View style={styles.fullscreenConfettiLayer} pointerEvents="none">
          {FULLSCREEN_CONFETTI_SEEDS.map((seed) => {
            const localProgress = Animated.modulo(
              Animated.add(confettiProgress, seed.phaseOffset),
              1
            )
            const startY = seed.yStartRatio * screenHeight
            const translateY = localProgress.interpolate({
              inputRange: [0, 1],
              outputRange: [startY, screenHeight + 48]
            })
            const translateX = localProgress.interpolate({
              inputRange: [0, 1],
              outputRange: [0, seed.drift]
            })
            const rotate = localProgress.interpolate({
              inputRange: [0, 1],
              outputRange: ['0deg', `${seed.rotateDeg}deg`]
            })
            const opacity = localProgress.interpolate({
              inputRange: [0, 0.1, 0.85, 1],
              outputRange: [0, 0.95, 0.9, 0]
            })
            const particleColor = resolveConfettiColor(colors, seed.tone)
            return (
              <Animated.View
                key={seed.id}
                style={[
                  styles.confettiPiece,
                  seed.shape === 'ribbon'
                    ? styles.shapeRibbon
                    : seed.shape === 'petal'
                      ? styles.shapePetal
                      : styles.shapeDot,
                  {
                    left: Math.round(seed.xRatio * screenWidth),
                    width: seed.shape === 'ribbon' ? 8 : seed.size,
                    height: seed.shape === 'ribbon' ? 16 : seed.size,
                    backgroundColor: particleColor,
                    opacity,
                    transform: [{ translateY }, { translateX }, { rotate }]
                  }
                ]}
              />
            )
          })}
        </View>
      </View>
    </RNModal>
  )
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: sharedTokens.spacing.xl
  },
  fullscreenConfettiLayer: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden'
  },
  card: {
    width: '100%',
    maxWidth: 380,
    overflow: 'hidden',
    borderWidth: 1,
    paddingHorizontal: sharedTokens.spacing.xl,
    paddingTop: sharedTokens.spacing.xl,
    paddingBottom: sharedTokens.spacing.xl,
    alignItems: 'center'
  },
  cardConfettiStage: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 150,
    overflow: 'hidden'
  },
  confettiPiece: {
    position: 'absolute',
    top: 0
  },
  shapeRibbon: {
    borderRadius: 3
  },
  shapePetal: {
    borderTopLeftRadius: 6,
    borderBottomRightRadius: 6,
    borderTopRightRadius: 1,
    borderBottomLeftRadius: 1
  },
  shapeDot: {
    borderRadius: 999
  },
  cakeStage: {
    width: 112,
    height: 112,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: sharedTokens.spacing.md
  },
  pulseRing: {
    position: 'absolute',
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 1.5
  },
  cakeCircle: {
    width: 88,
    height: 88,
    borderRadius: 44,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center'
  },
  cakeEmoji: {
    fontSize: 52,
    lineHeight: 62
  },
  title: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: sharedTokens.spacing.xs
  },
  subtitle: {
    fontSize: mobileTypography.secondary.fontSize,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: sharedTokens.spacing.md
  },
  wishCard: {
    width: '100%',
    borderWidth: 1,
    borderRadius: sharedTokens.radius.md,
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.md,
    marginBottom: sharedTokens.spacing.lg
  },
  wishText: {
    fontSize: mobileTypography.body.fontSize,
    lineHeight: 22,
    textAlign: 'center'
  },
  confirmBtn: {
    width: '100%',
    minHeight: 44,
    paddingVertical: sharedTokens.spacing.smPlus,
    paddingHorizontal: sharedTokens.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center'
  },
  confirmBtnText: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600'
  }
})
