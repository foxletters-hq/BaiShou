import React, { useCallback, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import * as Clipboard from 'expo-clipboard'
import * as WebBrowser from 'expo-web-browser'
import Constants from 'expo-constants'
import { GITHUB_REPO_URL, formatAppVersion } from '@baishou/shared'
import { scrollIndicatorStyle, useNativeTheme, useNativeToast, Button } from '@baishou/ui/native'
import { StackScreenLayout } from '../../components/StackScreenLayout'
import { getStackScreenChrome } from '../../components/stackScreenChrome'
import { AboutSettingsAboutContent, useAboutSettingsEasterEggs } from '@baishou/ui/native'
import { APP_VERSION_NUMBER } from '../../app-version'
import {
  buildDiagnosticLogExportText,
  shareDiagnosticLogAsTxt
} from '../../services/mobile-diagnostic-log.service'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const HERO_IMAGE = require('@baishou/shared/assets/images/Next-1.0.0-banner.jpg')

export const AboutSettingsScreen: React.FC = () => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const toast = useNativeToast()
  const chrome = getStackScreenChrome(colors)
  const router = useRouter()
  const [sharingLog, setSharingLog] = useState(false)
  const [copyingLog, setCopyingLog] = useState(false)
  const easterEggs = useAboutSettingsEasterEggs({
    onDevModeUnlock: () => router.push('/settings/developer')
  })

  const version = Constants.expoConfig?.version ?? APP_VERSION_NUMBER

  const handleCopySupportEmail = useCallback(
    async (email: string) => {
      try {
        await Clipboard.setStringAsync(email)
        toast.showSuccess(
          t('official_cloud.toast_copied_email', '已复制官方联系邮箱：ansontrio1004@gmail.com')
        )
      } catch {
        toast.showError(t('common.copy_failed', '复制失败，请手动复制'))
      }
    },
    [t, toast]
  )

  const handleCopyDiagnosticLog = useCallback(async () => {
    if (copyingLog) return
    setCopyingLog(true)
    try {
      const text = await buildDiagnosticLogExportText()
      await Clipboard.setStringAsync(text)
      toast.showSuccess(t('about.copy_diagnostic_log_copy_success', '诊断日志已复制到剪贴板'))
    } catch {
      toast.showError(t('about.copy_diagnostic_log_failed', '导出或分享失败，请稍后重试'))
    } finally {
      setCopyingLog(false)
    }
  }, [copyingLog, t, toast])

  const handleShareDiagnosticLog = useCallback(async () => {
    if (sharingLog) return
    setSharingLog(true)
    try {
      await shareDiagnosticLogAsTxt({
        dialogTitle: t('about.copy_diagnostic_log', '分享诊断日志')
      })
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'SHARE_UNAVAILABLE') {
        toast.showError(t('about.copy_diagnostic_log_share_unavailable', '当前设备不支持分享文件'))
        return
      }
      toast.showError(t('about.copy_diagnostic_log_failed', '导出或分享失败，请稍后重试'))
    } finally {
      setSharingLog(false)
    }
  }, [sharingLog, t, toast])

  return (
    <StackScreenLayout
      title={t('settings.about_baishou', '关于白守')}
      {...chrome}
      contentStyle={styles.layoutContent}
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        indicatorStyle={scrollIndicatorStyle(isDark)}
      >
        <AboutSettingsAboutContent
          version={formatAppVersion(version)}
          heroImageSrc={HERO_IMAGE}
          onOpenGithubHost={() => void WebBrowser.openBrowserAsync(GITHUB_REPO_URL)}
          onLogoTap={easterEggs.handleLogoTap}
          onDevTap={easterEggs.handleDevTap}
          onCopySupportEmail={handleCopySupportEmail}
        />

        <View
          style={[
            styles.diagnosticCard,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderMuted
            }
          ]}
        >
          <Text style={[styles.diagnosticTitle, { color: colors.textPrimary }]}>
            {t('about.copy_diagnostic_log', '分享诊断日志')}
          </Text>
          <Text style={[styles.diagnosticDesc, { color: colors.textSecondary }]}>
            {t(
              'about.copy_diagnostic_log_desc',
              '将最近的应用日志导出为 TXT 文件并分享，便于反馈闪退等问题。若刚发生闪退，请先重新打开 App 再导出。'
            )}
          </Text>
          <View style={styles.diagnosticActions}>
            <Button
              variant="secondary"
              className="w-full"
              onPress={() => void handleShareDiagnosticLog()}
              isDisabled={sharingLog || copyingLog}
            >
              {sharingLog
                ? t('common.processing', '处理中…')
                : t('about.copy_diagnostic_log_action', '导出并分享')}
            </Button>
            <Button
              variant="outlined"
              className="w-full"
              onPress={() => void handleCopyDiagnosticLog()}
              isDisabled={sharingLog || copyingLog}
            >
              {copyingLog
                ? t('common.processing', '处理中…')
                : t('about.copy_diagnostic_log_copy', '复制到剪贴板')}
            </Button>
          </View>
        </View>
      </ScrollView>
    </StackScreenLayout>
  )
}

const styles = StyleSheet.create({
  layoutContent: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: {
    padding: sharedTokens.spacing.md,
    paddingBottom: sharedTokens.spacing.xl,
    gap: sharedTokens.spacing.md
  },
  diagnosticCard: {
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.smPlus
  },
  diagnosticTitle: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  diagnosticDesc: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 19
  },
  diagnosticActions: {
    gap: sharedTokens.spacing.sm
  }
})
