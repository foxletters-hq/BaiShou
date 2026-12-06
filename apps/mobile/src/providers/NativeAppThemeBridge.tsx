import React, { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import {
  NativeThemeProvider,
  useNativeTheme,
  setGlobalFontScale,
  installNativeFontScaling,
  type ThemeModePreference
} from '@baishou/ui/native'
import {
  normalizeUiFontSizeLevel,
  uiFontSizeScaleFromLevel,
  UI_FONT_SIZE_LEVEL_DEFAULT
} from '@baishou/shared'
import { subscribeThemeRefresh } from '../lib/theme-events'
import { useBaishou } from './BaishouProvider'

// 确保字阶缩放拦截器已就绪
installNativeFontScaling()

/** 根容器底色与主题同步，fade 转场时避免露出硬编码白底 */
function ThemedRootShell({ children }: { children: React.ReactNode }) {
  const { colors } = useNativeTheme()
  return <View style={{ flex: 1, backgroundColor: colors.bgApp }}>{children}</View>
}

/**
 * 从 settings 对象解析移动端主题偏好，兼容桌面端同步下来的 themeColor 与移动端 seedColor。
 * 磁盘/DB 无对应字段时回退默认值（system / undefined / 默认字阶），防止切换账号后残留旧外观。
 */
export function resolveMobileThemePreferenceFromSettings(
  settings: Record<string, unknown> | null | undefined
): {
  themeMode: ThemeModePreference
  seedColor: string | undefined
  contentFontScale: number
} {
  const safe = settings && typeof settings === 'object' ? settings : {}
  const mode = safe.themeMode
  const themeMode: ThemeModePreference =
    mode === 'light' || mode === 'dark' || mode === 'system' ? mode : 'system'

  const seedColor =
    typeof safe.seedColor === 'string' && safe.seedColor.trim()
      ? safe.seedColor.trim()
      : typeof safe.themeColor === 'string' && safe.themeColor.trim()
        ? safe.themeColor.trim()
        : undefined

  const level =
    safe.fontSizeLevel === undefined
      ? UI_FONT_SIZE_LEVEL_DEFAULT
      : normalizeUiFontSizeLevel(safe.fontSizeLevel)
  const contentFontScale = uiFontSizeScaleFromLevel(level)

  return {
    themeMode,
    seedColor,
    contentFontScale
  }
}

/**
 * 从设置读取 themeMode / seedColor(themeColor) / fontSizeLevel，与桌面 Appearance 设置联动。
 */
export function NativeAppThemeBridge({ children }: { children: React.ReactNode }) {
  const { dbReady, services } = useBaishou()
  const [themeMode, setThemeMode] = useState<ThemeModePreference>('system')
  const [seedColor, setSeedColor] = useState<string | undefined>()
  const [contentFontScale, setContentFontScale] = useState(1)

  const loadThemeFromSettings = useCallback(async () => {
    if (!services) return
    try {
      const settings =
        (await services.settingsManager.get<Record<string, unknown>>('settings')) || {}
      const resolved = resolveMobileThemePreferenceFromSettings(settings)
      setThemeMode(resolved.themeMode)
      setSeedColor(resolved.seedColor)
      setGlobalFontScale(resolved.contentFontScale)
      setContentFontScale(resolved.contentFontScale)
    } catch {
      // ignore
    }
  }, [services])

  useEffect(() => {
    if (!dbReady || !services) return
    void loadThemeFromSettings()
  }, [dbReady, services, loadThemeFromSettings])

  useEffect(() => {
    if (!dbReady || !services) return
    return subscribeThemeRefresh(() => {
      void loadThemeFromSettings()
    })
  }, [dbReady, services, loadThemeFromSettings])

  return (
    <NativeThemeProvider
      themeMode={themeMode}
      seedColor={seedColor}
      contentFontScale={contentFontScale}
    >
      <ThemedRootShell>{children}</ThemedRootShell>
    </NativeThemeProvider>
  )
}
