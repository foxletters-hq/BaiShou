import { CommonActions } from '@react-navigation/native'
import { useNavigation, useRouter } from 'expo-router'
import AsyncStorage from '@react-native-async-storage/async-storage'
import React, { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { useNativeTheme } from '@baishou/ui/native'
import { ONBOARDING_STORAGE_KEY } from '@/src/constants/storage'
import { useBaishou } from '@/src/providers/BaishouProvider'

export default function Index() {
  const { dbReady } = useBaishou()
  const { colors } = useNativeTheme()
  const router = useRouter()
  const navigation = useNavigation()
  const [onboardingLoaded, setOnboardingLoaded] = useState(false)
  const [hasOnboarded, setHasOnboarded] = useState(false)
  const redirectedRef = useRef(false)

  useEffect(() => {
    AsyncStorage.getItem(ONBOARDING_STORAGE_KEY)
      .then((value) => {
        setHasOnboarded(value === '1')
      })
      .catch(() => {
        setHasOnboarded(false)
      })
      .finally(() => setOnboardingLoaded(true))
  }, [])

  useEffect(() => {
    if (!dbReady || !onboardingLoaded || redirectedRef.current) return
    redirectedRef.current = true

    if (!hasOnboarded) {
      // 重置根栈到引导页，避免 initialRouteName='(tabs)' 对应的隐藏 tabs 栈底实例长期驻留后台
      navigation.dispatch(
        CommonActions.reset({
          index: 0,
          routes: [{ name: 'onboarding' }]
        })
      )
      return
    }

    // 根布局声明 initialRouteName='(tabs)'，正常启动时栈底已挂载 '(tabs)'；
    // 直接弹出当前 index 页露出栈底实例，避免 replace 叠加出第二套 '(tabs)' 导致失焦页常驻空转。
    const routes = navigation.getState?.()?.routes
    const hasTabsAnchor = Array.isArray(routes) && routes.some((route) => route.name === '(tabs)')
    if (hasTabsAnchor) {
      router.dismissTo('/(tabs)')
      return
    }
    router.replace('/(tabs)')
  }, [dbReady, hasOnboarded, navigation, onboardingLoaded, router])

  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.bgApp
      }}
    >
      <ActivityIndicator size="large" color={colors.primary} />
    </View>
  )
}
