import React, { useEffect, useState } from 'react'
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native'
import { CircleAlert, Eye, EyeOff } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  extractBaiShouCloudErrorCode,
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudRecoveryKeyVerifyPayload
} from '@baishou/shared'
import {
  Button,
  Input,
  SegmentedControl,
  modalActionsStyle,
  scrollIndicatorStyle,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { officialCloudMobileKeyModalStyles as styles } from './official-cloud-mobile-key-modal.styles'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']
type VerifyPrimaryTab = 'account' | 'master'
type AccountVerifySubMode = 'password' | 'code'

export interface OfficialCloudMobileRecoveryVerifyViewProps {
  userEmail: string
  busy: boolean
  colors: ThemeColors
  onSendVerifyCode: () => Promise<{ cooldownSeconds: number; devCode?: string | null }>
  onSubmitVerify: (payload: BaiShouCloudRecoveryKeyVerifyPayload) => Promise<void>
  onClose: () => void
}

export const OfficialCloudMobileRecoveryVerifyView: React.FC<
  OfficialCloudMobileRecoveryVerifyViewProps
> = ({ userEmail, busy, colors, onSendVerifyCode, onSubmitVerify, onClose }) => {
  const { t } = useTranslation()
  const { isDark } = useNativeTheme()
  const toast = useNativeToast()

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
    const timer = setTimeout(() => setCountdown((prev) => prev - 1), 1000)
    return () => clearTimeout(timer)
  }, [countdown])

  const renderEyeSlot = (shown: boolean, onToggle: () => void) => (
    <TouchableOpacity
      onPress={onToggle}
      style={styles.eyeBtn}
      accessibilityRole="button"
      accessibilityLabel={
        shown ? t('official_cloud.pwd_hide', '隐藏密码') : t('official_cloud.pwd_show', '显示密码')
      }
    >
      {shown ? (
        <EyeOff size={18} color={colors.textSecondary} strokeWidth={2} />
      ) : (
        <Eye size={18} color={colors.textSecondary} strokeWidth={2} />
      )}
    </TouchableOpacity>
  )

  const handleSendCode = async () => {
    setFormError(null)
    if (!userEmail.trim()) {
      reportError(t('official_cloud.toast_enter_valid_email', '请填写有效的邮箱地址'))
      return
    }
    setSendingCode(true)
    try {
      const res = await onSendVerifyCode()
      setCountdown(Math.min(120, Math.max(30, res.cooldownSeconds || 60)))
      if (res.devCode) {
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
      reportError(
        normalizeBaiShouCloudClientErrorMessage(
          err,
          t('official_cloud.toast_send_code_failed', '发送验证码失败')
        )
      )
    } finally {
      setSendingCode(false)
    }
  }

  const handleSubmit = async () => {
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

    try {
      await onSubmitVerify(payload)
    } catch (err: unknown) {
      const errCode = extractBaiShouCloudErrorCode(err)
      const msg = normalizeBaiShouCloudClientErrorMessage(
        err,
        t('official_cloud.err_recovery_verify_failed', '身份验证未通过，请检查密码或验证码是否正确')
      )
      if (errCode === 'AUTH_PASSWORD_NOT_SET' || msg === 'AUTH_PASSWORD_NOT_SET') {
        reportError(
          t(
            'official_cloud.err_account_password_not_set',
            '当前账号尚未设置登录密码，已为你切换至邮箱验证码验证'
          )
        )
        setAccountSubMode('code')
        return
      }
      reportError(msg)
    }
  }

  if (busy) {
    return (
      <View style={styles.busyContainer} testID="official-cloud-key-busy-view">
        <View style={[styles.busySpinnerRing, { backgroundColor: colors.primaryLight }]}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
        <Text style={[styles.busyTitle, { color: colors.textPrimary }]}>
          {t('official_cloud.recovery_verifying_title', '正在验证身份…')}
        </Text>
        <Text style={[styles.busyDesc, { color: colors.textSecondary }]}>
          {t('official_cloud.recovery_verifying_desc', '正在安全核验你的身份凭证，请稍候。')}
        </Text>
      </View>
    )
  }

  return (
    <>
      <ScrollView
        style={styles.modalScroll}
        contentContainerStyle={styles.modalScrollContent}
        showsVerticalScrollIndicator
        indicatorStyle={scrollIndicatorStyle(isDark)}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
      >
        <View
          style={[
            styles.clarifyBox,
            { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
          ]}
        >
          <Text style={[styles.caption, { color: colors.textSecondary }]}>
            {t(
              'official_cloud.recovery_verify_intro',
              '为防止旁人在已解锁设备上查看应急恢复码，请先验证账号身份或云同步加密密码。'
            )}
          </Text>
        </View>

        <SegmentedControl<VerifyPrimaryTab>
          value={primaryTab}
          onChange={(nextTab) => {
            setPrimaryTab(nextTab)
            setFormError(null)
          }}
          size="small"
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
          <View
            testID="official-cloud-mobile-recovery-verify-error"
            accessibilityRole="alert"
            style={[
              localStyles.errorBanner,
              { backgroundColor: colors.errorContainer, borderColor: colors.error }
            ]}
          >
            <CircleAlert
              size={16}
              color={colors.onErrorContainer ?? colors.error}
              strokeWidth={2}
              style={localStyles.errorIcon}
            />
            <Text
              style={[localStyles.errorText, { color: colors.onErrorContainer ?? colors.error }]}
            >
              {formError}
            </Text>
          </View>
        ) : null}

        {primaryTab === 'account' ? (
          accountSubMode === 'password' ? (
            <View style={styles.pwdWithForgotGroup}>
              <Input
                value={accountPwd}
                onChangeText={(text) => {
                  setAccountPwd(text)
                  setFormError(null)
                }}
                placeholder={t(
                  'official_cloud.recovery_verify_account_pwd_placeholder',
                  '输入白守云账号登录密码'
                )}
                secureTextEntry={!showAccountPwd}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={() => !busy && void handleSubmit()}
                rightSlot={renderEyeSlot(showAccountPwd, () => setShowAccountPwd((v) => !v))}
              />
              <TouchableOpacity
                onPress={() => {
                  setAccountSubMode('code')
                  setFormError(null)
                }}
                style={styles.forgotLinkBtn}
                accessibilityRole="button"
              >
                <Text style={[styles.forgotLinkText, { color: colors.primary }]}>
                  {t(
                    'official_cloud.recovery_verify_switch_to_code',
                    '忘记登录密码或未设置？改用邮箱验证码验证'
                  )}
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={localStyles.codeGroup}>
              <Text style={[styles.caption, { color: colors.textSecondary }]}>
                {t(
                  'official_cloud.recovery_verify_code_hint',
                  '我们将向当前绑定邮箱 {{email}} 发送 6 位身份核验验证码：',
                  { email: userEmail || '-' }
                )}
              </Text>
              <View style={localStyles.inlineRow}>
                <View style={localStyles.flex1}>
                  <Input
                    value={emailCode}
                    onChangeText={(text) => {
                      setEmailCode(text.replace(/\D/g, '').slice(0, 6))
                      setFormError(null)
                    }}
                    placeholder={t('official_cloud.label_code', '6 位邮箱验证码')}
                    keyboardType="number-pad"
                    maxLength={6}
                    returnKeyType="done"
                    onSubmitEditing={() => !busy && void handleSubmit()}
                  />
                </View>
                <Button
                  variant="outline"
                  size="md"
                  onPress={() => void handleSendCode()}
                  isLoading={sendingCode}
                  isDisabled={sendingCode || countdown > 0 || !userEmail.trim()}
                >
                  {countdown > 0
                    ? t('official_cloud.btn_resend_countdown', '{{seconds}}s 后重发', {
                        seconds: countdown
                      })
                    : t('official_cloud.btn_send_code', '发送验证码')}
                </Button>
              </View>
              <TouchableOpacity
                onPress={() => {
                  setAccountSubMode('password')
                  setFormError(null)
                }}
                style={styles.forgotLinkBtn}
                accessibilityRole="button"
              >
                <Text style={[styles.forgotLinkText, { color: colors.primary }]}>
                  {t('official_cloud.recovery_verify_switch_to_pwd', '改用账号登录密码验证')}
                </Text>
              </TouchableOpacity>
            </View>
          )
        ) : (
          <View style={localStyles.codeGroup}>
            <Input
              value={masterPwd}
              onChangeText={(text) => {
                setMasterPwd(text)
                setFormError(null)
              }}
              placeholder={t(
                'official_cloud.recovery_verify_master_pwd_placeholder',
                '输入云同步加密密码（支持离线校验）'
              )}
              secureTextEntry={!showMasterPwd}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => !busy && void handleSubmit()}
              rightSlot={renderEyeSlot(showMasterPwd, () => setShowMasterPwd((v) => !v))}
            />
            <Text style={[styles.caption, { color: colors.textSecondary }]}>
              {t(
                'official_cloud.recovery_verify_master_offline_hint',
                '支持断网离线在本机直接核验；若忘记加密密码，请切换左侧使用「账号身份验证」。'
              )}
            </Text>
          </View>
        )}
      </ScrollView>
      <View style={modalActionsStyle}>
        <Button variant="outline" size="md" onPress={onClose} isDisabled={busy}>
          {t('common.cancel', '取消')}
        </Button>
        <Button
          variant="primary"
          size="md"
          onPress={() => void handleSubmit()}
          isLoading={busy}
          isDisabled={busy}
        >
          {t('official_cloud.btn_confirm_verify_recovery', '验证并查看恢复码')}
        </Button>
      </View>
    </>
  )
}

const localStyles = StyleSheet.create({
  codeGroup: {
    gap: sharedTokens.spacing.xs
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  flex1: {
    flex: 1,
    minWidth: 0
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
