import React, { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { scrollIndicatorStyle, KeyboardAwareScrollView, useNativeTheme } from '@baishou/ui/native'
import { AIProviderConfig } from '@baishou/shared'
import { StackScreenLayout } from '../../components/StackScreenLayout'
import { getStackScreenChrome } from '../../components/stackScreenChrome'
import { useBaishou } from '../../providers/BaishouProvider'
import { AIProviderConfigForm } from './components/AIProviderConfigForm'
import { sharedTokens } from '@baishou/ui/theme/tokens'
import {
  buildAndCacheProviderListItems,
  buildProviderListItems,
  isValidProviderId,
  peekProviderSettingsCache,
  writeProviderSettingsCache
} from './utils/provider-settings'

export interface AIProviderDetailScreenProps {
  providerId: string
}

export const AIProviderDetailScreen: React.FC<AIProviderDetailScreenProps> = ({ providerId }) => {
  const { t } = useTranslation()
  const router = useRouter()
  const { colors, isDark } = useNativeTheme()
  const chrome = getStackScreenChrome(colors)
  const { services, dbReady } = useBaishou()
  const [savedProviders, setSavedProviders] = useState<AIProviderConfig[]>(
    () => peekProviderSettingsCache() ?? []
  )
  const [providersLoaded, setProvidersLoaded] = useState(() => peekProviderSettingsCache() != null)

  useEffect(() => {
    if (!services || !dbReady) return
    const cached = peekProviderSettingsCache()
    if (cached) {
      setSavedProviders(cached)
      setProvidersLoaded(true)
      return
    }
    let cancelled = false
    setProvidersLoaded(false)
    void (async () => {
      try {
        const raw = await services.settingsManager.get<AIProviderConfig[]>('ai_providers')
        const list = Array.isArray(raw) ? raw : []
        if (cancelled) return
        writeProviderSettingsCache(list)
        setSavedProviders(list)
        setProvidersLoaded(true)
      } catch (e) {
        if (cancelled) return
        console.warn('Load provider detail failed', e)
        setProvidersLoaded(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [services, dbReady, providerId])

  const providerItems = useMemo(
    () => buildProviderListItems(savedProviders, t),
    [savedProviders, t]
  )
  const providerMeta = providerItems.find((p) => p.id === providerId)
  const activeConfig = savedProviders.find((p) => p.id === providerId)

  const title = providersLoaded
    ? activeConfig?.name || providerMeta?.name || providerId
    : activeConfig?.name || providerMeta?.name || ''

  useEffect(() => {
    if (!providersLoaded) return
    if (!isValidProviderId(providerId, savedProviders)) {
      router.back()
    }
  }, [providersLoaded, savedProviders, providerId, router])

  return (
    <StackScreenLayout title={title} {...chrome} contentStyle={styles.layoutContent}>
      {!providersLoaded ? (
        <View style={styles.loading}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      ) : (
        <KeyboardAwareScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          indicatorStyle={scrollIndicatorStyle(isDark)}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
        >
          <AIProviderConfigForm
            providerId={providerId}
            providerMeta={providerMeta}
            savedProviders={savedProviders}
            onProvidersChange={(next) => {
              writeProviderSettingsCache(next)
              buildAndCacheProviderListItems(next, t)
              setSavedProviders(next)
              if (!next.some((p) => p.id === providerId)) {
                router.back()
              }
            }}
          />
        </KeyboardAwareScrollView>
      )}
    </StackScreenLayout>
  )
}

const styles = StyleSheet.create({
  layoutContent: { flex: 1 },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: sharedTokens.spacing.xxl
  },
  scroll: { flex: 1 },
  scrollContent: {
    padding: sharedTokens.spacing.md,
    paddingBottom: sharedTokens.spacing.xl
  }
})
