import React, { useEffect, useState } from 'react'
import { Cloud, Eye, EyeOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  DEFAULT_BAISHOU_CLOUD_API_URL,
  DEFAULT_BAISHOU_CLOUD_USER_AGREEMENT_VERSION,
  normalizeBaiShouCloudApiBaseUrl,
  normalizeBaiShouCloudClientErrorMessage,
  normalizeBaiShouCloudEmailInput,
  splitAgreementLinkTitle,
  type BaiShouCloudSessionStateDto
} from '@baishou/shared'
import { Button, Checkbox, Input, SegmentedControl, useToast } from '@baishou/ui'
import { OfficialCloudAgreementModal } from './OfficialCloudAgreementModal'
import { OfficialCloudAgreementPromptModal } from './OfficialCloudAgreementPromptModal'
import { OfficialCloudEmailInput } from './OfficialCloudEmailInput'
import { OfficialCloudLoginDevEndpoint } from './OfficialCloudLoginDevEndpoint'
import { OfficialCloudLoginHeroSection } from './OfficialCloudLoginHeroSection'
import loginStyles from './OfficialCloudLogin.module.css'
import styles from './OfficialCloudSync.module.css'

type LoginTabMode = 'password' | 'code'
type AuthMode = LoginTabMode | 'reset'
type PendingAgreeAction = 'sendCode' | 'submit' | null

export interface OfficialCloudLoginViewProps {
  initialApiBaseUrl: string
  onAuthenticated: (nextSession: BaiShouCloudSessionStateDto) => void
}

