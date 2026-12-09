import React, { useCallback, useEffect, useState } from 'react'
import { View, Text, StyleSheet } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { useTranslation } from 'react-i18next'
import type { S3SyncConfig } from '@baishou/shared'
import {
  scrollIndicatorStyle,
  KeyboardAwareScrollView,
  useNativeTheme,
  useNativeToast,
  useDialog,
  Button
} from '@baishou/ui/native'
import { useBaishou } from '../providers/BaishouProvider'
import { useIncrementalSync } from '../providers/IncrementalSyncProvider'
import { StackScreenLayout } from '../components/StackScreenLayout'
import { getStackScreenChrome } from '../components/stackScreenChrome'
import { IncrementalSyncConfigSheet } from './IncrementalSyncConfigSheet'
import { MobileSyncErrorBanner } from '../components/MobileSyncErrorBanner'
import { MobileSyncTrafficSettingsSection } from './OfficialCloudSyncScreen/MobileSyncTrafficSettingsSection'
import { OfficialCloudMobileScopeCard } from './OfficialCloudSyncScreen/OfficialCloudMobileScopeCard'
import { useIncrementalSyncNavigationGuard } from '../hooks/useIncrementalSyncNavigationGuard'
import {
  DEFAULT_CONFIG,
  isConfigReady,
  normalizeVaultConfig,
  projectIncrementalSyncRuntime
} from '../services/mobile-incremental-sync-config.util'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { subscribeMobileCloudSessionChange } from '../services/mobile-baishou-cloud-session.store'

