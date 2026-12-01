import { useCallback, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { Users } from 'lucide-react-native'
import {
  FEEDBACK_CHANNEL_FEISHU,
  FEEDBACK_CHANNEL_GITHUB,
  FEEDBACK_CHANNEL_QQ_BACKUP,
  FEEDBACK_CHANNEL_QQ_PRIMARY,
  FEEDBACK_QQ_GROUP_BACKUP,
  FEEDBACK_QQ_GROUP_PRIMARY,
  resolveFeedbackChannelUrl,
  resolveFeedbackQqGroupNumber
} from '@baishou/shared'
import GithubIcon from '@baishou/shared/assets/icons/feedback-github.svg'
import FeishuIcon from '@baishou/shared/assets/icons/feedback-feishu.svg'
import { useDialog } from '../Dialog'
import { ToastContext } from '../Toast/toast-context'
import { useNativeTheme } from '../theme'

const FEEDBACK_ICON_SIZE = 22

export interface OpenFeedbackChannelOptions {
  /** 复制文本到系统剪贴板（由调用方传入 expo-clipboard 等平台实现） */
  copyText?: (text: string) => void | Promise<void>
}

export function useOpenFeedbackChannel(
  openUrl: (url: string) => void | Promise<void>,
  options?: OpenFeedbackChannelOptions
) {
  const dialog = useDialog()
  const toast = useContext(ToastContext)
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const copyText = options?.copyText

  return useCallback(async () => {
    const qqPrimaryLabel = t('settings.feedback_qq_primary', '官方 QQ 一群（推荐）')
    const qqPrimaryDesc = t(
      'settings.feedback_qq_primary_desc',
      '群号 {{group}}（点击复制一键加群）',
      {
        group: FEEDBACK_QQ_GROUP_PRIMARY
      }
    )
    const qqBackupLabel = t('settings.feedback_qq_backup', '官方 QQ 二群（推荐）')
    const qqBackupDesc = t(
      'settings.feedback_qq_backup_desc',
      '群号 {{group}}（一群满员可加二群，点击复制）',
      {
        group: FEEDBACK_QQ_GROUP_BACKUP
      }
    )

    const choice = await dialog.choose(
      t('settings.feedback', '反馈问题'),
      [
        {
          value: FEEDBACK_CHANNEL_QQ_PRIMARY,
          label: qqPrimaryLabel,
          description: qqPrimaryDesc,
          leading: <Users size={FEEDBACK_ICON_SIZE} color={colors.primary} strokeWidth={2} />
        },
        {
          value: FEEDBACK_CHANNEL_QQ_BACKUP,
          label: qqBackupLabel,
          description: qqBackupDesc,
          leading: <Users size={FEEDBACK_ICON_SIZE} color={colors.primary} strokeWidth={2} />
        },
        {
          value: FEEDBACK_CHANNEL_GITHUB,
          label: t('settings.feedback_github', 'GitHub Issues'),
          leading: (
            <GithubIcon
              width={FEEDBACK_ICON_SIZE}
              height={FEEDBACK_ICON_SIZE}
              color={colors.textPrimary}
            />
          )
        },
        {
          value: FEEDBACK_CHANNEL_FEISHU,
          label: t('settings.feedback_feishu', '飞书表格（免登录）'),
          leading: <FeishuIcon width={FEEDBACK_ICON_SIZE} height={FEEDBACK_ICON_SIZE} />
        }
      ],
      t('settings.feedback_choose_hint', '请选择你希望使用的反馈方式')
    )

    if (!choice) return

    const qqGroupNumber = resolveFeedbackQqGroupNumber(choice)
    if (qqGroupNumber) {
      const isPrimary = choice === FEEDBACK_CHANNEL_QQ_PRIMARY
      const targetLabel = isPrimary ? qqPrimaryLabel : qqBackupLabel
      const targetDesc = isPrimary ? qqPrimaryDesc : qqBackupDesc
      const copiedMessage = isPrimary
        ? t(
            'settings.feedback_qq_primary_copied',
            '已复制 QQ 一群群号 {{group}}，打开 QQ 搜索加入',
            {
              group: FEEDBACK_QQ_GROUP_PRIMARY
            }
          )
        : t(
            'settings.feedback_qq_backup_copied',
            '已复制 QQ 二群群号 {{group}}，打开 QQ 搜索加入',
            {
              group: FEEDBACK_QQ_GROUP_BACKUP
            }
          )

      try {
        if (!copyText) {
          throw new Error('copyText handler unavailable')
        }
        await copyText(qqGroupNumber)
        if (toast) {
          toast.showSuccess(copiedMessage)
        } else {
          await dialog.alert(copiedMessage, targetLabel)
        }
      } catch {
        await dialog.alert(targetDesc, targetLabel)
      }
      return
    }

    const url = resolveFeedbackChannelUrl(choice)
    if (url) await openUrl(url)
  }, [colors.primary, colors.textPrimary, copyText, dialog, openUrl, t, toast])
}
