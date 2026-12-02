import React from 'react'
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native'
import { Eye, EyeOff } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH, type S3SyncConfig } from '@baishou/shared'
import { Input } from '@baishou/ui/native'
import type { useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface IncrementalSyncS3WebDavFieldsProps {
  target: 's3' | 'webdav'
  config: S3SyncConfig
  showAccessKey: boolean
  showSecretKey: boolean
  colors: ThemeColors
  onChange: (next: S3SyncConfig, immediate?: boolean) => void
  onToggleAccessKey: () => void
  onToggleSecretKey: () => void
}

export const IncrementalSyncS3WebDavFields: React.FC<IncrementalSyncS3WebDavFieldsProps> = ({
  target,
  config,
  showAccessKey,
  showSecretKey,
  colors,
  onChange,
  onToggleAccessKey,
  onToggleSecretKey
}) => {
  const { t } = useTranslation()

  const renderSecretField = (
    label: string,
    value: string,
    onChangeText: (text: string) => void,
    visible: boolean,
    onToggle: () => void
  ) => (
    <>
      <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>{label}</Text>
      <View style={styles.passwordRow}>
        <View style={styles.passwordInputWrapper}>
          <Input
            value={value}
            onChangeText={onChangeText}
            secureTextEntry={!visible}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </View>
        <TouchableOpacity onPress={onToggle} style={styles.eyeBtn} accessibilityRole="button">
          {visible ? (
            <EyeOff size={18} color={colors.textSecondary} strokeWidth={2} />
          ) : (
            <Eye size={18} color={colors.textSecondary} strokeWidth={2} />
          )}
        </TouchableOpacity>
      </View>
    </>
  )

  if (target === 'webdav') {
    return (
      <View style={styles.form}>
        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
          {t('data_sync.webdav_url')}
        </Text>
        <Input
          value={config.webdavUrl || ''}
          onChangeText={(webdavUrl) => onChange({ ...config, webdavUrl })}
          autoCapitalize="none"
          keyboardType="url"
        />
        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
          {t('data_sync.path_prefix')}
        </Text>
        <Input
          value={config.webdavPath || ''}
          placeholder={DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH}
          onChangeText={(webdavPath) => onChange({ ...config, webdavPath })}
          autoCapitalize="none"
        />
        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
          {t('data_sync.webdav_user')}
        </Text>
        <Input
          value={config.webdavUsername || ''}
          onChangeText={(webdavUsername) => onChange({ ...config, webdavUsername })}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {renderSecretField(
          t('data_sync.webdav_password'),
          config.webdavPassword || '',
          (webdavPassword) => onChange({ ...config, webdavPassword }),
          showSecretKey,
          onToggleSecretKey
        )}
      </View>
    )
  }

  return (
    <View style={styles.form}>
      <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
        {t('data_sync.s3_endpoint')}
      </Text>
      <Input
        value={config.endpoint || ''}
        onChangeText={(endpoint) => onChange({ ...config, endpoint })}
        autoCapitalize="none"
        keyboardType="url"
      />
      <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
        {t('data_sync.s3_region')}
      </Text>
      <Input
        value={config.region || ''}
        onChangeText={(region) => onChange({ ...config, region })}
        autoCapitalize="none"
      />
      <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
        {t('data_sync.s3_bucket')}
      </Text>
      <Input
        value={config.bucket || ''}
        onChangeText={(bucket) => onChange({ ...config, bucket })}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
        {t('data_sync.path_prefix')}
      </Text>
      <Input
        value={config.s3Path || ''}
        placeholder={DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH}
        onChangeText={(s3Path) => onChange({ ...config, s3Path })}
        autoCapitalize="none"
      />
      {renderSecretField(
        t('data_sync.s3_access_key'),
        config.s3AccessKey || '',
        (s3AccessKey) => onChange({ ...config, s3AccessKey }),
        showAccessKey,
        onToggleAccessKey
      )}
      {renderSecretField(
        t('data_sync.s3_secret_key'),
        config.s3SecretKey || '',
        (s3SecretKey) => onChange({ ...config, s3SecretKey }),
        showSecretKey,
        onToggleSecretKey
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  form: { gap: sharedTokens.spacing.xs },
  fieldLabel: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '500',
    marginTop: sharedTokens.spacing.sm,
    marginBottom: sharedTokens.spacing.xs
  },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  passwordInputWrapper: { flex: 1 },
  eyeBtn: { padding: sharedTokens.spacing.sm }
})
