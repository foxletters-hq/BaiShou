import React, { useEffect, useState } from 'react'
import { AlertCircle, Eye, EyeOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudUpdateAccountPasswordInput
} from '@baishou/shared'
import { Button, Input, Modal, SegmentedControl, useToast } from '@baishou/ui'
import {
  getDesktopCloudRestartRequiredMessage,
  invokeBaiShouCloudIpc,
  isBaiShouCloudStaleMainBridgeError
} from './official-cloud-ipc.util'
import modalStyles from './OfficialCloudModals.module.css'
import styles from './OfficialCloudSync.module.css'

type UpdatePwdMode = 'current_password' | 'code'

export interface OfficialCloudAccountPasswordModalProps {
  isOpen: boolean
  userEmail: string
  hasPassword: boolean
  apiBaseUrl: string
  onClose: () => void
  onUpdated: () => void
}

export const OfficialCloudAccountPasswordModal: React.FC<
  OfficialCloudAccountPasswordModalProps
> = ({ isOpen, userEmail, hasPassword, apiBaseUrl, onClose, onUpdated }) => {
  const { t } = useTranslation()
  const toast = useToast()

  const [mode, setMode] = useState<UpdatePwdMode>(hasPassword ? 'current_password' : 'code')
  const [currentPassword, setCurrentPassword] = useState('')
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showCurrent, setShowCurrent] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [sendingCode, setSendingCode] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen) return
    setMode(hasPassword ? 'current_password' : 'code')
    setCurrentPassword('')
    setCode('')
    setNewPassword('')
    setConfirmPassword('')
    setShowCurrent(false)
    setShowNew(false)
    setShowConfirm(false)
    setFormError(null)
  }, [isOpen, hasPassword])

  useEffect(() => {
    if (countdown <= 0) return
    const timer = window.setTimeout(() => setCountdown((prev) => prev - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [countdown])

  const effectiveMode: UpdatePwdMode = hasPassword ? mode : 'code'

  const renderEyeButton = (visible: boolean, onToggle: () => void) => {
    const label = visible
      ? t('official_cloud.pwd_hide', '隐藏密码')
      : t('official_cloud.pwd_show', '显示密码')
    return (
      <button
        type="button"
        className={styles.pwdEyeBtn}
        onClick={onToggle}
        aria-label={label}
        title={label}
      >
        {visible ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    )
  }

  const reportError = (message: string) => {
    setFormError(message)
    toast.showError(message)
  }

  const handleSendCode = async () => {
    setFormError(null)
    const cleanEmail = userEmail.trim()
    if (!cleanEmail) {
      reportError(t('official_cloud.toast_enter_valid_email', '请填写有效的邮箱地址'))
      return
    }
    setSendingCode(true)
    try {
      const res = await window.api.baishouCloud.sendCode({
        email: cleanEmail,
        purpose: 'reset_password',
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
      reportError(msg || t('official_cloud.toast_send_code_failed', '发送验证码失败'))
    } finally {
      setSendingCode(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)

    let payload: BaiShouCloudUpdateAccountPasswordInput
    if (effectiveMode === 'current_password') {
      if (!currentPassword) {
        reportError(t('official_cloud.toast_enter_current_login_pwd', '请输入当前登录密码'))
        return
      }
      payload = { mode: 'current_password', currentPassword, newPassword }
    } else {
      const cleanCode = code.trim()
      if (!/^\d{6}$/.test(cleanCode)) {
        reportError(
          t('official_cloud.err_recovery_verify_invalid_code', '请输入 6 位数字邮箱验证码')
        )
        return
      }
      payload = { mode: 'code', code: cleanCode, newPassword }
    }

    if (newPassword.length < 8) {
      reportError(t('official_cloud.toast_password_min_len', '新密码长度至少 8 位'))
      return
    }
    if (newPassword !== confirmPassword) {
      reportError(t('official_cloud.toast_password_mismatch', '两次输入的登录密码不一致'))
      return
    }

    setSubmitting(true)
    try {
      await invokeBaiShouCloudIpc(
        'updateAccountPassword',
        'baishouCloud:updateAccountPassword',
        payload
      )
      toast.showSuccess(
        hasPassword
          ? t('official_cloud.toast_login_pwd_changed_success', '账号登录密码已更新')
          : t('official_cloud.toast_login_pwd_set_success', '账号登录密码已设置成功')
      )
      onClose()
      onUpdated()
    } catch (err: unknown) {
      if (isBaiShouCloudStaleMainBridgeError(err)) {
        reportError(getDesktopCloudRestartRequiredMessage(t))
        return
      }
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      if (msg === 'AUTH_PASSWORD_NOT_SET') {
        reportError(
          t(
            'official_cloud.err_account_password_not_set',
            '当前账号尚未设置登录密码，已为你切换至邮箱验证码验证'
          )
        )
        setMode('code')
        return
      }
      reportError(
        msg ||
          t(
            'official_cloud.toast_login_pwd_update_failed',
            '更新登录密码失败，请检查输入信息后重试'
          )
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!submitting) onClose()
      }}
      className={modalStyles.modalShell}
      title={
        hasPassword
          ? t('official_cloud.login_pwd_modal_title_change', '修改账号登录密码')
          : t('official_cloud.login_pwd_modal_title_set', '设置账号登录密码')
      }
      animation="fade"
    >
      <form
        className={modalStyles.modalBodyStack}
        onSubmit={(e) => void handleSubmit(e)}
        data-testid="official-cloud-account-password-modal"
      >
        <p className={modalStyles.agreementParagraph}>
          {hasPassword
            ? t(
                'official_cloud.login_pwd_change_intro',
                '此处修改的是白守云账号登录密码（不影响你的云同步加密密码与云端日记）；修改后其他已登录设备将自动下线以保障安全。'
              )
            : t(
                'official_cloud.login_pwd_set_intro',
                '当前账号尚未设置登录密码。验证绑定邮箱后即可设置，后续可直接通过邮箱与密码登录，也可用于查看应急恢复码时的身份核验。'
              )}
        </p>

        {hasPassword ? (
          <SegmentedControl<UpdatePwdMode>
            stretch
            value={mode}
            onChange={(nextMode) => {
              setMode(nextMode)
              setFormError(null)
            }}
            className={modalStyles.modalSegmented}
            options={[
              {
                value: 'current_password',
                label: t('official_cloud.login_pwd_tab_current', '凭原密码修改')
              },
              {
                value: 'code',
                label: t('official_cloud.login_pwd_tab_code', '用邮箱验证码重设')
              }
            ]}
          />
        ) : null}

        {formError ? (
          <div
            className={modalStyles.inlineErrorBanner}
            role="alert"
            data-testid="official-cloud-account-password-error"
          >
            <AlertCircle size={15} className={modalStyles.inlineErrorIcon} />
            <span className={modalStyles.inlineErrorText}>{formError}</span>
          </div>
        ) : null}

        {effectiveMode === 'current_password' ? (
          <div className={styles.fieldGroup}>
            <label className={styles.fieldLabel}>
              {t('official_cloud.login_pwd_current_label', '当前登录密码')}
            </label>
            <Input
              fieldSize="small"
              type={showCurrent ? 'text' : 'password'}
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value)
                setFormError(null)
              }}
              placeholder={t(
                'official_cloud.login_pwd_current_placeholder',
                '输入当前账号登录密码'
              )}
              autoComplete="current-password"
              trailing={renderEyeButton(showCurrent, () => setShowCurrent((v) => !v))}
            />
          </div>
        ) : (
          <div className={styles.fieldGroup}>
            <span className={styles.metaText}>
              {t(
                'official_cloud.login_pwd_code_hint',
                '我们将向当前绑定邮箱 {{email}} 发送 6 位验证码：',
                { email: userEmail || '-' }
              )}
            </span>
            <div className={styles.inlineRow}>
              <div className={styles.flex1}>
                <Input
                  fieldSize="small"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                    setFormError(null)
                  }}
                  placeholder={t('official_cloud.label_code', '6 位邮箱验证码')}
                  aria-label={t('official_cloud.label_code', '6 位邮箱验证码')}
                  maxLength={6}
                />
              </div>
              <Button
                type="button"
                variant="outlined"
                size="small"
                disabled={sendingCode || countdown > 0 || submitting || !userEmail.trim()}
                onClick={() => void handleSendCode()}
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
        )}

        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>
            {t('official_cloud.login_pwd_new_label', '新登录密码（至少 8 位）')}
          </label>
          <Input
            fieldSize="small"
            type={showNew ? 'text' : 'password'}
            value={newPassword}
            onChange={(e) => {
              setNewPassword(e.target.value)
              setFormError(null)
            }}
            placeholder={t(
              'official_cloud.mobile_placeholder_new_password',
              '设置新密码（至少 8 位）'
            )}
            autoComplete="new-password"
            trailing={renderEyeButton(showNew, () => setShowNew((v) => !v))}
          />
        </div>

        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>
            {t('official_cloud.login_pwd_confirm_label', '确认新登录密码')}
          </label>
          <Input
            fieldSize="small"
            type={showConfirm ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value)
              setFormError(null)
            }}
            placeholder={t(
              'official_cloud.placeholder_confirm_new_password',
              '再次输入新密码以确认'
            )}
            autoComplete="new-password"
            trailing={renderEyeButton(showConfirm, () => setShowConfirm((v) => !v))}
          />
        </div>

        <div className={modalStyles.modalFooter}>
          <Button
            type="button"
            variant="outlined"
            size="small"
            disabled={submitting}
            onClick={onClose}
          >
            {t('common.cancel', '取消')}
          </Button>
          <Button
            type="submit"
            variant="elevated"
            size="small"
            className={styles.primaryBtn}
            isLoading={submitting}
            disabled={submitting}
            data-testid="official-cloud-account-password-submit-btn"
          >
            {submitting
              ? t('official_cloud.btn_submitting', '正在处理…')
              : hasPassword
                ? t('official_cloud.btn_confirm_change_login_pwd', '确认修改登录密码')
                : t('official_cloud.btn_confirm_set_login_pwd', '确认设置登录密码')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
