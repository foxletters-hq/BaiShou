import React, { useEffect, useState } from 'react'
import { AlertCircle, AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { normalizeBaiShouCloudClientErrorMessage, type BaiShouCloudUserDto } from '@baishou/shared'
import { Button, Input, Modal, useToast } from '@baishou/ui'
import { formatCloudDate } from './official-cloud-format.util'
import {
  getDesktopCloudRestartRequiredMessage,
  invokeBaiShouCloudIpc,
  isBaiShouCloudStaleMainBridgeError
} from './official-cloud-ipc.util'
import layerStyles from './OfficialCloudLayers.module.css'
import modalStyles from './OfficialCloudModals.module.css'
import styles from './OfficialCloudSync.module.css'

export interface OfficialCloudAccountDeletionSectionProps {
  user: BaiShouCloudUserDto | null | undefined
  apiBaseUrl: string
  onStateChanged: () => void
}

export const OfficialCloudAccountDeletionSection: React.FC<
  OfficialCloudAccountDeletionSectionProps
> = ({ user, apiBaseUrl, onStateChanged }) => {
  const { t } = useTranslation()
  const toast = useToast()

  const [modalOpen, setModalOpen] = useState(false)
  const [code, setCode] = useState('')
  const [sendingCode, setSendingCode] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (countdown <= 0) return
    const timer = window.setTimeout(() => setCountdown((prev) => prev - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [countdown])

  if (!user?.email) return null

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
      const res = await window.api.baishouCloud.sendCode({
        email: user.email,
        purpose: 'delete_account',
        apiBaseUrl
      })
      setCountdown(Math.min(120, Math.max(30, res?.cooldownSeconds || 60)))
      if (res?.devCode) {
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
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      reportModalError(msg || t('official_cloud.toast_send_code_failed', '发送验证码失败'))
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
      await invokeBaiShouCloudIpc('requestAccountDeletion', 'baishouCloud:requestAccountDeletion', {
        code: code.trim()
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
      onStateChanged()
    } catch (err: unknown) {
      if (isBaiShouCloudStaleMainBridgeError(err)) {
        reportModalError(getDesktopCloudRestartRequiredMessage(t))
        return
      }
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      reportModalError(
        msg || t('official_cloud.toast_account_delete_failed', '操作失败，请检查验证码或网络后重试')
      )
    } finally {
      setSubmitting(false)
    }
  }

  const handleCancelDeletion = async () => {
    setCancelling(true)
    try {
      await invokeBaiShouCloudIpc('cancelAccountDeletion', 'baishouCloud:cancelAccountDeletion')
      toast.showSuccess(
        t(
          'official_cloud.toast_account_delete_cancelled',
          '已撤销账户注销申请，云端账户与数据恢复正常守护'
        )
      )
      onStateChanged()
    } catch (err: unknown) {
      if (isBaiShouCloudStaleMainBridgeError(err)) {
        toast.showError(getDesktopCloudRestartRequiredMessage(t))
        return
      }
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      toast.showError(
        msg || t('official_cloud.toast_account_delete_failed', '操作失败，请检查验证码或网络后重试')
      )
    } finally {
      setCancelling(false)
    }
  }

  return (
    <>
      {isCoolingOff ? (
        <div
          className={`${styles.alertBox} ${styles.alertBoxWarn}`}
          data-testid="official-cloud-deletion-cooling-banner"
        >
          <div className={styles.alertTextCol}>
            <div className={styles.alertTitle}>
              <AlertTriangle size={14} />
              <span>
                {t('official_cloud.account_delete_pending_title', '账户处于 15 天注销冷静期')}
              </span>
            </div>
            <div className={styles.metaText}>
              {t(
                'official_cloud.account_delete_pending_desc',
                '预计将于 {{date}} 后异步永久物理销毁云端加密文件块与账户数据。在此之前你可随时撤销注销申请。',
                { date: formatCloudDate(scheduledAt, t) }
              )}
            </div>
          </div>
          <Button
            type="button"
            variant="elevated"
            size="small"
            className={styles.primaryBtn}
            isLoading={cancelling}
            disabled={cancelling}
            onClick={() => void handleCancelDeletion()}
            data-testid="official-cloud-cancel-deletion-btn"
          >
            {cancelling
              ? t('official_cloud.account_delete_cancelling', '撤销中…')
              : t('official_cloud.account_delete_cancel_btn', '撤销注销申请')}
          </Button>
        </div>
      ) : (
        <div className={layerStyles.accountDangerFooterRow}>
          <button
            type="button"
            className={layerStyles.subtleDangerLinkBtn}
            onClick={() => {
              setCode('')
              setFormError(null)
              setModalOpen(true)
            }}
            data-testid="official-cloud-open-deletion-modal-btn"
          >
            {t('official_cloud.account_delete_entry_btn', '申请注销账户')}
          </button>
        </div>
      )}

      <Modal
        isOpen={modalOpen}
        onClose={() => {
          if (!submitting) setModalOpen(false)
        }}
        className={modalStyles.modalShell}
        title={t('official_cloud.account_delete_modal_title', '申请注销白守官方云账户')}
        animation="fade"
      >
        <div className={modalStyles.modalBodyStack} data-testid="official-cloud-deletion-modal">
          <p className={modalStyles.agreementParagraph}>
            {t(
              'official_cloud.account_delete_modal_intro',
              '提交注销申请前，请仔细确认以下数据销毁与冷静期规则：'
            )}
          </p>

          <div className={modalStyles.guideList}>
            {[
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
            ].map((ruleText, idx) => (
              <div key={idx} className={modalStyles.guideItem}>
                <span className={modalStyles.guideBadgeNum}>{idx + 1}</span>
                <div className={modalStyles.guideTextCol}>
                  <span className={modalStyles.guideDesc}>{ruleText}</span>
                </div>
              </div>
            ))}
          </div>

          {formError ? (
            <div
              className={modalStyles.inlineErrorBanner}
              role="alert"
              data-testid="official-cloud-deletion-modal-error"
            >
              <AlertCircle size={15} className={modalStyles.inlineErrorIcon} />
              <span className={modalStyles.inlineErrorText}>{formError}</span>
            </div>
          ) : null}

          <div className={styles.fieldGroup}>
            <span className={styles.metaText}>
              {t(
                'official_cloud.account_delete_code_hint',
                '我们将向当前绑定邮箱 {{email}} 发送 6 位注销确认验证码：',
                { email: user.email }
              )}
            </span>
            <div className={styles.inlineRow}>
              <div className={styles.flex1}>
                <Input
                  fieldSize="small"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value)
                    setFormError(null)
                  }}
                  placeholder={t('official_cloud.label_code', '6 位邮箱验证码')}
                  aria-label={t('official_cloud.label_code', '6 位邮箱验证码')}
                  maxLength={8}
                />
              </div>
              <Button
                type="button"
                variant="outlined"
                size="small"
                disabled={sendingCode || countdown > 0 || submitting}
                onClick={() => void handleSendDeleteCode()}
              >
                {sendingCode
                  ? t('official_cloud.btn_sending_code', '发送中…')
                  : countdown > 0
                    ? t('official_cloud.btn_resend_countdown', '{{seconds}}s 后重发', {
                        seconds: countdown
                      })
                    : t('official_cloud.btn_send_code', '发送验证码')}
              </Button>
            </div>
          </div>

          <div className={modalStyles.modalFooter}>
            <Button
              type="button"
              variant="outlined"
              size="small"
              disabled={submitting}
              onClick={() => setModalOpen(false)}
            >
              {t('common.cancel', '取消')}
            </Button>
            <Button
              type="button"
              variant="elevated"
              size="small"
              className={styles.primaryBtn}
              isLoading={submitting}
              disabled={submitting}
              onClick={() => void handleConfirmDeletion()}
              data-testid="official-cloud-confirm-deletion-btn"
            >
              {submitting
                ? t('official_cloud.account_delete_submitting', '提交中…')
                : t('official_cloud.account_delete_confirm_btn', '确认提交注销申请')}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  )
}
