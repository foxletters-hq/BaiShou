import React, { useState } from 'react'
import type { TFunction } from 'i18next'
import { FolderSync } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  normalizeBaiShouCloudClientErrorMessage,
  resolveWorkspaceSwitchErrorI18nKey,
  type BaiShouCloudWorkspaceSwitchPrompt
} from '@baishou/shared'
import { Button, Modal, useToast } from '@baishou/ui'
import { emitDesktopCloudAutoSyncTrigger } from '../../../hooks/official-cloud-sync-guard.helper'
import {
  getDesktopCloudRestartRequiredMessage,
  invokeBaiShouCloudIpc,
  isBaiShouCloudStaleMainBridgeError
} from './official-cloud-ipc.util'
import modalStyles from './OfficialCloudModals.module.css'
import styles from './OfficialCloudSync.module.css'

const WORKSPACE_SWITCH_ERROR_CODES = [
  'WORKSPACE_SWITCH_CANCELLED',
  'SAME_PATH',
  'INSIDE_SOURCE',
  'NOT_WRITABLE',
  'WORKSPACE_SWITCH_UNAVAILABLE',
  'WORKSPACE_SWITCH_SETUP_FAILED'
] as const

export function mapDesktopWorkspaceSwitchErrorMessage(err: unknown, t: TFunction): string | null {
  const normalized = normalizeBaiShouCloudClientErrorMessage(err).trim()
  const matchedCode = WORKSPACE_SWITCH_ERROR_CODES.find(
    (code) => normalized === code || normalized.endsWith(code) || normalized.includes(code)
  )
  switch (matchedCode) {
    case 'WORKSPACE_SWITCH_CANCELLED':
      return null
    case 'SAME_PATH':
      return t(
        resolveWorkspaceSwitchErrorI18nKey('SAME_PATH') ??
          'official_cloud.workspace_switch_err_same_path',
        '目标目录与当前数据目录相同，请选择其他文件夹'
      )
    case 'INSIDE_SOURCE':
      return t(
        resolveWorkspaceSwitchErrorI18nKey('INSIDE_SOURCE') ??
          'official_cloud.workspace_switch_err_inside_source',
        '不能选择当前数据目录内部的子文件夹，请选择同级或其他独立目录'
      )
    case 'NOT_WRITABLE':
      return t(
        resolveWorkspaceSwitchErrorI18nKey('NOT_WRITABLE') ??
          'official_cloud.workspace_switch_err_not_writable',
        '目标目录无写入权限，请检查权限或选择其他可写文件夹'
      )
    case 'WORKSPACE_SWITCH_UNAVAILABLE':
      return t(
        resolveWorkspaceSwitchErrorI18nKey('WORKSPACE_SWITCH_UNAVAILABLE') ??
          'official_cloud.workspace_switch_err_unavailable',
        '当前无法自动创建新账号目录，请手动选择可用文件夹或保留当前目录'
      )
    case 'WORKSPACE_SWITCH_SETUP_FAILED':
      return t(
        resolveWorkspaceSwitchErrorI18nKey('WORKSPACE_SWITCH_SETUP_FAILED') ??
          'official_cloud.workspace_switch_err_setup_failed',
        '初始化新账号数据目录失败，已自动恢复原目录，请检查存储权限后重试'
      )
    default:
      return (
        normalized || t('official_cloud.toast_workspace_switch_failed', '切换数据目录失败，请重试')
      )
  }
}

export interface OfficialCloudWorkspaceSwitchModalProps {
  prompt: BaiShouCloudWorkspaceSwitchPrompt | null
  onResolved: () => void
}

export const OfficialCloudWorkspaceSwitchModal: React.FC<
  OfficialCloudWorkspaceSwitchModalProps
