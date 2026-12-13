import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Users } from 'lucide-react'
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
import githubIcon from '@baishou/shared/assets/icons/feedback-github.svg'
import feishuIcon from '@baishou/shared/assets/icons/feedback-feishu.svg'
import { useDialog } from '../Dialog'
import { useToast } from '../Toast/useToast'

export interface OpenFeedbackChannelOptions {
  /** 可选自定义复制函数；默认使用 navigator.clipboard.writeText */
  copyText?: (text: string) => void | Promise<void>
}

export function useOpenFeedbackChannel(
  openUrl: (url: string) => void | Promise<void>,
  options?: OpenFeedbackChannelOptions
) {
  const dialog = useDialog()
  const toast = useToast()
  const { t } = useTranslation()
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
          leading: <Users size={22} style={{ color: 'var(--color-primary)' }} aria-hidden />
        },
        {
          value: FEEDBACK_CHANNEL_QQ_BACKUP,
          label: qqBackupLabel,
          description: qqBackupDesc,
          leading: <Users size={22} style={{ color: 'var(--color-primary)' }} aria-hidden />
        },
        {
          value: FEEDBACK_CHANNEL_GITHUB,
          label: t('settings.feedback_github', 'GitHub Issues'),
          leading: <img src={githubIcon} alt="" width={22} height={22} />
        },
        {
          value: FEEDBACK_CHANNEL_FEISHU,
          label: t('settings.feedback_feishu', '飞书表格（免登录）'),
          leading: <img src={feishuIcon} alt="" width={22} height={22} />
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
        if (copyText) {
          await copyText(qqGroupNumber)
        } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(qqGroupNumber)
        } else {
          throw new Error('Clipboard API unavailable')
        }
        toast.showSuccess(copiedMessage)
      } catch {
        await dialog.alert(targetDesc, targetLabel)
      }
      return
    }

    const url = resolveFeedbackChannelUrl(choice)
    if (url) await openUrl(url)
  }, [copyText, dialog, openUrl, t, toast])
}
