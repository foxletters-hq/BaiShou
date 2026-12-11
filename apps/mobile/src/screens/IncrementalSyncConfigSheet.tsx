import React, { useEffect, useState } from 'react'
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native'
import { useRouter } from 'expo-router'
import type { LucideIcon } from 'lucide-react-native'
import { ChevronRight, Cloud, Globe } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  isIncrementalSyncReady,
  SYNC_DIVERGENCE_THRESHOLD_OPTIONS,
  type S3SyncConfig
} from '@baishou/shared'
import { Switch, Button, Select, HelpTooltip, useDialog } from '@baishou/ui/native'
import type { useNativeTheme } from '@baishou/ui/native'
import { mobileControlTokens, mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { IncrementalSyncS3WebDavFields } from './components/IncrementalSyncS3WebDavFields'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']
type ThemeTokens = ReturnType<typeof useNativeTheme>['tokens']
type SelfHostedTargetKind = 's3' | 'webdav'

export interface IncrementalSyncConfigSheetProps {
  config: S3SyncConfig
  showAccessKey: boolean
  showSecretKey: boolean
  colors: ThemeColors
  tokens: ThemeTokens
  testing?: boolean
  saving?: boolean
  onChange: (next: S3SyncConfig, immediate?: boolean) => void
  onToggleAccessKey: () => void
  onToggleSecretKey: () => void
  onTestConnection: (overrideTarget?: SelfHostedTargetKind) => void
  onSave?: () => void
}

const FILE_CONCURRENCY_OPTIONS = [1, 2, 3, 5, 10, 15, 20]
const CHUNK_CONCURRENCY_OPTIONS = [5, 10, 15, 20]

export const IncrementalSyncConfigSheet: React.FC<IncrementalSyncConfigSheetProps> = ({
  config,
  showAccessKey,
  showSecretKey,
  colors,
  tokens: _tokens,
  testing = false,
  saving = false,
  onChange,
  onToggleAccessKey,
  onToggleSecretKey,
  onTestConnection,
  onSave
}) => {
  const { t } = useTranslation()
  const router = useRouter()
  const dialog = useDialog()

  const isOfficialCloudActive = config.target === 'baishou-cloud' && isIncrementalSyncReady(config)
  const [draftTarget, setDraftTarget] = useState<SelfHostedTargetKind>(() =>
    config.target === 'webdav' ? 'webdav' : 's3'
  )
  const selfHostedEnabled = config.target !== 'baishou-cloud' && config.enabled === true

  useEffect(() => {
    if (config.target === 's3' || config.target === 'webdav') {
      setDraftTarget(config.target)
    }
  }, [config.target])

  const setTarget = (next: SelfHostedTargetKind) => {
    setDraftTarget(next)
    if (!isOfficialCloudActive) {
      onChange({ ...config, target: next }, false)
    }
  }

  const handleToggleSelfHosted = async (enabled: boolean) => {
    if (enabled && isOfficialCloudActive) {
      const confirmed = await dialog.confirm(
        t(
          'official_cloud.self_hosted_switch_confirm_msg',
          '当前已开启「官方云同步」。启用自建 S3 / WebDAV 同步后，将自动暂停官方云同步（云端已有数据仍安全保留）。确定切换吗？'
        ),
        t('official_cloud.self_hosted_switch_confirm_title', '切换至自建存储同步？')
      )
      if (!confirmed) return
    }
    onChange({ ...config, target: draftTarget, enabled }, true)
  }

  const renderTargetCard = (
    value: SelfHostedTargetKind,
    icon: LucideIcon,
    title: string,
    subtitle?: string
  ) => {
    const selected = draftTarget === value
    const Icon = icon
    return (
      <TouchableOpacity
        key={value}
        style={[
          styles.targetCard,
          {
            borderColor: selected ? colors.primary : colors.borderControl,
            backgroundColor: selected ? colors.primaryLight : colors.bgSurface
          }
        ]}
        onPress={() => setTarget(value)}
        activeOpacity={0.8}
      >
        <View
          style={[
            styles.targetIcon,
            { backgroundColor: selected ? colors.bgSurface : colors.primaryLight }
          ]}
        >
          <Icon
            size={18}
            color={selected ? colors.primary : colors.textSecondary}
            strokeWidth={2}
          />
        </View>
        <View style={styles.targetTextWrap}>
          <Text style={[styles.targetTitle, { color: colors.textPrimary }]} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text
              style={[styles.targetSubtitle, { color: colors.textSecondary }]}
              numberOfLines={1}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
      </TouchableOpacity>
    )
  }

  const fileConcurrencyOptions = FILE_CONCURRENCY_OPTIONS.map((v) => ({
    value: String(v),
    label: t('data_sync.file_concurrency_option', { count: v })
  }))

  const chunkConcurrencyOptions = CHUNK_CONCURRENCY_OPTIONS.map((v) => ({
    value: String(v),
    label: t('data_sync.chunk_concurrency_option', '{{count}} 个分块并发', { count: v })
  }))

  const divergenceOptions = SYNC_DIVERGENCE_THRESHOLD_OPTIONS.map((percent) => ({
    value: String(percent),
    label:
      percent === 100
        ? t('data_sync.max_divergence_remove_protection', '100（去除此保护）')
        : t('data_sync.max_divergence_option', { percent })
  }))

  const currentDivergence =
    config.maxDivergencePercent === null || config.maxDivergencePercent === undefined
      ? 100
      : config.maxDivergencePercent

  return (
    <View style={styles.container}>
      {isOfficialCloudActive ? (
        <View
          style={[
            styles.officialBanner,
            { backgroundColor: colors.primaryLight, borderColor: colors.primary }
          ]}
        >
          <View style={styles.enableTitleRow}>
            <Cloud size={16} color={colors.primary} />
            <Text style={[styles.targetTitle, { color: colors.textPrimary }]}>
              {t('official_cloud.self_hosted_cloud_active_title', '当前正在使用「官方云同步」')}
            </Text>
          </View>
          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            {t(
              'official_cloud.self_hosted_cloud_active_desc',
              '你的工作区目前由白守官方云提供端到端加密同步。若在此处保存并启用自建 S3 / WebDAV，将自动停用官方云同步。'
            )}
          </Text>
          <Button
            variant="outline"
            size="md"
            onPress={() => router.push('/settings/official-cloud')}
          >
            {t('official_cloud.self_hosted_jump_official_btn', '前往「官方云同步」')}
          </Button>
        </View>
      ) : (
        <TouchableOpacity
          style={[
            styles.subtleSwitchRow,
            { backgroundColor: colors.bgApp, borderColor: colors.primaryTrackMuted }
          ]}
          onPress={() => router.push('/settings/official-cloud')}
          activeOpacity={0.75}
        >
          <Cloud size={16} color={colors.primary} />
          <View style={styles.targetTextWrap}>
            <Text style={[styles.subtleSwitchHint, { color: colors.textSecondary }]}>
              {t(
                'official_cloud.self_hosted_subtle_switch_hint',
                '也可使用白守官方端到端加密云同步（免自建服务器，自带 30 天版本控制）'
              )}
            </Text>
            <Text style={[styles.subtleSwitchAction, { color: colors.primary }]}>
              {t('official_cloud.self_hosted_subtle_switch_action', '前往官方云同步')}
            </Text>
          </View>
          <ChevronRight size={16} color={colors.textTertiary} />
        </TouchableOpacity>
      )}

      <View style={styles.enableRow}>
        <View style={styles.enableTitleRow}>
          <Text style={[styles.enableTitle, { color: colors.textPrimary }]}>
            {t('data_sync.incremental_sync')}
          </Text>
          <HelpTooltip content={t('data_sync.incremental_sync_tooltip')} />
        </View>
        <Switch
          value={selfHostedEnabled}
          onValueChange={(enabled) => void handleToggleSelfHosted(enabled)}
        />
      </View>

      <Text style={[styles.sectionLabel, { color: colors.textSecondary }]}>
        {t('data_sync.select_target_title')}
      </Text>

      <View style={styles.targetRow}>
        {renderTargetCard('s3', Cloud, t('data_sync.target_s3'))}
        {renderTargetCard('webdav', Globe, t('data_sync.target_webdav'))}
      </View>

      <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />

      <IncrementalSyncS3WebDavFields
        target={draftTarget}
        config={config}
        showAccessKey={showAccessKey}
        showSecretKey={showSecretKey}
        colors={colors}
        onChange={onChange}
        onToggleAccessKey={onToggleAccessKey}
        onToggleSecretKey={onToggleSecretKey}
      />

      <View style={styles.inlineFieldRow}>
        <Text style={[styles.inlineFieldLabel, { color: colors.textSecondary }]}>
          {t('data_sync.file_concurrency', '并发数')}
        </Text>
        <Select
          variant="settings"
          compact
          value={String(config.fileConcurrency ?? 5)}
          options={fileConcurrencyOptions}
          onValueChange={(value) =>
            onChange({ ...config, fileConcurrency: parseInt(value, 10) }, false)
          }
          triggerStyle={styles.compactSelectTrigger}
        />
      </View>

      {draftTarget === 's3' ? (
        <View style={styles.inlineFieldRow}>
          <Text style={[styles.inlineFieldLabel, { color: colors.textSecondary }]}>
            {t('data_sync.chunk_concurrency', '分块并行度（对象存储大文件）')}
          </Text>
          <Select
            variant="settings"
            compact
            value={String(config.chunkConcurrency ?? 5)}
            options={chunkConcurrencyOptions}
            onValueChange={(value) =>
              onChange({ ...config, chunkConcurrency: parseInt(value, 10) }, false)
            }
            triggerStyle={styles.compactSelectTrigger}
          />
        </View>
      ) : null}

      <View style={styles.inlineFieldRow}>
        <Text style={[styles.inlineFieldLabel, { color: colors.textSecondary }]}>
          {t('data_sync.max_divergence_label')}
        </Text>
        <Select
          variant="settings"
          compact
          value={String(currentDivergence)}
          options={divergenceOptions}
          onValueChange={(value) =>
            onChange({ ...config, maxDivergencePercent: parseInt(value, 10) }, false)
          }
          triggerStyle={styles.compactSelectTrigger}
        />
      </View>
      <Text style={[styles.hint, { color: colors.textSecondary }]}>
        {t('data_sync.max_divergence_hint')}
      </Text>

      <View style={styles.buttonRow}>
        <Button
          variant="outline"
          size="md"
          onPress={() => onTestConnection(draftTarget)}
          isDisabled={testing || saving}
          isLoading={testing}
          style={styles.actionBtn}
        >
          {testing ? t('data_sync.testing_connection') : t('data_sync.test_connection')}
        </Button>
        <Button
          variant="primary"
          size="md"
          onPress={onSave}
          isDisabled={testing || saving}
          isLoading={saving}
          style={styles.actionBtn}
        >
          {t('common.save_changes', '保存修改')}
        </Button>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: sharedTokens.spacing.xs
  },
  officialBanner: {
    borderWidth: 1,
    borderRadius: sharedTokens.radius.md,
    padding: sharedTokens.spacing.mdSnug,
    marginBottom: sharedTokens.spacing.smPlus,
    gap: sharedTokens.spacing.xs
  },
  subtleSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: sharedTokens.radius.md,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    marginBottom: sharedTokens.spacing.smPlus,
    gap: sharedTokens.spacing.sm
  },
  subtleSwitchHint: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 17
  },
  subtleSwitchAction: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    marginTop: 2
  },
  enableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.mdTight,
    marginBottom: sharedTokens.spacing.smPlus
  },
  enableTitleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  enableTitle: { fontSize: mobileTypography.body.fontSize, fontWeight: '600' },
  sectionLabel: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    marginBottom: sharedTokens.spacing.sm
  },
  targetRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: sharedTokens.spacing.smPlus,
    marginBottom: sharedTokens.spacing.xs
  },
  targetCard: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1.5,
    gap: sharedTokens.spacing.sm
  },
  targetIcon: {
    width: 34,
    height: 34,
    borderRadius: sharedTokens.radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  targetTextWrap: { flex: 1, minWidth: 0, gap: 2 },
  targetTitle: { fontSize: mobileTypography.secondary.fontSize, fontWeight: '600' },
  targetSubtitle: { fontSize: mobileTypography.caption.fontSize, lineHeight: 16 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: sharedTokens.spacing.mdTight },
  hint: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18,
    marginTop: sharedTokens.spacing.xsPlus,
    marginBottom: sharedTokens.spacing.xs
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.smPlus,
    marginTop: sharedTokens.spacing.mdPlus
  },
  actionBtn: {
    flex: 1
  },
  inlineFieldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: mobileControlTokens.height,
    marginTop: sharedTokens.spacing.smPlus,
    marginBottom: sharedTokens.spacing.xs,
    gap: sharedTokens.spacing.sm
  },
  inlineFieldLabel: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '500',
    flex: 1
  },
  compactSelectTrigger: {
    minHeight: mobileControlTokens.height,
    paddingHorizontal: mobileControlTokens.inputPaddingHorizontal,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.md
  }
})
