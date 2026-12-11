import React, { useEffect, useState } from 'react'
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { AlertTriangle, CircleAlert } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudSessionStateDto,
  type BaiShouCloudUserDto
} from '@baishou/shared'
import {
  Button,
  Input,
  Modal,
  modalActionsStyle,
  scrollIndicatorStyle,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { mobileBaiShouCloudSessionStore } from '../../services/mobile-baishou-cloud-session.store'
import { formatOfficialCloudLocalDateTime } from './official-cloud-mobile.utils'
import { useOfficialCloudModalMaxHeight } from './official-cloud-modal-layout.util'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileDeletionSectionProps {
  user: BaiShouCloudUserDto | null | undefined
  apiBaseUrl: string
  colors: ThemeColors
  onStateUpdated: (nextSession: BaiShouCloudSessionStateDto) => void
  footerAction?: React.ReactNode
}

export const OfficialCloudMobileDeletionSection: React.FC<
  OfficialCloudMobileDeletionSectionProps
> = ({ user, apiBaseUrl, colors, onStateUpdated, footerAction }) => {
  const { t } = useTranslation()
  const { isDark } = useNativeTheme()
  const modalMaxHeight = useOfficialCloudModalMaxHeight()
  const toast = useNativeToast()

  const [modalOpen, setModalOpen] = useState(false)
  const [code, setCode] = useState('')
  const [sendingCode, setSendingCode] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (countdown <= 0) return
    const timer = setTimeout(() => setCountdown((prev) => prev - 1), 1000)
    return () => clearTimeout(timer)
  }, [countdown])

  if (!user?.email) {
    if (!footerAction) return null
    return (
      <View
        key="deletion-fallback-footer"
        style={[styles.footerRow, styles.footerRowEndOnly, { borderTopColor: colors.borderSubtle }]}
      >
        <View style={styles.footerActionWrap}>{footerAction}</View>
      </View>
    )
  }

  const scheduledAt = user.deletionScheduledAt ?? null
  const isCoolingOff = Boolean(scheduledAt)

  const reportModalError = (message: string) => {
    setFormError(message)
    toast.showError(message)
  }

  const handleSendDeleteCode = async () => {
    setFormError(null)
    setSendingCode(true)
    try {
      const client = mobileBaiShouCloudSessionStore.createApiClient(apiBaseUrl)
      const res = await client.sendCode(user.email, 'delete_account')
      setCountdown(Math.min(120, Math.max(30, res.cooldownSeconds || 60)))
      if (res.devCode) {
        setCode(res.devCode)
        toast.showSuccess(
          t('official_cloud.toast_dev_code_fill', '开发联调验证码：{{code}}（已自动填入）', {
            code: res.devCode
          })
        )
      } else {
        toast.showSuccess(t('official_cloud.toast_code_sent', '验证码已发送至邮箱，请查收'))
      }
    } catch (err: unknown) {
      reportModalError(
        normalizeBaiShouCloudClientErrorMessage(
          err,
          t('official_cloud.toast_send_code_failed', '发送验证码失败')
        )
      )
    } finally {
      setSendingCode(false)
    }
  }

  const handleConfirmDeletion = async () => {
    setFormError(null)
    if (!code.trim()) {
      reportModalError(t('official_cloud.toast_enter_code', '请输入邮箱验证码'))
      return
    }
    setSubmitting(true)
    try {
      const client = mobileBaiShouCloudSessionStore.createApiClient(apiBaseUrl)
      const res = await client.requestAccountDeletion(code.trim())
      const nextSession = await mobileBaiShouCloudSessionStore.updateCachedUser({
        deletionRequestedAt: res.deletionRequestedAt,
        deletionScheduledAt: res.deletionScheduledAt
      })
      setModalOpen(false)
      setCode('')
      setFormError(null)
      toast.showSuccess(
        t(
          'official_cloud.toast_account_delete_requested',
          '已提交账户注销申请，15 天冷静期内可随时撤销'
        )
      )
      onStateUpdated(nextSession)
    } catch (err: unknown) {
      reportModalError(
        normalizeBaiShouCloudClientErrorMessage(
          err,
          t('official_cloud.toast_account_delete_failed', '操作失败，请检查验证码或网络后重试')
        )
      )
    } finally {
      setSubmitting(false)
    }
  }

  const handleCancelDeletion = async () => {
    setCancelling(true)
    try {
      const client = mobileBaiShouCloudSessionStore.createApiClient(apiBaseUrl)
      await client.cancelAccountDeletion()
      const nextSession = await mobileBaiShouCloudSessionStore.updateCachedUser({
        deletionRequestedAt: null,
        deletionScheduledAt: null
      })
      toast.showSuccess(
        t(
          'official_cloud.toast_account_delete_cancelled',
          '已撤销账户注销申请，云端账户与数据恢复正常守护'
        )
      )
      onStateUpdated(nextSession)
    } catch (err: unknown) {
      toast.showError(
        normalizeBaiShouCloudClientErrorMessage(
          err,
          t('official_cloud.toast_account_delete_failed', '操作失败，请检查验证码或网络后重试')
        )
      )
    } finally {
      setCancelling(false)
    }
  }

  const rules = [
    t(
      'official_cloud.account_delete_rule_1',
      '15 天冷静期随时可撤：提交后进入 15 天冷静期，期间登录任意设备均可一键撤销注销申请。'
    ),
    t(
      'official_cloud.account_delete_rule_2',
      '满 15 天永久物理销毁：冷静期届满未撤销，系统将异步永久物理销毁云端全部加密文件块、历史快照与账户资料，且不可恢复（本机已保存的本地日记不受影响）。'
    ),
    t(
      'official_cloud.account_delete_rule_3',
      '法定交易凭证脱敏留存：若曾产生订阅订单，依法仅对交易流水号与金额做去标识化脱敏留存备查，不再关联个人身份。'
    )
  ]

  return (
    <>
      {isCoolingOff ? (
        <>
          <View
            key="deletion-cooling-banner"
            style={[
              styles.coolingBanner,
              { backgroundColor: colors.bgSurface, borderColor: colors.warning }
            ]}
          >
            <View style={styles.coolingTextCol}>
              <View style={styles.coolingTitleRow}>
                <AlertTriangle size={15} color={colors.warning} strokeWidth={2.2} />
                <Text style={[styles.coolingTitle, { color: colors.textPrimary }]}>
                  {t('official_cloud.account_delete_pending_title', '账户处于 15 天注销冷静期')}
                </Text>
              </View>
              <Text style={[styles.caption, { color: colors.textSecondary }]}>
                {t(
                  'official_cloud.account_delete_pending_desc',
                  '预计将于 {{date}} 后异步永久物理销毁云端加密文件块与账户数据。在此之前你可随时撤销注销申请。',
                  {
                    date:
                      formatOfficialCloudLocalDateTime(scheduledAt) ||
                      t('official_cloud.date_unset', '未设置')
                  }
                )}
              </Text>
            </View>
            <View style={styles.coolingActions}>
              <Button
                variant="primary"
                size="sm"
                onPress={() => void handleCancelDeletion()}
                isLoading={cancelling}
                isDisabled={cancelling}
              >
                {cancelling
                  ? t('official_cloud.account_delete_cancelling', '撤销中…')
                  : t('official_cloud.account_delete_cancel_btn', '撤销注销申请')}
              </Button>
            </View>
          </View>
          {footerAction ? (
            <View
              key="deletion-cooling-footer"
              style={[
                styles.footerRow,
                styles.footerRowEndOnly,
                { borderTopColor: colors.borderSubtle }
              ]}
            >
              <View style={styles.footerActionWrap}>{footerAction}</View>
            </View>
          ) : null}
        </>
      ) : (
        <View
          key="deletion-entry-footer"
          style={[
            styles.footerRow,
            !footerAction ? styles.footerRowEndOnly : null,
            { borderTopColor: colors.borderSubtle }
          ]}
        >
          <View style={footerAction ? styles.footerLeft : undefined}>
            <TouchableOpacity
              onPress={() => {
                setCode('')
                setFormError(null)
                setModalOpen(true)
              }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
            >
              <Text style={[styles.subtleLink, { color: colors.textTertiary }]}>
                {t('official_cloud.account_delete_entry_btn', '申请注销账户')}
              </Text>
            </TouchableOpacity>
          </View>
          {footerAction ? <View style={styles.footerActionWrap}>{footerAction}</View> : null}
        </View>
      )}

      <Modal
        visible={modalOpen}
        title={t('official_cloud.account_delete_modal_title', '申请注销白守官方云账户')}
        contentMaxHeight={modalMaxHeight}
        onClose={() => !submitting && setModalOpen(false)}
      >
        <View style={styles.modalStack}>
          <ScrollView
            style={styles.modalScroll}
            contentContainerStyle={styles.modalScrollContent}
            showsVerticalScrollIndicator
            indicatorStyle={scrollIndicatorStyle(isDark)}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            <Text style={[styles.bodyText, { color: colors.textSecondary }]}>
              {t(
                'official_cloud.account_delete_modal_intro',
                '提交注销申请前，请仔细确认以下数据销毁与冷静期规则：'
              )}
            </Text>

            <View
              style={[
                styles.ruleCard,
                { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
              ]}
            >
              {rules.map((item, idx) => (
                <Text key={idx} style={[styles.caption, { color: colors.textSecondary }]}>
                  {`${idx + 1}. ${item}`}
                </Text>
              ))}
            </View>

            {formError ? (
              <View
                testID="official-cloud-mobile-deletion-modal-error"
                accessibilityRole="alert"
                style={[
                  styles.errorBanner,
                  { backgroundColor: colors.errorContainer, borderColor: colors.error }
                ]}
              >
                <CircleAlert
                  size={16}
                  color={colors.onErrorContainer ?? colors.error}
                  strokeWidth={2}
                  style={styles.errorIcon}
                />
                <Text
                  style={[styles.errorText, { color: colors.onErrorContainer ?? colors.error }]}
                >
                  {formError}
                </Text>
              </View>
            ) : null}

            <Text style={[styles.caption, { color: colors.textSecondary }]}>
              {t(
                'official_cloud.account_delete_code_hint',
                '我们将向当前绑定邮箱 {{email}} 发送 6 位注销确认验证码：',
                { email: user.email }
              )}
            </Text>

            <View style={styles.inlineRow}>
              <View style={styles.flex1}>
                <Input
                  value={code}
                  onChangeText={(text) => {
                    setCode(text.replace(/\D/g, '').slice(0, 6))
                    setFormError(null)
                  }}
                  placeholder={t('official_cloud.label_code', '6 位邮箱验证码')}
                  keyboardType="number-pad"
                  maxLength={6}
                />
              </View>
              <Button
                variant="outline"
                size="md"
                onPress={() => void handleSendDeleteCode()}
                isLoading={sendingCode}
                isDisabled={sendingCode || countdown > 0 || submitting}
              >
                {countdown > 0
                  ? t('official_cloud.btn_resend_countdown', '{{seconds}}s 后重发', {
                      seconds: countdown
                    })
                  : t('official_cloud.btn_send_code', '发送验证码')}
              </Button>
            </View>
          </ScrollView>

          <View style={modalActionsStyle}>
            <Button
              variant="outline"
              size="md"
              onPress={() => setModalOpen(false)}
              isDisabled={submitting}
            >
              {t('common.cancel', '取消')}
            </Button>
            <Button
              variant="primary"
              size="md"
              onPress={() => void handleConfirmDeletion()}
              isLoading={submitting}
              isDisabled={submitting}
            >
              {submitting
                ? t('official_cloud.account_delete_submitting', '提交中…')
                : t('official_cloud.account_delete_confirm_btn', '确认提交注销申请')}
            </Button>
          </View>
        </View>
      </Modal>
    </>
  )
}

const styles = StyleSheet.create({
  flex1: { flex: 1, minWidth: 0 },
  footerRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: sharedTokens.spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  footerRowEndOnly: {
    justifyContent: 'flex-end'
  },
  footerLeft: {
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-start'
  },
  footerActionWrap: {
    flexShrink: 0
  },
  subtleLink: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  coolingBanner: {
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    padding: sharedTokens.spacing.smPlus,
    gap: sharedTokens.spacing.sm
  },
  coolingActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end'
  },
  coolingTextCol: { gap: sharedTokens.spacing.xxs },
  coolingTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  coolingTitle: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600',
    flexShrink: 1
  },
  modalStack: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  modalScroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  modalScrollContent: {
    gap: sharedTokens.spacing.smPlus,
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xs
  },
  bodyText: { fontSize: mobileTypography.secondary.fontSize, lineHeight: 20 },
  caption: { fontSize: mobileTypography.caption.fontSize, lineHeight: 18 },
  ruleCard: {
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    padding: sharedTokens.spacing.smPlus,
    gap: sharedTokens.spacing.xs
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1
  },
  errorIcon: { marginTop: 1 },
  errorText: {
    flex: 1,
    minWidth: 0,
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  }
})
