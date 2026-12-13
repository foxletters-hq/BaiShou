import { GITHUB_ISSUES_URL } from './github.constants'

/** 飞书问题反馈表单（无需登录即可填写） */
export const FEISHU_FEEDBACK_FORM_URL =
  'https://ecnqgobp3kng.feishu.cn/share/base/form/shrcn5O5g1BpWERiRV7eDV8hLIb'

/** 白守官方 QQ 交流与问题反馈一群 */
export const FEEDBACK_QQ_GROUP_PRIMARY = '234030411'
/** 白守官方 QQ 交流与问题反馈二群 */
export const FEEDBACK_QQ_GROUP_BACKUP = '618635637'

export const FEEDBACK_CHANNEL_QQ_PRIMARY = 'qq-primary' as const
export const FEEDBACK_CHANNEL_QQ_BACKUP = 'qq-backup' as const
export const FEEDBACK_CHANNEL_GITHUB = 'github' as const
export const FEEDBACK_CHANNEL_FEISHU = 'feishu' as const

/** 反馈渠道展示顺序：官方 QQ 一群、二群（推荐）置顶，其次 GitHub Issues，最后飞书表格 */
export const FEEDBACK_CHANNEL_ORDER = [
  FEEDBACK_CHANNEL_QQ_PRIMARY,
  FEEDBACK_CHANNEL_QQ_BACKUP,
  FEEDBACK_CHANNEL_GITHUB,
  FEEDBACK_CHANNEL_FEISHU
] as const

export type FeedbackChannel = (typeof FEEDBACK_CHANNEL_ORDER)[number]

export function resolveFeedbackQqGroupNumber(channel: string): string | null {
  if (channel === FEEDBACK_CHANNEL_QQ_PRIMARY) return FEEDBACK_QQ_GROUP_PRIMARY
  if (channel === FEEDBACK_CHANNEL_QQ_BACKUP) return FEEDBACK_QQ_GROUP_BACKUP
  return null
}

export function resolveFeedbackChannelUrl(channel: string): string | null {
  if (channel === FEEDBACK_CHANNEL_GITHUB) return GITHUB_ISSUES_URL
  if (channel === FEEDBACK_CHANNEL_FEISHU) return FEISHU_FEEDBACK_FORM_URL
  return null
}
