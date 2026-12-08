import React, { useCallback, useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { useTranslation } from 'react-i18next'
import {
  DEFAULT_SYNC_TRAFFIC_PROMPT_ENABLED,
  DEFAULT_SYNC_TRAFFIC_THRESHOLD_MB,
  isSyncTrafficThresholdUnit,
  parseSyncTrafficThresholdInput,
  resolveSyncTrafficDisplayValue,
  sanitizeSyncTrafficThresholdInputText,
  switchSyncTrafficThresholdUnit,
  type SyncTrafficThresholdUnit
} from '@baishou/shared'
import {
  Input,
  Select,
  SettingsHelpIconButton,
  Switch,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import { mobileControlTokens, mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import {
  getSyncTrafficSettings,
  saveSyncTrafficSettings,
  type SyncTrafficSettings
} from '../../services/mobile-sync-traffic-settings.service'
import { OfficialCloudMobileTrafficHelpModal } from './OfficialCloudMobileHelpModals'

const UNIT_OPTIONS: Array<{ label: SyncTrafficThresholdUnit; value: SyncTrafficThresholdUnit }> = [
  { label: 'MB', value: 'MB' },
  { label: 'GB', value: 'GB' }
]

export interface MobileSyncTrafficSettingsSectionProps {
  /** `card` 用于官方云独立设置卡片；`inline` 用于嵌入已有主卡片内避免卡中嵌卡 */
  variant?: 'inline' | 'card'
}

export const MobileSyncTrafficSettingsSection: React.FC<MobileSyncTrafficSettingsSectionProps> = ({
  variant = 'inline'
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const toast = useNativeToast()

  const [trafficSettings, setTrafficSettings] = useState<SyncTrafficSettings>({
    enabled: DEFAULT_SYNC_TRAFFIC_PROMPT_ENABLED,
    thresholdMb: DEFAULT_SYNC_TRAFFIC_THRESHOLD_MB
  })
  const [unit, setUnit] = useState<SyncTrafficThresholdUnit>('MB')
  const [thresholdText, setThresholdText] = useState(String(DEFAULT_SYNC_TRAFFIC_THRESHOLD_MB))
  const [helpVisible, setHelpVisible] = useState(false)

  const loadTrafficSettings = useCallback(async () => {
    try {
      const next = await getSyncTrafficSettings()
      const display = resolveSyncTrafficDisplayValue(next.thresholdMb, next.thresholdUnit)
      setTrafficSettings(next)
      setUnit(display.unit)
      setThresholdText(display.valueText)
    } catch {
      // keep defaults
    }
  }, [])

  useEffect(() => {
    void loadTrafficSettings()
  }, [loadTrafficSettings])

  useFocusEffect(
    useCallback(() => {
      void loadTrafficSettings()
    }, [loadTrafficSettings])
  )

  const handleTrafficEnabledChange = useCallback(
    (enabled: boolean) => {
      setTrafficSettings((prev) => ({ ...prev, enabled }))
      void saveSyncTrafficSettings({ enabled }).catch(() => {
        toast.showError(t('data_sync.save_failed', '保存失败'))
      })
    },
    [t, toast]
  )

  const handleThresholdChange = useCallback(
    (text: string) => {
      const sanitized = sanitizeSyncTrafficThresholdInputText(text, unit)
      setThresholdText(sanitized)
      const parsedMb = parseSyncTrafficThresholdInput(sanitized, unit)
      if (parsedMb === null) return
      setTrafficSettings((prev) => ({ ...prev, thresholdMb: parsedMb, thresholdUnit: unit }))
      void saveSyncTrafficSettings({ thresholdMb: parsedMb, thresholdUnit: unit }).catch(() => {})
    },
    [unit]
  )

  const handleThresholdBlur = useCallback(() => {
    const parsedMb = parseSyncTrafficThresholdInput(thresholdText, unit)
    const nextMb = parsedMb ?? trafficSettings.thresholdMb
    const display = resolveSyncTrafficDisplayValue(nextMb, unit)
    setThresholdText(display.valueText)
    setTrafficSettings((prev) => ({ ...prev, thresholdMb: nextMb, thresholdUnit: unit }))
    void saveSyncTrafficSettings({ thresholdMb: nextMb, thresholdUnit: unit }).catch(() => {
      toast.showError(t('data_sync.save_failed', '保存失败'))
    })
  }, [t, thresholdText, toast, trafficSettings.thresholdMb, unit])

  const handleUnitChange = useCallback(
    (rawUnit: string) => {
      if (!isSyncTrafficThresholdUnit(rawUnit)) return
      const switched = switchSyncTrafficThresholdUnit(
        trafficSettings.thresholdMb,
        thresholdText,
        unit,
        rawUnit
      )
      setUnit(switched.unit)
      setThresholdText(switched.valueText)
      setTrafficSettings((prev) => ({
        ...prev,
        thresholdMb: switched.thresholdMb,
        thresholdUnit: switched.unit
      }))
      void saveSyncTrafficSettings({
        thresholdMb: switched.thresholdMb,
        thresholdUnit: switched.unit
      }).catch(() => {
        toast.showError(t('data_sync.save_failed', '保存失败'))
      })
    },
    [t, thresholdText, toast, trafficSettings.thresholdMb, unit]
  )

  const content = (
    <View style={styles.section}>
      <View style={styles.row}>
        <View style={styles.labelWithHelp}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>
            {t('official_cloud.traffic_section_title', '同步流量提示')}
          </Text>
          <SettingsHelpIconButton
            accessibilityLabel={t('official_cloud.traffic_help_aria', '查看同步流量提示说明')}
            onPress={() => setHelpVisible(true)}
          />
        </View>
        <Switch value={trafficSettings.enabled} onValueChange={handleTrafficEnabledChange} />
      </View>

      {trafficSettings.enabled ? (
        <>
          <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />
          <View style={styles.thresholdRow}>
            <View style={styles.labelWithHelp}>
              <Text style={[styles.thresholdLabel, { color: colors.textPrimary }]}>
                {t('official_cloud.traffic_threshold_label', '流量提示阈值')}
              </Text>
              <SettingsHelpIconButton
                accessibilityLabel={t('official_cloud.traffic_help_aria', '查看同步流量提示说明')}
                onPress={() => setHelpVisible(true)}
              />
            </View>
            <View style={styles.thresholdControls}>
              <Input
                value={thresholdText}
                keyboardType={unit === 'GB' ? 'decimal-pad' : 'number-pad'}
                onChangeText={handleThresholdChange}
                onBlur={handleThresholdBlur}
                containerStyle={styles.thresholdInputWrap}
                style={styles.thresholdInput}
              />
              <Select
                variant="settings"
                compact
                options={UNIT_OPTIONS}
                value={unit}
                onValueChange={handleUnitChange}
                triggerStyle={styles.unitSelectTrigger}
              />
            </View>
          </View>
        </>
      ) : null}

      <OfficialCloudMobileTrafficHelpModal
        visible={helpVisible}
        onClose={() => setHelpVisible(false)}
      />
    </View>
  )

  if (variant === 'card') {
    return (
      <View
        style={[
          styles.card,
          { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
        ]}
      >
        {content}
      </View>
    )
  }

  return content
}

const styles = StyleSheet.create({
  card: {
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1,
    padding: sharedTokens.spacing.md
  },
  section: {
    gap: sharedTokens.spacing.smPlus
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.mdTight
  },
  labelWithHelp: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  title: {
    flexShrink: 1,
    fontSize: mobileTypography.body.fontSize,
    fontWeight: mobileTypography.title.fontWeight
  },
  divider: {
    height: StyleSheet.hairlineWidth
  },
  thresholdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  thresholdLabel: {
    flexShrink: 1,
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '500'
  },
  thresholdControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    flexShrink: 0
  },
  thresholdInputWrap: {
    width: 84
  },
  thresholdInput: {
    textAlign: 'center',
    fontVariant: ['tabular-nums']
  },
  unitSelectTrigger: {
    minHeight: mobileControlTokens.height
  }
})
