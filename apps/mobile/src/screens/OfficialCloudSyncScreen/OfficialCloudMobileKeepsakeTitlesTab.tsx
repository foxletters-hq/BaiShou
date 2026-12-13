import React, { useContext, useEffect, useState } from 'react'
import { ScrollView } from 'react-native'
import { NavigationContext } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import type { BaiShouCloudUserTitleDto } from '@baishou/shared'
import { scrollIndicatorStyle, useNativeTheme } from '@baishou/ui/native'
import { OfficialCloudMobileKeepsakeEmptyCard } from './OfficialCloudMobileExLibrisCard'
import { OfficialCloudMobileTitleShowcaseCard } from './OfficialCloudMobileTitleShowcaseCard'
import { officialCloudKeepsakeStyles as styles } from './official-cloud-keepsake.styles'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

function useOptionalScreenFocused(): boolean {
  const navigation = useContext(NavigationContext)
  const [focused, setFocused] = useState(() => (navigation ? navigation.isFocused() : true))

  useEffect(() => {
    if (!navigation) {
      setFocused(true)
      return
    }
    setFocused(navigation.isFocused())
    const unsubFocus = navigation.addListener('focus', () => setFocused(true))
    const unsubBlur = navigation.addListener('blur', () => setFocused(false))
    return () => {
      unsubFocus()
      unsubBlur()
    }
  }, [navigation])

  return focused
}

export interface OfficialCloudMobileKeepsakeTitlesTabProps {
  titles: BaiShouCloudUserTitleDto[]
  equippedTitleId?: string | null
  equippingTitleId: string | null
  isDark: boolean
  colors: ThemeColors
  animationsPaused?: boolean
  onToggleEquip: (item: BaiShouCloudUserTitleDto) => void
}

export const OfficialCloudMobileKeepsakeTitlesTab: React.FC<
  OfficialCloudMobileKeepsakeTitlesTabProps
> = ({
  titles,
  equippedTitleId,
  equippingTitleId,
  isDark,
  colors,
  animationsPaused = false,
  onToggleEquip
}) => {
  const { t } = useTranslation()
  const isScreenFocused = useOptionalScreenFocused()
  const effectivePaused = animationsPaused || !isScreenFocused

  if (titles.length === 0) {
    return (
      <OfficialCloudMobileKeepsakeEmptyCard
        kind="titles"
        testID="mobile-keepsake-titles-empty"
        title={t('official_cloud.keepsake_titles_empty', '暂无已获称号')}
        hint={t(
          'official_cloud.keepsake_titles_empty_hint',
          '获赠或活动解锁的纪念铭牌将永久珍藏于此'
        )}
        isDark={isDark}
        colors={colors}
      />
    )
  }

  return (
    <ScrollView
      style={styles.listScroll}
      contentContainerStyle={styles.listStack}
      showsVerticalScrollIndicator
      indicatorStyle={scrollIndicatorStyle(isDark)}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
    >
      {titles.map((item) => (
        <OfficialCloudMobileTitleShowcaseCard
          key={item.id}
          item={item}
          isEquipped={equippedTitleId === item.id}
          isBusy={equippingTitleId === item.id}
          isDark={isDark}
          colors={colors}
          animationsPaused={effectivePaused}
          onToggleEquip={onToggleEquip}
        />
      ))}
    </ScrollView>
  )
}