const IncrementalSyncScreen: React.FC = () => {
  const { t } = useTranslation()
  const { colors, isDark, tokens } = useNativeTheme()
  const toast = useNativeToast()
  const dialog = useDialog()
  const { services, dbReady } = useBaishou()
  const {
    isSyncing,
    isPlanning,
    isBusy,
    isConfigured,
    lastSelfHostedSyncDurationMs,
    lastSyncError,
    refreshConfigured,
    runIncrementalSync
  } = useIncrementalSync()

  useIncrementalSyncNavigationGuard()

  const [showAccessKey, setShowAccessKey] = useState(false)
  const [showSecretKey, setShowSecretKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [config, setConfig] = useState<S3SyncConfig>(DEFAULT_CONFIG)

  const loadConfig = useCallback(async () => {
    if (!services?.incrementalSyncService || !dbReady) return
    try {
      setConfig(await services.incrementalSyncService.getConfig())
    } catch {
      setConfig(DEFAULT_CONFIG)
    }
  }, [services, dbReady])

  useEffect(() => {
    void refreshConfigured()
    void loadConfig()
  }, [refreshConfigured, loadConfig])

  useFocusEffect(
    useCallback(() => {
      void refreshConfigured()
      void loadConfig()
    }, [loadConfig, refreshConfigured])
  )

  useEffect(() => {
    return subscribeMobileCloudSessionChange(() => {
      void loadConfig()
    })
  }, [loadConfig])

  const persistConfig = useCallback(
    async (next: S3SyncConfig) => {
      if (!services?.incrementalSyncService) return
      try {
        const normalized = normalizeVaultConfig(next)
        await services.incrementalSyncService.saveConfig(normalized)
        setConfig(normalized)
        await refreshConfigured()
      } catch (e: unknown) {
        toast.showError(e instanceof Error ? e.message : t('data_sync.save_failed'))
      }
    },
    [services, t, toast, refreshConfigured]
  )

  const applyConfigChange = useCallback(
    (next: S3SyncConfig, immediate = false) => {
      const projected = projectIncrementalSyncRuntime(next)
      setConfig(projected)
      if (immediate) {
        void persistConfig(projected)
      }
    },
    [persistConfig]
  )

  const selfHostedEnabled = config.target !== 'baishou-cloud' && config.enabled === true

  const handleConfigChange = useCallback(
    async (next: S3SyncConfig, immediate = false) => {
      if (next.enabled && !selfHostedEnabled) {
        const confirmed = await dialog.confirm(
          t('data_sync.incremental_sync_enable_warning').replace(/`/g, ''),
          {
            title: t('data_sync.incremental_sync_enable_warning_title'),
            confirmText: t('common.confirm', '确认'),
            cancelText: t('common.cancel', '取消')
          }
        )
        if (!confirmed) return
      }
      applyConfigChange(next, immediate)
    },
    [applyConfigChange, dialog, selfHostedEnabled, t]
  )

  const selfHostedReady =
    selfHostedEnabled &&
    (isConfigReady(projectIncrementalSyncRuntime(config)) || isConfigured === true)

  const handleSync = useCallback(async () => {
    try {
      if (services?.incrementalSyncService && selfHostedEnabled) {
        const normalized = normalizeVaultConfig(config)
        await services.incrementalSyncService.saveConfig(normalized)
        setConfig(normalized)
        await refreshConfigured()
      }
      await runIncrementalSync()
    } catch (e: unknown) {
      if (e instanceof Error && e.message && !isSyncing && !isPlanning) {
        toast.showError(e.message)
      }
    }
  }, [
    config,
    isPlanning,
    isSyncing,
    refreshConfigured,
    runIncrementalSync,
    selfHostedEnabled,
    services,
    toast
  ])

  const handleTestConnection = useCallback(
    async (overrideTarget?: 's3' | 'webdav') => {
      if (!services?.incrementalSyncService) return
      setTesting(true)
      try {
        const candidate: S3SyncConfig = overrideTarget
          ? { ...config, target: overrideTarget }
          : config
        await services.incrementalSyncService.testConnection(
          projectIncrementalSyncRuntime(candidate)
        )
        toast.showSuccess(t('data_sync.connection_success', '连接成功'))
      } catch (e: unknown) {
        toast.showError(e instanceof Error ? e.message : t('data_sync.connection_failed'))
      } finally {
        setTesting(false)
      }
    },
    [config, services, t, toast]
  )

  const handleSaveConfig = useCallback(async () => {
    if (!services?.incrementalSyncService) return
    setSaving(true)
    try {
      const normalized = normalizeVaultConfig(config)
      await services.incrementalSyncService.saveConfig(normalized)
      setConfig(normalized)
      await refreshConfigured()
      toast.showSuccess(t('common.save_success', '保存成功'))
    } catch (e: unknown) {
      toast.showError(e instanceof Error ? e.message : t('data_sync.save_failed', '保存失败'))
    } finally {
      setSaving(false)
    }
  }, [config, services, t, toast, refreshConfigured])

  return (
    <StackScreenLayout
      title={t('data_sync.incremental_sync')}
      {...getStackScreenChrome(colors)}
      contentStyle={styles.layoutContent}
    >
      <KeyboardAwareScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        indicatorStyle={scrollIndicatorStyle(isDark)}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
      >
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
              borderRadius: tokens.radius.lg
            }
          ]}
        >
          <IncrementalSyncConfigSheet
            config={config}
            showAccessKey={showAccessKey}
            showSecretKey={showSecretKey}
            colors={colors}
            tokens={tokens}
            testing={testing}
            saving={saving}
            onChange={(next, immediate) => void handleConfigChange(next, immediate)}
            onToggleAccessKey={() => setShowAccessKey((v) => !v)}
            onToggleSecretKey={() => setShowSecretKey((v) => !v)}
            onTestConnection={(target) => void handleTestConnection(target)}
            onSave={() => void handleSaveConfig()}
          />

          <View style={[styles.actionDivider, { backgroundColor: colors.borderMuted }]} />
          <MobileSyncTrafficSettingsSection variant="inline" />

          {selfHostedEnabled ? (
            <>
              <View style={[styles.actionDivider, { backgroundColor: colors.borderMuted }]} />
              <Button
                variant="primary"
                onPress={handleSync}
                isDisabled={!selfHostedReady || isBusy}
                isLoading={isSyncing || isPlanning}
                style={styles.syncButton}
              >
                {isSyncing
                  ? t('data_sync.syncing')
                  : isPlanning
                    ? t('data_sync.planning', '正在分析同步变更…')
                    : t('data_sync.sync_now', '同步')}
              </Button>
              <MobileSyncErrorBanner error={lastSyncError} />
              {lastSelfHostedSyncDurationMs !== null ? (
                <Text style={[styles.syncSummaryHint, { color: colors.textTertiary }]}>
                  {t(
                    'data_sync.sync_completed_inline',
                    '最近一次同步已完成（耗时 {{duration}} 秒）',
                    {
                      duration: (lastSelfHostedSyncDurationMs / 1000).toFixed(1)
                    }
                  )}
                </Text>
              ) : null}
            </>
          ) : null}

          <View style={[styles.actionDivider, { backgroundColor: colors.borderMuted }]} />
          <OfficialCloudMobileScopeCard colors={colors} mode="self-hosted" />
        </View>
      </KeyboardAwareScrollView>
    </StackScreenLayout>
  )
}

const styles = StyleSheet.create({
  layoutContent: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { padding: sharedTokens.spacing.md, paddingBottom: sharedTokens.spacing.mdPlus },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.xs
  },
  actionDivider: {
    height: 1,
    marginTop: sharedTokens.spacing.md,
    marginBottom: sharedTokens.spacing.mdTight
  },
  syncSummaryHint: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: sharedTokens.spacing.md + sharedTokens.spacing.xxs
  },
  syncButton: {
    marginTop: sharedTokens.spacing.xs
  }
})

export { IncrementalSyncScreen }
