import React, { useEffect, useState } from 'react'
import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudRecoveryKeyVerifyPayload
} from '@baishou/shared'
import { Button, Input, SegmentedControl, useToast } from '@baishou/ui'
import modalStyles from './OfficialCloudModals.module.css'
import styles from './OfficialCloudSync.module.css'

export interface OfficialCloudRecoveryVerifyFormProps {
  userEmail: string
  apiBaseUrl?: string
  busy: boolean
  onBusyChange: (busy: boolean) => void
  onVerified: (recoveryKey: string) => void
  onClose: () => void
}

type VerifyPrimaryTab = 'account' | 'master'
type AccountVerifySubMode = 'password' | 'code'

export const OfficialCloudRecoveryVerifyForm: React.FC<OfficialCloudRecoveryVerifyFormProps> = ({
  userEmail,
  apiBaseUrl,
  busy,
  onBusyChange,
  onVerified,
  onClose
}) => {
  const { t } = useTranslation()
  const toast = useToast()

  const [primaryTab, setPrimaryTab] = useState<VerifyPrimaryTab>('account')
  const [accountSubMode, setAccountSubMode] = useState<AccountVerifySubMode>('password')
  const [accountPwd, setAccountPwd] = useState('')
  const [showAccountPwd, setShowAccountPwd] = useState(false)
  const [emailCode, setEmailCode] = useState('')
  const [sendingCode, setSendingCode] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [masterPwd, setMasterPwd] = useState('')
  const [showMasterPwd, setShowMasterPwd] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const reportError = (message: string) => {
    setFormError(message)
    toast.showError(message)
  }

  useEffect(() => {
    if (countdown <= 0) return
    const timer = window.setTimeout(() => setCountdown((prev) => prev - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [countdown])

  const renderEyeButton = (visible: boolean, onToggle: () => void) => (
    <button
      type="button"
      className={styles.pwdEyeBtn}
      onClick={onToggle}
      aria-label={
        visible
          ? t('official_cloud.pwd_hide', '隐藏密码')
          : t('official_cloud.pwd_show', '显示密码')
      }
      title={
        visible
          ? t('official_cloud.pwd_hide', '隐藏密码')
          : t('official_cloud.pwd_show', '显示密码')
      }
    >
      {visible ? <EyeOff size={15} /> : <Eye size={15} />}
    </button>
  )

  const handleSendVerifyCode = async () => {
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
        purpose: 'verify_identity',
        ...(apiBaseUrl ? { apiBaseUrl } : {})
      })
      setCountdown(Math.min(120, Math.max(30, res?.cooldownSeconds || 60)))
      if (res?.devCode) {
        setEmailCode(res.devCode)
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

    let payload: BaiShouCloudRecoveryKeyVerifyPayload
    if (primaryTab === 'account') {
      if (accountSubMode === 'password') {
        if (!accountPwd) {
          reportError(t('official_cloud.toast_enter_password', '请输入登录密码'))
          return
        }
        payload = { mode: 'account_password', password: accountPwd }
      } else {
        const cleanCode = emailCode.trim()
        if (!/^\d{6}$/.test(cleanCode)) {
          reportError(
            t('official_cloud.err_recovery_verify_invalid_code', '请输入 6 位数字邮箱验证码')
          )
          return
        }
        payload = { mode: 'email_code', code: cleanCode }
      }
    } else {
      if (!masterPwd) {
        reportError(
          t('official_cloud.err_recovery_verify_enter_master_pwd', '请输入云同步加密密码')
        )
        return
      }
      payload = { mode: 'master_password', masterPassword: masterPwd }
    }

    onBusyChange(true)
    try {
      const res = await window.api.baishouCloud.getRecoveryKey(payload)
      onVerified(res.recoveryKey)
    } catch (err: unknown) {
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      if (msg === 'AUTH_PASSWORD_NOT_SET') {
        reportError(
          t(
            'official_cloud.err_account_password_not_set',
            '当前账号尚未设置登录密码，已为你切换至邮箱验证码验证'
          )
        )
        setAccountSubMode('code')
        return
      }
      reportError(
        msg ||
          t(
            'official_cloud.err_recovery_verify_failed',
            '身份验证未通过，请检查密码或验证码是否正确'
          )
      )
    } finally {
      onBusyChange(false)
    }
  }

  if (busy) {
    return (
      <div
        className={modalStyles.keyBusyState}
        data-testid="official-cloud-key-busy-view"
        role="status"
        aria-live="polite"
      >
        <div className={modalStyles.keyBusySpinnerRing}>
          <Loader2 size={28} className={modalStyles.keyBusySpinnerIcon} />
        </div>
        <div className={modalStyles.keyBusyTitle}>
          {t('official_cloud.recovery_verifying_title', '正在验证身份…')}
        </div>
        <div className={modalStyles.keyBusyDesc}>
          {t('official_cloud.recovery_verifying_desc', '正在安全核验你的身份凭证，请稍候。')}
        </div>
      </div>
    )
  }

  return (
    <form
      className={modalStyles.modalBodyStack}
      onSubmit={(e) => void handleSubmit(e)}
      data-testid="official-cloud-recovery-verify-form"
    >
      <div className={styles.metaText}>
        {t(
          'official_cloud.recovery_verify_intro',
          '为防止旁人在已解锁设备上查看应急恢复码，请先验证账号身份或云同步加密密码。'
        )}
      </div>

      <SegmentedControl<VerifyPrimaryTab>
        stretch
        value={primaryTab}
        onChange={(nextTab) => {
          setPrimaryTab(nextTab)
          setFormError(null)
        }}
        className={modalStyles.modalSegmented}
        options={[
          {
            value: 'account',
            label: t('official_cloud.recovery_verify_tab_account', '账号身份验证')
          },
          {
            value: 'master',
            label: t('official_cloud.recovery_verify_tab_master', '云同步加密密码')
          }
        ]}
      />

      {formError ? (
        <div
          className={modalStyles.inlineErrorBanner}
          role="alert"
          data-testid="official-cloud-recovery-verify-error"
        >
          <AlertCircle size={15} className={modalStyles.inlineErrorIcon} />
          <span className={modalStyles.inlineErrorText}>{formError}</span>
        </div>
      ) : null}

      {primaryTab === 'account' ? (
        accountSubMode === 'password' ? (
          <div className={styles.fieldGroup}>
            <label className={styles.fieldLabel}>
              {t('official_cloud.recovery_verify_account_pwd_label', '账号登录密码')}
            </label>
            <Input
              fieldSize="small"
              type={showAccountPwd ? 'text' : 'password'}
              value={accountPwd}
              onChange={(e) => {
                setAccountPwd(e.target.value)
                setFormError(null)
              }}
              placeholder={t(
                'official_cloud.recovery_verify_account_pwd_placeholder',
                '输入白守云账号登录密码'
              )}
              trailing={renderEyeButton(showAccountPwd, () => setShowAccountPwd((v) => !v))}
            />
            <button
              type="button"
              className={modalStyles.inlineLinkBtn}
              onClick={() => {
                setAccountSubMode('code')
                setFormError(null)
              }}
            >
              {t(
                'official_cloud.recovery_verify_switch_to_code',
                '忘记登录密码或未设置？改用邮箱验证码验证'
              )}
            </button>
          </div>
        ) : (
          <div className={styles.fieldGroup}>
            <span className={styles.metaText}>
              {t(
                'official_cloud.recovery_verify_code_hint',
                '我们将向当前绑定邮箱 {{email}} 发送 6 位身份核验验证码：',
                { email: userEmail || '-' }
              )}
            </span>
            <div className={styles.inlineRow}>
              <div className={styles.flex1}>
                <Input
                  fieldSize="small"
                  value={emailCode}
                  onChange={(e) => {
                    setEmailCode(e.target.value.replace(/\D/g, '').slice(0, 6))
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
                disabled={sendingCode || countdown > 0 || busy || !userEmail.trim()}
                onClick={() => void handleSendVerifyCode()}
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
            <button
              type="button"
              className={modalStyles.inlineLinkBtn}
              onClick={() => {
                setAccountSubMode('password')
                setFormError(null)
              }}
            >
              {t('official_cloud.recovery_verify_switch_to_pwd', '改用账号登录密码验证')}
            </button>
          </div>
        )
      ) : (
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>
            {t('official_cloud.recovery_verify_master_pwd_label', '云同步加密密码')}
          </label>
          <Input
            fieldSize="small"
            type={showMasterPwd ? 'text' : 'password'}
            value={masterPwd}
            onChange={(e) => {
              setMasterPwd(e.target.value)
              setFormError(null)
            }}
            placeholder={t(
              'official_cloud.recovery_verify_master_pwd_placeholder',
              '输入云同步加密密码（支持离线校验）'
            )}
            trailing={renderEyeButton(showMasterPwd, () => setShowMasterPwd((v) => !v))}
          />
          <span className={styles.metaText}>
            {t(
              'official_cloud.recovery_verify_master_offline_hint',
              '支持断网离线在本机直接核验；若忘记加密密码，请切换左侧使用「账号身份验证」。'
            )}
          </span>
        </div>
      )}

      <div className={modalStyles.modalFooter}>
        <Button type="button" variant="outlined" size="small" disabled={busy} onClick={onClose}>
          {t('common.cancel', '取消')}
        </Button>
        <Button
          type="submit"
          variant="elevated"
          size="small"
          className={styles.primaryBtn}
          isLoading={busy}
        >
          {t('official_cloud.btn_confirm_verify_recovery', '验证并查看恢复码')}
        </Button>
      </div>
    </form>
  )
}