export const OfficialCloudLoginView: React.FC<OfficialCloudLoginViewProps> = ({
  initialApiBaseUrl,
  onAuthenticated
}) => {
  const { t } = useTranslation()
  const toast = useToast()

  const [tab, setTab] = useState<LoginTabMode>('password')
  const [resetMode, setResetMode] = useState(false)
  const mode: AuthMode = resetMode ? 'reset' : tab
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [code, setCode] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [agreementVersion, setAgreementVersion] = useState(
    DEFAULT_BAISHOU_CLOUD_USER_AGREEMENT_VERSION
  )
  const [agreementOpen, setAgreementOpen] = useState(false)
  const [pendingAgreeAction, setPendingAgreeAction] = useState<PendingAgreeAction>(null)

  const [effectiveUrl, setEffectiveUrl] = useState(() =>
    normalizeBaiShouCloudApiBaseUrl(initialApiBaseUrl || DEFAULT_BAISHOU_CLOUD_API_URL)
  )
  const [countdown, setCountdown] = useState(0)
  const [sendingCode, setSendingCode] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    setEffectiveUrl(
      normalizeBaiShouCloudApiBaseUrl(initialApiBaseUrl || DEFAULT_BAISHOU_CLOUD_API_URL)
    )
  }, [initialApiBaseUrl])

  useEffect(() => {
    if (countdown <= 0) return
    const timer = window.setTimeout(() => setCountdown((c) => c - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [countdown])

  const handleSelectTab = (next: LoginTabMode) => {
    setTab(next)
    setResetMode(false)
  }

  const handleEnterResetMode = () => {
    setPassword('')
    setResetMode(true)
  }

  const handleBackToLogin = () => {
    setPassword('')
    setCode('')
    setResetMode(false)
  }

  const executeSendCode = async () => {
    const trimmedEmail = normalizeBaiShouCloudEmailInput(email)
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      toast.showError(t('official_cloud.toast_enter_valid_email', '请填写有效的邮箱地址'))
      return
    }
    setSendingCode(true)
    try {
      const res = await window.api.baishouCloud.sendCode({
        email: trimmedEmail,
        purpose: mode === 'reset' ? 'reset_password' : 'login_or_register',
        apiBaseUrl: effectiveUrl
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
      toast.showError(msg || t('official_cloud.toast_send_code_failed', '发送验证码失败'))
    } finally {
      setSendingCode(false)
    }
  }

  const handleSendCode = () => {
    if (!agreed) {
      setPendingAgreeAction('sendCode')
      return
    }
    void executeSendCode()
  }

  const executeSubmit = async () => {
    const trimmedEmail = normalizeBaiShouCloudEmailInput(email)
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      toast.showError(t('official_cloud.toast_enter_valid_email', '请填写有效的邮箱地址'))
      return
    }

    setSubmitting(true)
    try {
      let nextState: BaiShouCloudSessionStateDto
      if (mode === 'password') {
        if (!password) {
          toast.showError(t('official_cloud.toast_enter_password', '请输入登录密码'))
          return
        }
        nextState = await window.api.baishouCloud.login({
          mode: 'password',
          email: trimmedEmail,
          password,
          apiBaseUrl: effectiveUrl,
          agreementVersion
        })
        toast.showSuccess(t('official_cloud.toast_login_success', '已登录白守官方云'))
      } else if (mode === 'code') {
        if (!code.trim()) {
          toast.showError(t('official_cloud.toast_enter_code', '请输入邮箱验证码'))
          return
        }
        nextState = await window.api.baishouCloud.login({
          mode: 'code',
          email: trimmedEmail,
          code: code.trim(),
          apiBaseUrl: effectiveUrl,
          agreementVersion
        })
        toast.showSuccess(t('official_cloud.toast_login_success', '已登录白守官方云'))
      } else {
        if (!code.trim()) {
          toast.showError(t('official_cloud.toast_enter_code', '请输入邮箱验证码'))
          return
        }
        if (password.length < 8) {
          toast.showError(t('official_cloud.toast_password_min_len', '新密码长度至少 8 位'))
          return
        }
        nextState = await window.api.baishouCloud.resetPassword({
          email: trimmedEmail,
          code: code.trim(),
          newPassword: password,
          apiBaseUrl: effectiveUrl
        })
        toast.showSuccess(t('official_cloud.toast_reset_success', '密码已重置并自动登录'))
      }
      onAuthenticated(nextState)
    } catch (err: unknown) {
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      toast.showError(msg || t('official_cloud.toast_auth_failed', '认证失败，请检查账号或验证码'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!agreed) {
      setPendingAgreeAction('submit')
      return
    }
    void executeSubmit()
  }

  const handleConfirmAgreementPrompt = () => {
    const action = pendingAgreeAction
    setPendingAgreeAction(null)
    setAgreed(true)
    if (action === 'sendCode') {
      void executeSendCode()
    } else if (action === 'submit') {
      void executeSubmit()
    }
  }

  const tabOptions: Array<{ value: LoginTabMode; label: string }> = [
    { value: 'password', label: t('official_cloud.tab_password_login', '密码登录') },
    { value: 'code', label: t('official_cloud.tab_code_login', '验证码登录') }
  ]

  const agreementParts = splitAgreementLinkTitle(
    t('official_cloud.agree_link', '《用户服务协议与隐私保护声明》')
  )

  const pwdLabel = showPassword
    ? t('official_cloud.pwd_hide', '隐藏密码')
    : t('official_cloud.pwd_show', '显示密码')

  const eyeToggle = (
    <button
      type="button"
      className={styles.pwdEyeBtn}
      onClick={() => setShowPassword((v) => !v)}
      aria-label={pwdLabel}
      title={pwdLabel}
    >
      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
    </button>
  )

  return (
    <div className={loginStyles.loginWrap}>
      <div className={loginStyles.loginUnifiedCard}>
        <section className={loginStyles.authCardSection}>
          <form className={loginStyles.authCardBody} onSubmit={handleSubmit}>
            {mode !== 'reset' ? (
              <>
                <div className={loginStyles.authHeader}>
                  <div className={loginStyles.authTitleRow}>
                    <span className={loginStyles.authTitleIcon}>
                      <Cloud size={18} />
                    </span>
                    <h3 className={loginStyles.authTitle}>
                      {t('official_cloud.mobile_login_card_title', '登录白守官方云')}
                    </h3>
                  </div>
                </div>

                <SegmentedControl<LoginTabMode>
                  stretch
                  value={tab}
                  options={tabOptions}
                  onChange={handleSelectTab}
                  className={styles.authSegmented}
                  aria-label={t('settings.official_cloud_sync', '官方云同步')}
                />
              </>
            ) : (
              <div className={loginStyles.authHeader}>
                <h3 className={loginStyles.authTitle}>
                  {t('official_cloud.mobile_reset_card_title', '重设登录密码')}
                </h3>
                <p className={loginStyles.authSubtitle}>
                  {t('official_cloud.mobile_reset_card_sub', '验证邮箱后立即重置并登录账号')}
                </p>
              </div>
            )}

            <div className={loginStyles.formStack}>
              <OfficialCloudEmailInput
                value={email}
                onChange={setEmail}
                placeholder={t('official_cloud.label_email', '邮箱地址')}
                ariaLabel={t('official_cloud.label_email', '邮箱地址')}
              />

              {mode === 'password' && (
                <Input
                  fieldSize="small"
                  inputClassName={loginStyles.authInput}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t('official_cloud.label_password', '登录密码')}
                  aria-label={t('official_cloud.label_password', '登录密码')}
                  autoComplete="current-password"
                  trailing={eyeToggle}
                />
              )}

              {mode !== 'password' && (
                <div className={styles.fieldGroup}>
                  <div className={styles.inlineRow}>
                    <div className={styles.flex1}>
                      <Input
                        fieldSize="small"
                        inputClassName={loginStyles.authInput}
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        placeholder={t('official_cloud.label_code', '6 位邮箱验证码')}
                        aria-label={t('official_cloud.label_code', '6 位邮箱验证码')}
                        maxLength={8}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outlined"
                      size="small"
                      className={loginStyles.sendCodeBtn}
                      disabled={sendingCode || countdown > 0}
                      onClick={handleSendCode}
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
                  {mode === 'code' && (
                    <div className={loginStyles.fieldHint}>
                      {t(
                        'official_cloud.code_auto_register_hint',
                        '未注册的邮箱验证后将自动创建账号'
                      )}
                    </div>
                  )}
                </div>
              )}

              {mode === 'reset' && (
                <Input
                  fieldSize="small"
                  inputClassName={loginStyles.authInput}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t(
                    'official_cloud.mobile_placeholder_new_password',
                    '设置新密码（至少 8 位）'
                  )}
                  aria-label={t(
                    'official_cloud.mobile_placeholder_new_password',
                    '设置新密码（至少 8 位）'
                  )}
                  autoComplete="new-password"
                  trailing={eyeToggle}
                />
              )}
            </div>

            <div
              className={`${loginStyles.actionsRow}${mode === 'reset' ? ` ${loginStyles.actionsRowSplit}` : ''}`}
            >
              {mode !== 'reset' ? (
                <>
                  <Button
                    type="button"
                    variant="outlined"
                    size="small"
                    className={loginStyles.secondaryActionBtn}
                    disabled={submitting}
                    onClick={handleEnterResetMode}
                  >
                    {t('official_cloud.btn_forgot_password', '忘记密码')}
                  </Button>
                  <Button
                    type="submit"
                    variant="elevated"
                    className={styles.primarySubmitBtn}
                    isLoading={submitting}
                  >
                    {submitting
                      ? t('official_cloud.btn_submitting', '正在处理…')
                      : t('official_cloud.btn_submit_login', '登录')}
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="outlined"
                    size="small"
                    className={loginStyles.secondaryActionBtn}
                    disabled={submitting}
                    onClick={handleBackToLogin}
                  >
                    {t('official_cloud.btn_back_to_login', '返回登录')}
                  </Button>
                  <Button
                    type="submit"
                    variant="elevated"
                    className={styles.primarySubmitBtn}
                    isLoading={submitting}
                  >
                    {submitting
                      ? t('official_cloud.btn_submitting', '正在处理…')
                      : t('official_cloud.btn_submit_reset', '重置密码并登录')}
                  </Button>
                </>
              )}
            </div>

            <div className={loginStyles.agreeRow}>
              <Checkbox
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
                aria-label={t('official_cloud.agree_prefix', '我已阅读并同意')}
              />
              <span className={loginStyles.agreeLabelText} onClick={() => setAgreed((v) => !v)}>
                {t('official_cloud.agree_prefix', '我已阅读并同意')}
              </span>
              <button
                type="button"
                className={loginStyles.linkBtn}
                onClick={() => setAgreementOpen(true)}
              >
                {agreementParts.prefix ? <span>{agreementParts.prefix}</span> : null}
                <span className={loginStyles.linkBtnUnderline}>{agreementParts.core}</span>
                {agreementParts.suffix ? <span>{agreementParts.suffix}</span> : null}
              </button>
            </div>

            {import.meta.env.DEV && (
              <OfficialCloudLoginDevEndpoint
                initialApiBaseUrl={initialApiBaseUrl}
                onEndpointChange={setEffectiveUrl}
              />
            )}
          </form>
        </section>

        <OfficialCloudLoginHeroSection />
      </div>

      <OfficialCloudAgreementPromptModal
        isOpen={pendingAgreeAction !== null && !agreementOpen}
        onClose={() => setPendingAgreeAction(null)}
        onOpenFullAgreement={() => setAgreementOpen(true)}
        onConfirmAgree={handleConfirmAgreementPrompt}
      />

      <OfficialCloudAgreementModal
        isOpen={agreementOpen}
        apiBaseUrl={effectiveUrl}
        onClose={() => setAgreementOpen(false)}
        onVersionLoaded={setAgreementVersion}
        onAccept={(ver) => {
          if (ver) setAgreementVersion(ver)
          setAgreed(true)
          if (pendingAgreeAction) handleConfirmAgreementPrompt()
        }}
      />
    </div>
  )
}
