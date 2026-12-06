import React, { useEffect, useRef } from 'react'
import { Animated, BackHandler, Text, TouchableOpacity, View } from 'react-native'
import { ChevronLeft, ChevronRight } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  BRAND_BLUE_DARK,
  NUM_ONBOARDING_PAGES,
  ONBOARDING_PAGE,
  ONBOARDING_PALETTE,
  SLIDE_THEMES
} from '../onboarding-theme'
import { styles } from '../OnboardingScreen.styles'
import { OnboardingGlowIcon } from './OnboardingGlowIcon'
import { OnboardingStorageSlide } from './OnboardingStorageSlide'

export function useOnboardingWelcomeFloat() {
  const floatAnim = useRef(new Animated.Value(0)).current

  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, {
          toValue: 1,
          duration: 1500,
          useNativeDriver: true
        }),
        Animated.timing(floatAnim, {
          toValue: 0,
          duration: 1500,
          useNativeDriver: true
        })
      ])
    )
    animation.start()
    return () => animation.stop()
  }, [floatAnim])

  return floatAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.04] })
}

export function useOnboardingHardwareBack(params: {
  currentPage: number
  goToPage: (page: number) => void
  navigation: {
    addListener: (
      event: 'beforeRemove',
      cb: (e: { preventDefault: () => void }) => void
    ) => () => void
  }
  allowLeaveRef: React.MutableRefObject<boolean>
  isPreview: boolean
}) {
  const { currentPage, goToPage, navigation, allowLeaveRef, isPreview } = params

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (currentPage > 0) {
        goToPage(currentPage - 1)
      }
      return true
    })
    return () => subscription.remove()
  }, [currentPage, goToPage])

  useEffect(() => {
    return navigation.addListener('beforeRemove', (event) => {
      if (allowLeaveRef.current || isPreview) return
      event.preventDefault()
    })
  }, [navigation, allowLeaveRef, isPreview])
}

export const OnboardingStorageStepSlide: React.FC<{
  granted: boolean | undefined
  permissionChecked: boolean
  needsFullFileAccess: boolean
  isStoragePending: boolean
  mountFailed: boolean
  onRequestPermission: () => Promise<boolean>
  onRetryMount: () => void
}> = (props) => {
  const { t } = useTranslation()
  const colors = ONBOARDING_PALETTE
  return (
    <View style={styles.slideInner}>
      <OnboardingGlowIcon theme={SLIDE_THEMES[ONBOARDING_PAGE.STORAGE]} />
      <View style={styles.slideSpacerLarge} />
      <Text style={[styles.slideTitle, { color: colors.textPrimary }]}>
        {t('onboarding.storage_title')}
      </Text>
      <View style={styles.slideSpacerMedium} />
      <Text style={[styles.slideBody, { color: colors.textSecondary }]}>
        {t('onboarding.storage_desc')}
      </Text>
      <View style={styles.slideSpacerLarge} />
      <OnboardingStorageSlide {...props} />
    </View>
  )
}

export const OnboardingBottomControls: React.FC<{
  currentPage: number
  isLast: boolean
  isMountingStorage: boolean
  nextDimmed: boolean
  nextDisabledTouchFeedback: boolean
  nextLabel: string
  onPrevious: () => void
  onNext: () => void
}> = ({
  currentPage,
  isLast,
  isMountingStorage,
  nextDimmed,
  nextDisabledTouchFeedback,
  nextLabel,
  onPrevious,
  onNext
}) => {
  const { t } = useTranslation()
  const colors = ONBOARDING_PALETTE
  const theme = SLIDE_THEMES[currentPage]

  return (
    <View style={styles.bottomControls}>
      <View style={styles.indicators}>
        {Array.from({ length: NUM_ONBOARDING_PAGES }).map((_, index) => {
          const active = currentPage === index
          return (
            <View
              key={index}
              style={[
                styles.indicator,
                {
                  width: active ? 20 : 7,
                  backgroundColor: active ? theme.iconColor : colors.borderMuted
                }
              ]}
            />
          )
        })}
      </View>

      <View style={styles.navActions}>
        {currentPage > ONBOARDING_PAGE.LANGUAGE && (
          <TouchableOpacity onPress={onPrevious} style={styles.backButton}>
            <ChevronLeft size={12} color={colors.textTertiary} strokeWidth={2} />
            <Text style={[styles.backText, { color: colors.textSecondary }]}>
              {t('common.back')}
            </Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          onPress={onNext}
          style={[
            styles.nextButton,
            {
              backgroundColor: isLast ? theme.iconColor : BRAND_BLUE_DARK,
              opacity: nextDimmed ? 0.45 : 1
            }
          ]}
          activeOpacity={nextDisabledTouchFeedback ? 1 : 0.9}
          disabled={isMountingStorage}
        >
          <Text style={[styles.nextButtonText, { color: colors.textOnPrimary }]}>{nextLabel}</Text>
          {!isLast && !isMountingStorage && (
            <ChevronRight size={14} color={colors.textOnPrimary} strokeWidth={2} />
          )}
        </TouchableOpacity>
      </View>
    </View>
  )
}
