import { Tabs, usePathname } from 'expo-router'
import React, { useMemo } from 'react'
import { Platform, StyleSheet } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { selectPendingCount, useAgentGateInboxStore } from '@baishou/store'
import { useNativeTheme, AppTabIcon } from '@baishou/ui/native'
import { mobileTypography, settingsTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { HapticTab } from '../../components/haptic-tab'
import { fadeTabAnimation } from '@/src/navigation/fadeStackAnimation'
import { TabOverlayPortalProvider } from '@/src/providers/TabOverlayPortal'

/** 图标 + 文字内容区高度（不含底部安全区） */
const TAB_BAR_CONTENT_HEIGHT = 56

export default function TabLayout() {
  const { t } = useTranslation()
  const { colors, tokens, contentFontScale } = useNativeTheme()
  const insets = useSafeAreaInsets()
  const pathname = usePathname()
  const pendingGateCount = useAgentGateInboxStore(selectPendingCount)
  const agentTabActive = pathname === '/agent' || pathname.startsWith('/agent/')

  const tabBarBottomInset = Platform.OS === 'android' ? Math.max(insets.bottom, 8) : insets.bottom

  const sharedTabBarStyle = useMemo(() => {
    const scaleExtra = contentFontScale > 1 ? Math.round((contentFontScale - 1) * 16) : 0
    return {
      backgroundColor: colors.bgSurface,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderMuted,
      elevation: 0,
      shadowOpacity: 0,
      height: TAB_BAR_CONTENT_HEIGHT + scaleExtra + tabBarBottomInset,
      paddingTop: 0,
      paddingBottom: tabBarBottomInset
    } as const
  }, [colors.bgSurface, colors.borderMuted, contentFontScale, tabBarBottomInset])

  const sharedTabBarItemStyle = useMemo(
    () =>
      ({
        justifyContent: 'center',
        alignItems: 'center',
        paddingTop: 0,
        paddingBottom: 0
      }) as const,
    []
  )

  const sharedTabBarLabelStyle = useMemo(
    () =>
      Platform.select({
        ios: {
          fontSize: mobileTypography.caption.fontSize,
          marginTop: sharedTokens.spacing.xxs,
          marginBottom: 0
        },
        android: {
          fontSize: mobileTypography.caption.fontSize,
          marginTop: sharedTokens.spacing.xxs,
          marginBottom: 0,
          includeFontPadding: false
        },
        default: {
          fontSize: mobileTypography.caption.fontSize,
          marginTop: sharedTokens.spacing.xxs,
          marginBottom: 0
        }
      }),
    []
  )

  const companionTabBadgeStyle = useMemo(
    () => ({
      backgroundColor: colors.primary,
      color: colors.textOnPrimary,
      fontSize: settingsTypography.micro.fontSize,
      fontWeight: '600' as const,
      minWidth: 18,
      height: 18,
      lineHeight: Platform.OS === 'android' ? 16 : 18,
      paddingHorizontal: sharedTokens.spacing.xs,
      borderRadius: tokens.radius.full,
      top: 2,
      ...(Platform.OS === 'android' ? { includeFontPadding: false } : null)
    }),
    [colors.primary, colors.textOnPrimary, tokens.radius.full]
  )

  return (
    <TabOverlayPortalProvider>
      <Tabs
        detachInactiveScreens
        screenOptions={{
          ...fadeTabAnimation,
          tabBarActiveTintColor: colors.primary,
          tabBarInactiveTintColor: colors.textSecondary,
          tabBarStyle: sharedTabBarStyle,
          tabBarItemStyle: sharedTabBarItemStyle,
          tabBarLabelStyle: sharedTabBarLabelStyle,
          tabBarIconStyle: { marginBottom: 0 },
          tabBarButton: (props) => <HapticTab {...props} />,
          tabBarHideOnKeyboard: false,
          headerShown: false,
          sceneStyle: { backgroundColor: colors.bgApp }
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: t('nav.diary'),
            tabBarStyle: {
              ...sharedTabBarStyle,
              backgroundColor: colors.bgSurface
            },
            tabBarIcon: ({ color }) => <AppTabIcon id="diary" color={color} />
          }}
        />
        <Tabs.Screen
          name="agent"
          options={{
            title: t('nav.agent'),
            // 伙伴页含自定义壁纸、多层次气泡与实心输入栏，禁用透明度淡入以消除 Android 分层 alpha 导致的灰边先浮现观感
            animation: 'none',
            transitionSpec: undefined,
            tabBarHideOnKeyboard: false,
            tabBarBadge:
              !agentTabActive && pendingGateCount > 0
                ? pendingGateCount > 99
                  ? '99+'
                  : pendingGateCount
                : undefined,
            tabBarBadgeStyle: companionTabBadgeStyle,
            tabBarIcon: ({ color }) => <AppTabIcon id="agent" color={color} />
          }}
        />
        <Tabs.Screen
          name="summary"
          options={{
            title: t('summary.dashboard_title'),
            tabBarIcon: ({ color }) => <AppTabIcon id="summary" color={color} />
          }}
        />
        <Tabs.Screen
          name="settings"
          options={{
            title: t('nav.settings'),
            tabBarIcon: ({ color }) => <AppTabIcon id="settings" color={color} />
          }}
        />
      </Tabs>
    </TabOverlayPortalProvider>
  )
}