> = ({ prompt, onResolved }) => {
  const { t } = useTranslation()
  const toast = useToast()
  const [busyMode, setBusyMode] = useState<'switch-directory' | 'keep-and-reset-baseline' | null>(
    null
  )

  if (!prompt?.required) return null

  const prevAccount =
    prompt.previousEmail?.trim() ||
    prompt.previousUserId ||
    t('official_cloud.workspace_switch_unknown_prev', '原官方云账号')
  const nextAccount = prompt.nextEmail?.trim() || prompt.nextUserId

  const handleResolve = async (mode: 'switch-directory' | 'keep-and-reset-baseline') => {
    setBusyMode(mode)
    try {
      const res = await invokeBaiShouCloudIpc<{ switched: boolean; rootPath: string }>(
        'resolveWorkspaceSwitch',
        'baishouCloud:resolveWorkspaceSwitch',
        { mode }
      )
      if (mode === 'switch-directory') {
        toast.showSuccess(
          t('official_cloud.toast_workspace_switched', '已切换至新账号独立数据目录：{{path}}', {
            path: res.rootPath
          })
        )
      } else {
        toast.showSuccess(
          t('official_cloud.toast_workspace_baseline_reset', '已保留当前目录并为新账号重置同步基线')
        )
      }
      emitDesktopCloudAutoSyncTrigger('workspace-switched')
      onResolved()
    } catch (err: unknown) {
      if (isBaiShouCloudStaleMainBridgeError(err)) {
        toast.showError(getDesktopCloudRestartRequiredMessage(t))
        return
      }
      const friendlyMsg = mapDesktopWorkspaceSwitchErrorMessage(err, t)
      if (!friendlyMsg) return
      toast.showError(friendlyMsg)
    } finally {
      setBusyMode(null)
    }
  }

  return (
    <Modal
      isOpen={Boolean(prompt?.required)}
      onClose={() => {}}
      className={modalStyles.modalShell}
      title={t('official_cloud.workspace_switch_modal_title', '检测到切换官方云账号')}
      animation="fade"
    >
      <div
        className={modalStyles.modalBodyStack}
        data-testid="official-cloud-workspace-switch-modal"
      >
        <p className={modalStyles.agreementParagraph}>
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
        </p>

        <div className={modalStyles.guideList}>
          <div className={modalStyles.guideItem}>
            <span className={modalStyles.guideBadgeNum}>1</span>
            <div className={modalStyles.guideTextCol}>
              <span className={modalStyles.guideTitle}>
                {t('official_cloud.workspace_switch_current_label', '当前目录（原账号）：')}
              </span>
              <span className={modalStyles.guideDesc}>{prompt.currentRootPath}</span>
            </div>
          </div>
          <div className={modalStyles.guideItem}>
            <span className={modalStyles.guideBadgeNum}>2</span>
            <div className={modalStyles.guideTextCol}>
              <span className={modalStyles.guideTitle}>
                {t('official_cloud.workspace_switch_target_label', '目标独立目录（新账号）：')}
              </span>
              <span className={modalStyles.guideDesc}>
                {prompt.suggestedRootPath ||
                  t(
                    'official_cloud.workspace_switch_target_saf_fallback',
                    '点击下方推荐按钮后将为你切至应用独立同级目录或选择新文件夹'
                  )}
              </span>
            </div>
          </div>
        </div>

        <div className={modalStyles.modalFooter}>
          <Button
            type="button"
            variant="outlined"
            size="small"
            disabled={busyMode !== null}
            isLoading={busyMode === 'keep-and-reset-baseline'}
            onClick={() => void handleResolve('keep-and-reset-baseline')}
            data-testid="official-cloud-workspace-keep-btn"
          >
            {t('official_cloud.workspace_switch_secondary_btn', '保留当前目录并重置同步基线')}
          </Button>
          <Button
            type="button"
            variant="elevated"
            size="small"
            className={styles.primaryBtn}
            disabled={busyMode !== null}
            isLoading={busyMode === 'switch-directory'}
            onClick={() => void handleResolve('switch-directory')}
            data-testid="official-cloud-workspace-switch-btn"
          >
            {busyMode !== 'switch-directory' ? <FolderSync size={13} /> : null}
            {t('official_cloud.workspace_switch_primary_btn', '切换至新账号独立数据目录（推荐）')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
