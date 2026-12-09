import React, { useEffect, useState } from 'react'
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native'
import { Cloud, Eye, EyeOff } from 'lucide-react-native'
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
import {
  Button,
  Checkbox,
  Input,
  SegmentedControl,
  useNativeToast,
  type useNativeTheme
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { mobileBaiShouCloudSessionStore } from '../../services/mobile-baishou-cloud-session.store'
import { OfficialCloudMobileAgreementModal } from './OfficialCloudMobileAgreementModal'
import { OfficialCloudMobileAgreementPromptModal } from './OfficialCloudMobileAgreementPromptModal'
import { OfficialCloudMobileEmailField } from './OfficialCloudMobileEmailField'
import { OfficialCloudMobileHeroSection } from './OfficialCloudMobileHeroSection'
import { OfficialCloudMobileLoginDevEndpoint } from './OfficialCloudMobileLoginDevEndpoint'
import {
  submitMobileCloudAuth,
  type MobileCloudAuthMode,
  type MobileCloudLoginTabMode
} from './official-cloud-mobile-login.helper'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']
type LoginTabMode = MobileCloudLoginTabMode
type PendingAgreeAction = 'sendCode' | 'submit' | null

export interface OfficialCloudMobileLoginViewProps {
  initialApiBaseUrl: string
  colors: ThemeColors
  onAuthenticated: (nextSession: BaiShouCloudSessionStateDto) => void
}

export const OfficialCloudMobileLoginView: React.FC<OfficialCloudMobileLoginViewProps> = ({
  initialApiBaseUrl,
  colors,
  onAuthenticated
}) => {
  const { t } = useTranslation()
  const toast = useNativeToast()

  const [mode, setMode] = useState<MobileCloudAuthMode>('password')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [code, setCode] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [agreementVersion, setAgreementVersion] = useState(
    DEFAULT_BAISHOU_CLOUD_USER_AGREEMENT_VERSION
  )
  const [agreementVisible, setAgreementVisible] = useState(false)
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
    setShowPassword(false)
    setShowConfirmPassword(false)
  }, [mode])

  useEffect(() => {
    if (countdown <= 0) return
    const timer = setTimeout(() => setCountdown((c) => c - 1), 1000)
    return () => clearTimeout(timer)
  }, [countdown])

  const handleSelectTab = (next: LoginTabMode) => {
    setPassword('')
    setConfirmPassword('')
    setMode(next)
  }

  const executeSendCode = async () => {
    const cleanEmail = normalizeBaiShouCloudEmailInput(email)
    if (!cleanEmail || !cleanEmail.includes('@')) {
      toast.showError(t('official_cloud.toast_enter_valid_email', '请填写有效的邮箱地址'))
      return
    }
    setSendingCode(true)
    try {
      const client = mobileBaiShouCloudSessionStore.createApiClient(effectiveUrl)
      const res = await client.sendCode(
        cleanEmail,
        mode === 'reset' ? 'reset_password' : 'login_or_register'
      )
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
      toast.showError(
        normalizeBaiShouCloudClientErrorMessage(
          err,
          t('official_cloud.toast_send_code_failed', '发送验证码失败')
        )
      )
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
    const cleanEmail = normalizeBaiShouCloudEmailInput(email)
    if (!cleanEmail || !cleanEmail.includes('@')) {
      toast.showError(t('official_cloud.toast_enter_valid_email', '请填写有效的邮箱地址'))
      return
    }

    setSubmitting(true)
    try {
      const result = await submitMobileCloudAuth({
        mode,
        email: cleanEmail,
        password,
        confirmPassword,
        code,
        apiBaseUrl: effectiveUrl,
        agreementVersion,
        t
      })
      if (!result.ok) {
        toast.showError(result.errorMessage)
        return
      }
      toast.showSuccess(result.successMessage)
      onAuthenticated(result.session)
    } finally {
      setSubmitting(false)
    }
  }

  const handleSubmit = () => {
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
    if (action === 'sendCode') void executeSendCode()
    else if (action === 'submit') void executeSubmit()
  }

  const renderEyeSlot = (visible: boolean, onToggle: () => void) => (
    <TouchableOpacity
      onPress={onToggle}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityRole="button"
      accessibilityLabel={
        visible
          ? t('official_cloud.hide_password', '隐藏密码')
          : t('official_cloud.show_password', '查看密码')
      }
    >
      {visible ? (
        <EyeOff size={18} color={colors.textSecondary} />
      ) : (
        <Eye size={18} color={colors.textSecondary} />
      )}
    </TouchableOpacity>
  )

  const agreementParts = splitAgreementLinkTitle(
    t('official_cloud.agree_link', '《用户服务协议与隐私保护声明》')
  )
  const needsConfirmPwd = mode === 'register' || mode === 'reset'
  const newPwdPlaceholder =
    mode === 'register'
      ? t('official_cloud.placeholder_register_password', '设置登录密码（至少 8 位）')
      : t('official_cloud.mobile_placeholder_new_password', '设置新密码（至少 8 位）')
  const confirmPwdPlaceholder =
    mode === 'register'
      ? t('official_cloud.placeholder_confirm_password', '再次输入登录密码以确认')
      : t('official_cloud.placeholder_confirm_new_password', '再次输入新密码以确认')

  return (
    <View style={styles.outerStack}>
      <View
        style={[
          styles.loginCard,
          { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
        ]}
      >
        <View style={styles.formStack}>
          {mode === 'reset' ? (
            <View style={styles.resetHead}>
              <Text style={[styles.cardHeadTitle, { color: colors.textPrimary }]}>
                {t('official_cloud.mobile_reset_card_title', '重设登录密码')}
              </Text>
              <Text style={[styles.caption, { color: colors.textSecondary }]}>
                {t('official_cloud.mobile_reset_card_sub', '验证邮箱后立即重置并登录账号')}
              </Text>
            </View>
          ) : (
            <>
              <View style={styles.cardLeadRow}>
                <Cloud size={18} color={colors.primary} strokeWidth={2} />
                <Text style={[styles.cardHeadTitle, { color: colors.textPrimary }]}>
                  {mode === 'register'
                    ? t('official_cloud.mobile_register_card_title', '注册白守官方云账号')
                    : t('official_cloud.mobile_login_card_title', '登录白守官方云')}
                </Text>
              </View>
              <SegmentedControl<LoginTabMode>
                value={mode}
                onChange={handleSelectTab}
                options={[
                  { value: 'password', label: t('official_cloud.tab_password_login', '密码登录') },
                  { value: 'code', label: t('official_cloud.tab_code_login', '验证码登录') },
                  { value: 'register', label: t('official_cloud.tab_register', '注册账号') }
                ]}
              />
            </>
          )}

          <OfficialCloudMobileEmailField
            value={email}
            onChangeText={setEmail}
            placeholder={t('official_cloud.label_email', '邮箱地址')}
            colors={colors}
          />

          {mode === 'password' && (
            <Input
              value={password}
              onChangeText={setPassword}
              placeholder={t('official_cloud.label_password', '登录密码')}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              rightSlot={renderEyeSlot(showPassword, () => setShowPassword((v) => !v))}
            />
          )}

          {mode !== 'password' && (
            <View style={styles.codeSection}>
              <View style={styles.inlineRow}>
                <View style={styles.flex1}>
                  <Input
                    value={code}
                    onChangeText={(text) => setCode(text.replace(/\D/g, '').slice(0, 6))}
                    placeholder={t('official_cloud.label_code', '6 位邮箱验证码')}
                    keyboardType="number-pad"
                    maxLength={6}
                  />
                </View>
                <Button
                  variant="outline"
                  size="md"
                  onPress={handleSendCode}
                  isLoading={sendingCode}
                  isDisabled={sendingCode || countdown > 0}
                >
                  {countdown > 0
                    ? t('official_cloud.btn_resend_countdown', '{{seconds}}s 后重发', {
                        seconds: countdown
                      })
                    : t('official_cloud.btn_send_code', '发送验证码')}
                </Button>
              </View>
              {mode === 'code' && (
                <Text style={[styles.caption, { color: colors.textTertiary }]}>
                  {t('official_cloud.code_auto_register_hint', '未注册的邮箱验证后将自动创建账号')}
                </Text>
              )}
            </View>
          )}

          {needsConfirmPwd && (
            <>
              <Input
                value={password}
                onChangeText={setPassword}
                placeholder={newPwdPlaceholder}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                rightSlot={renderEyeSlot(showPassword, () => setShowPassword((v) => !v))}
              />
              <Input
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                placeholder={confirmPwdPlaceholder}
                secureTextEntry={!showConfirmPassword}
                autoCapitalize="none"
                rightSlot={renderEyeSlot(showConfirmPassword, () =>
                  setShowConfirmPassword((v) => !v)
                )}
              />
              {mode === 'register' && (
                <Text style={[styles.caption, { color: colors.textTertiary }]}>
                  {t(
                    'official_cloud.register_password_hint',
                    '此密码用于登录白守官方云账号，与云同步加密密码相互独立'
                  )}
                </Text>
              )}
            </>
          )}

          <View style={[styles.actionsRow, mode === 'reset' && styles.actionsRowSplit]}>
            {mode === 'reset' ? (
              <Button
                variant="outline"
                size="md"
                onPress={() => {
                  setPassword('')
                  setConfirmPassword('')
                  setCode('')
                  setMode('password')
                }}
                isDisabled={submitting}
              >
                {t('official_cloud.btn_back_to_login', '返回登录')}
              </Button>
            ) : mode !== 'register' ? (
              <Button
                variant="outline"
                size="md"
                onPress={() => {
                  setPassword('')
                  setConfirmPassword('')
                  setCode('')
                  setMode('reset')
                }}
                isDisabled={submitting}
              >
                {t('official_cloud.btn_forgot_password', '忘记密码')}
              </Button>
            ) : null}
            <Button
              variant="brand"
              size="md"
              onPress={handleSubmit}
              isLoading={submitting}
              isDisabled={submitting}
            >
              {mode === 'reset'
                ? t('official_cloud.btn_submit_reset', '重置密码并登录')
                : mode === 'register'
                  ? t('official_cloud.btn_submit_register', '注册并登录')
                  : t('official_cloud.btn_submit_login', '登录')}
            </Button>
          </View>

          <View style={styles.agreeRow}>
            <Checkbox
              selected={agreed}
              size="md"
              onPress={() => setAgreed((v) => !v)}
              accessibilityLabel={t('official_cloud.agree_prefix', '我已阅读并同意')}
            />
            <View style={styles.flex1}>
              <Text style={[styles.caption, { color: colors.textSecondary }]}>
                <Text onPress={() => setAgreed((v) => !v)}>
                  {t('official_cloud.agree_prefix', '我已阅读并同意')}
                </Text>
                <Text style={{ color: colors.primary }} onPress={() => setAgreementVisible(true)}>
                  {agreementParts.prefix}
                  <Text style={styles.linkUnderline}>{agreementParts.core}</Text>
                  {agreementParts.suffix}
                </Text>
              </Text>
            </View>
          </View>

          {__DEV__ ? (
            <OfficialCloudMobileLoginDevEndpoint
              initialApiBaseUrl={initialApiBaseUrl}
              colors={colors}
              onEndpointChange={setEffectiveUrl}
            />
          ) : null}
        </View>
      </View>

      <OfficialCloudMobileHeroSection colors={colors} />

      <OfficialCloudMobileAgreementPromptModal
        visible={pendingAgreeAction !== null && !agreementVisible}
        colors={colors}
        onClose={() => setPendingAgreeAction(null)}
        onOpenFullAgreement={() => setAgreementVisible(true)}
        onConfirmAgree={handleConfirmAgreementPrompt}
      />

      <OfficialCloudMobileAgreementModal
        visible={agreementVisible}
        apiBaseUrl={effectiveUrl}
        colors={colors}
        onClose={() => setAgreementVisible(false)}
        onVersionLoaded={setAgreementVersion}
        onAccept={(ver) => {
          if (ver) setAgreementVersion(ver)
          setAgreed(true)
          setAgreementVisible(false)
          if (pendingAgreeAction) handleConfirmAgreementPrompt()
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  outerStack: { gap: sharedTokens.spacing.md },
  loginCard: {
    borderRadius: sharedTokens.radius.lg,
    borderWidth: 1,
    padding: sharedTokens.spacing.md
  },
  formStack: { gap: sharedTokens.spacing.smPlus },
  cardLeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  resetHead: { gap: sharedTokens.spacing.xxs },
  cardHeadTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600'
  },
  codeSection: { gap: sharedTokens.spacing.xs },
  caption: { fontSize: mobileTypography.caption.fontSize, lineHeight: 18 },
  linkUnderline: { textDecorationLine: 'underline' },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.sm
  },
  actionsRowSplit: {
    justifyContent: 'space-between'
  },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: sharedTokens.spacing.sm },
  flex1: { flex: 1, minWidth: 0 },
  agreeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  }
})
