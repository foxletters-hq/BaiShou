import { describe, expect, it } from 'vitest'
import {
  FEEDBACK_CHANNEL_FEISHU,
  FEEDBACK_CHANNEL_GITHUB,
  FEEDBACK_CHANNEL_ORDER,
  FEEDBACK_CHANNEL_QQ_BACKUP,
  FEEDBACK_CHANNEL_QQ_PRIMARY,
  FEEDBACK_QQ_GROUP_BACKUP,
  FEEDBACK_QQ_GROUP_PRIMARY,
  FEISHU_FEEDBACK_FORM_URL,
  GITHUB_ISSUES_URL,
  resolveFeedbackChannelUrl,
  resolveFeedbackQqGroupNumber
} from '../../index.settings'

describe('feedback channel constants', () => {
  it('places official QQ Group 1 and Group 2 first, followed by GitHub Issues and Feishu form', () => {
    expect(FEEDBACK_CHANNEL_ORDER).toEqual([
      FEEDBACK_CHANNEL_QQ_PRIMARY,
      FEEDBACK_CHANNEL_QQ_BACKUP,
      FEEDBACK_CHANNEL_GITHUB,
      FEEDBACK_CHANNEL_FEISHU
    ])
  })

  it('exposes the official QQ group numbers and resolves group numbers and external URLs cleanly', () => {
    expect(FEEDBACK_QQ_GROUP_PRIMARY).toBe('234030411')
    expect(FEEDBACK_QQ_GROUP_BACKUP).toBe('618635637')

    expect(resolveFeedbackQqGroupNumber(FEEDBACK_CHANNEL_QQ_PRIMARY)).toBe('234030411')
    expect(resolveFeedbackQqGroupNumber(FEEDBACK_CHANNEL_QQ_BACKUP)).toBe('618635637')
    expect(resolveFeedbackQqGroupNumber(FEEDBACK_CHANNEL_GITHUB)).toBeNull()
    expect(resolveFeedbackQqGroupNumber(FEEDBACK_CHANNEL_FEISHU)).toBeNull()
    expect(resolveFeedbackQqGroupNumber('unknown')).toBeNull()

    expect(resolveFeedbackChannelUrl(FEEDBACK_CHANNEL_QQ_PRIMARY)).toBeNull()
    expect(resolveFeedbackChannelUrl(FEEDBACK_CHANNEL_QQ_BACKUP)).toBeNull()
    expect(resolveFeedbackChannelUrl(FEEDBACK_CHANNEL_GITHUB)).toBe(GITHUB_ISSUES_URL)
    expect(resolveFeedbackChannelUrl(FEEDBACK_CHANNEL_FEISHU)).toBe(FEISHU_FEEDBACK_FORM_URL)
    expect(resolveFeedbackChannelUrl('unknown')).toBeNull()
  })
})
