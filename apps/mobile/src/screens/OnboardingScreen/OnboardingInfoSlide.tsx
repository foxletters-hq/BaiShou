import React from 'react'
import { View, Text } from 'react-native'
import { OnboardingGlowIcon } from './components/OnboardingGlowIcon'
import { styles } from './OnboardingScreen.styles'
import { ONBOARDING_PALETTE, type SlideTheme } from './onboarding-theme'

type OnboardingInfoSlideProps = {
  theme: SlideTheme
  title: string
  body: string
  slogan?: string
}

/** 纯文案类引导页（理念/压缩/API/隐私） */
export function OnboardingInfoSlide({ theme, title, body, slogan }: OnboardingInfoSlideProps) {
  return (
    <View style={styles.slideInner}>
      <OnboardingGlowIcon theme={theme} />
      <View style={styles.slideSpacerLarge} />
      <Text style={[styles.slideTitle, { color: ONBOARDING_PALETTE.textPrimary }]}>{title}</Text>
      <View style={styles.slideSpacerMedium} />
      <Text style={[styles.slideBody, { color: ONBOARDING_PALETTE.textSecondary }]}>{body}</Text>
      {slogan ? (
        <>
          <View style={styles.sloganSpacer} />
          <Text style={[styles.slogan, { color: ONBOARDING_PALETTE.textSecondary }]}>{slogan}</Text>
        </>
      ) : null}
    </View>
  )
}
