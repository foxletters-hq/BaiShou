import React, { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import {
  normalizeBaiShouCloudClientErrorMessage,
  resolveWorkspaceSwitchErrorI18nKey,
  type BaiShouCloudWorkspaceSwitchPrompt
} from '@baishou/shared'
import {
  Button,
  Modal,
  modalActionsStyle,
  scrollIndicatorStyle,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { useOfficialCloudModalMaxHeight } from './official-cloud-modal-layout.util'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

/** 将移动端工作区切换错误码映射为用户可读提示；用户主动取消返回 null（不弹错） */
export function formatMobileWorkspaceSwitchErrorMessage(err: unknown, t: TFunction): string | null {
  const code = normalizeBaiShouCloudClientErrorMessage(err).trim()
  if (code === 'WORKSPACE_SWITCH_CANCELLED') return null
  const mappedKey = resolveWorkspaceSwitchErrorI18nKey(code)
  switch (mappedKey) {
    case 'official_cloud.workspace_switch_err_same_path':
      return t(
        'official_cloud.workspace_switch_err_same_path',
        '目标目录与当前数据目录相同，请选择其他文件夹'
      )
    case 'official_cloud.workspace_switch_err_inside_source':
      return t(
        'official_cloud.workspace_switch_err_inside_source',
        '不能选择当前数据目录内部的子文件夹，请选择同级或其他独立目录'
      )
    case 'official_cloud.workspace_switch_err_not_writable':
      return t(
        'official_cloud.workspace_switch_err_not_writable',
        '目标目录无写入权限，请检查权限或选择其他可写文件夹'
      )
    case 'official_cloud.workspace_switch_err_unavailable':
      return t(
        'official_cloud.workspace_switch_err_unavailable',
        '当前无法自动创建新账号目录，请手动选择可用文件夹或保留当前目录'
      )
    case 'official_cloud.workspace_switch_err_setup_failed':
      return t(
        'official_cloud.workspace_switch_err_setup_failed',
        '初始化新账号数据目录失败，已自动恢复原目录，请检查存储权限后重试'
      )
    default:
      break
  }
  if (code === 'STORAGE_SERVICE_NOT_READY') {
    return t('official_cloud.toast_workspace_switch_not_ready', '存储服务尚未就绪，请稍后再试')
  }
  return code || t('official_cloud.toast_workspace_switch_failed', '切换数据目录失败，请重试')
}

export interface OfficialCloudMobileWorkspaceSwitchModalProps {
  prompt: BaiShouCloudWorkspaceSwitchPrompt | null
  colors: ThemeColors
  onResolve: (
    mode: 'switch-directory' | 'keep-and-reset-baseline'
  ) => Promise<{ switched: boolean; rootPath: string }>
}

export const OfficialCloudMobileWorkspaceSwitchModal: React.FC<
  OfficialCloudMobileWorkspaceSwitchModalProps
> = ({ prompt, colors, onResolve }) => {
  const { t } = useTranslation()
  const { isDark } = useNativeTheme()
  const modalMaxHeight = useOfficialCloudModalMaxHeight()
  const toast = useNativeToast()
  const [busyMode, setBusyMode] = useState<'switch-directory' | 'keep-and-reset-baseline' | null>(
    null
  )

  if (!prompt?.required) return null

  const prevAccount =
    prompt.previousEmail?.trim() ||
    prompt.previousUserId ||
    t('official_cloud.workspace_switch_unknown_prev', '原官方云账号')
  const nextAccount = prompt.nextEmail?.trim() || prompt.nextUserId
  const displayPath = (p: string) => p.replace(/^file:\/\//, '')

  const handleSelectMode = async (mode: 'switch-directory' | 'keep-and-reset-baseline') => {
    setBusyMode(mode)
    try {
      const res = await onResolve(mode)
      if (mode === 'switch-directory') {
        toast.showSuccess(
          t('official_cloud.toast_workspace_switched', '已切换至新账号独立数据目录：{{path}}', {
            path: displayPath(res.rootPath)
          })
        )
      } else {
        toast.showSuccess(
          t('official_cloud.toast_workspace_baseline_reset', '已保留当前目录并为新账号重置同步基线')
        )
      }
    } catch (err: unknown) {
      const displayErr = formatMobileWorkspaceSwitchErrorMessage(err, t)
      if (!displayErr) return
      toast.showError(displayErr)
    } finally {
      setBusyMode(null)
    }
  }

  return (
    <Modal
      visible={Boolean(prompt?.required)}
      title={t('official_cloud.workspace_switch_modal_title', '检测到切换官方云账号')}
      contentMaxHeight={modalMaxHeight}
      avoidKeyboard={false}
      onClose={() => {}}
    >
      <View style={styles.stack}>
        <ScrollView
          style={styles.modalScroll}
          contentContainerStyle={styles.modalScrollContent}
          showsVerticalScrollIndicator
          indicatorStyle={scrollIndicatorStyle(isDark)}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
          <Text style={[styles.bodyText, { color: colors.textSecondary }]}>
            {prompt.targetMode === 'existing-history'
              ? t(
                  'official_cloud.workspace_switch_modal_desc_history',
                  '当前本地数据目录曾绑定账号 {{prevAccount}}，而你刚登录了账号 {{nextAccount}}。检测到该账号在本机已有专属历史数据目录，推荐直接切回：',
                  { prevAccount, nextAccount }
                )
              : t(
                  'official_cloud.workspace_switch_modal_desc_sibling',
                  '当前本地数据目录曾绑定账号 {{prevAccount}}，而你刚登录了新账号 {{nextAccount}}。为防止两个账号的日记互相混入或误同步，推荐自动在同级父目录下创建并切换至独立数据目录：',
                  { prevAccount, nextAccount }
                )}
          </Text>

          <View
            style={[
              styles.pathCard,
              { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
            ]}
          >
            <View style={styles.pathBlock}>
              <Text style={[styles.pathLabel, { color: colors.textPrimary }]}>
                {t('official_cloud.workspace_switch_current_label', '当前目录（原账号）：')}
              </Text>
              <Text style={[styles.pathValue, { color: colors.textSecondary }]} selectable>
                {displayPath(prompt.currentRootPath)}
              </Text>
            </View>
            <View style={styles.pathBlock}>
              <Text style={[styles.pathLabel, { color: colors.textPrimary }]}>
                {t('official_cloud.workspace_switch_target_label', '目标独立目录（新账号）：')}
              </Text>
              <Text style={[styles.pathValue, { color: colors.textSecondary }]} selectable>
                {prompt.suggestedRootPath
                  ? displayPath(prompt.suggestedRootPath)
                  : t(
                      'official_cloud.workspace_switch_target_saf_fallback',
                      '点击下方推荐按钮后将为你切至应用独立同级目录或选择新文件夹'
                    )}
              </Text>
            </View>
          </View>
        </ScrollView>

        <View style={modalActionsStyle}>
          <Button
            variant="outline"
            size="sm"
            isDisabled={busyMode !== null}
            isLoading={busyMode === 'keep-and-reset-baseline'}
            onPress={() => void handleSelectMode('keep-and-reset-baseline')}
          >
            {t('official_cloud.workspace_switch_secondary_btn', '保留当前目录并重置同步基线')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            isDisabled={busyMode !== null}
            isLoading={busyMode === 'switch-directory'}
            onPress={() => void handleSelectMode('switch-directory')}
          >
            {t('official_cloud.workspace_switch_primary_btn', '切换至新账号独立数据目录（推荐）')}
          </Button>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  stack: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  modalScroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  modalScrollContent: {
    gap: sharedTokens.spacing.smPlus,
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xs
  },
  bodyText: { fontSize: mobileTypography.secondary.fontSize, lineHeight: 20 },
  pathCard: {
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    padding: sharedTokens.spacing.smPlus,
    gap: sharedTokens.spacing.xsPlus
  },
  pathBlock: { gap: 2 },
  pathLabel: { fontSize: mobileTypography.caption.fontSize, fontWeight: '600' },
  pathValue: { fontSize: mobileTypography.caption.fontSize, lineHeight: 18 }
})
