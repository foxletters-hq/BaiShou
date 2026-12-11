import React, { useEffect, useState } from 'react'
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { CircleAlert, Eye, EyeOff } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  extractBaiShouCloudErrorCode,
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudSessionStateDto,
  type BaiShouCloudUpdateAccountPasswordInput
} from '@baishou/shared'
import {
  Button,
  Input,
  Modal,
  SegmentedControl,
  modalActionsStyle,
  scrollIndicatorStyle,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { mobileBaiShouCloudSessionStore } from '../../services/mobile-baishou-cloud-session.store'
import { useOfficialCloudModalMaxHeight } from './official-cloud-modal-layout.util'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']
type UpdatePwdMode = 'current_password' | 'code'

export interface OfficialCloudMobileAccountPasswordModalProps {
  visible: boolean
  userEmail: string
  hasPassword: boolean
  apiBaseUrl: string
  colors: ThemeColors
  onClose: () => void
  onUpdated: (nextSession: BaiShouCloudSessionStateDto) => void
}

export const OfficialCloudMobileAccountPasswordModal: React.FC<
  OfficialCloudMobileAccountPasswordModalProps
> = ({ visible, userEmail, hasPassword, apiBaseUrl, colors, onClose, onUpdated }) => {
  const { t } = useTranslation()
  const { isDark } = useNativeTheme()
  const modalMaxHeight = useOfficialCloudModalMaxHeight()
  const toast = useNativeToast()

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
    if (!visible) return
    setMode(hasPassword ? 'current_password' : 'code')
    setCurrentPassword('')
    setCode('')
    setNewPassword('')
    setConfirmPassword('')
    setShowCurrent(false)
    setShowNew(false)
    setShowConfirm(false)
    setFormError(null)
  }, [visible, hasPassword])

  useEffect(() => {
    if (countdown <= 0) return
    const timer = setTimeout(() => setCountdown((prev) => prev - 1), 1000)
    return () => clearTimeout(timer)
  }, [countdown])

  const effectiveMode: UpdatePwdMode = hasPassword ? mode : 'code'

  const renderEyeSlot = (shown: boolean, onToggle: () => void) => (
    <TouchableOpacity
      onPress={onToggle}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityRole="button"
      accessibilityLabel={
        shown
          ? t('official_cloud.hide_password', '隐藏密码')
          : t('official_cloud.show_password', '查看密码')
      }
    >
      {shown ? (
        <EyeOff size={18} color={colors.textSecondary} />
      ) : (
        <Eye size={18} color={colors.textSecondary} />
      )}
    </TouchableOpacity>
  )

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
      const client = mobileBaiShouCloudSessionStore.createApiClient(apiBaseUrl)
      const res = await client.sendCode(cleanEmail, 'reset_password')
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
      const client = mobileBaiShouCloudSessionStore.createApiClient(apiBaseUrl)
      await client.updateAccountPassword(payload)
      const nextSession = await mobileBaiShouCloudSessionStore.updateCachedUser({
        hasPassword: true
      })
      toast.showSuccess(
        hasPassword
          ? t('official_cloud.toast_login_pwd_changed_success', '账号登录密码已更新')
          : t('official_cloud.toast_login_pwd_set_success', '账号登录密码已设置成功')
      )
      onClose()
      onUpdated(nextSession)
    } catch (err: unknown) {
      const errCode = extractBaiShouCloudErrorCode(err)
      const msg = normalizeBaiShouCloudClientErrorMessage(
        err,
        t('official_cloud.toast_login_pwd_update_failed', '更新登录密码失败，请检查输入信息后重试')
      )
      if (errCode === 'AUTH_PASSWORD_NOT_SET' || msg === 'AUTH_PASSWORD_NOT_SET') {
        reportError(
          t(
            'official_cloud.err_account_password_not_set',
            '当前账号尚未设置登录密码，已为你切换至邮箱验证码验证'
          )
        )
        setMode('code')
        return
      }
      reportError(msg)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      visible={visible}
      title={
        hasPassword
          ? t('official_cloud.login_pwd_modal_title_change', '修改账号登录密码')
          : t('official_cloud.login_pwd_modal_title_set', '设置账号登录密码')
      }
      contentMaxHeight={modalMaxHeight}
      onClose={() => !submitting && onClose()}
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
            {hasPassword
              ? t(
                  'official_cloud.login_pwd_change_intro',
                  '此处修改的是白守云账号登录密码（不影响你的云同步加密密码与云端日记）；修改后其他已登录设备将自动下线以保障安全。'
                )
              : t(
                  'official_cloud.login_pwd_set_intro',
                  '当前账号尚未设置登录密码。验证绑定邮箱后即可设置，后续可直接通过邮箱与密码登录，也可用于查看应急恢复码时的身份核验。'
                )}
          </Text>

          {hasPassword ? (
            <SegmentedControl<UpdatePwdMode>
              value={mode}
              onChange={(nextMode) => {
                setMode(nextMode)
                setFormError(null)
              }}
              size="small"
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
            <View
              testID="official-cloud-mobile-account-password-error"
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
              <Text style={[styles.errorText, { color: colors.onErrorContainer ?? colors.error }]}>
                {formError}
              </Text>
            </View>
          ) : null}

          {effectiveMode === 'current_password' ? (
            <Input
              value={currentPassword}
              onChangeText={(text) => {
                setCurrentPassword(text)
                setFormError(null)
              }}
              placeholder={t(
                'official_cloud.login_pwd_current_placeholder',
                '输入当前账号登录密码'
              )}
              secureTextEntry={!showCurrent}
              autoCapitalize="none"
              autoCorrect={false}
              rightSlot={renderEyeSlot(showCurrent, () => setShowCurrent((v) => !v))}
            />
          ) : (
            <View style={styles.codeGroup}>
              <Text style={[styles.caption, { color: colors.textSecondary }]}>
                {t(
                  'official_cloud.login_pwd_code_hint',
                  '我们将向当前绑定邮箱 {{email}} 发送 6 位验证码：',
                  { email: userEmail || '-' }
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
                  onPress={() => void handleSendCode()}
                  isLoading={sendingCode}
                  isDisabled={sendingCode || countdown > 0 || submitting || !userEmail.trim()}
                >
                  {countdown > 0
                    ? t('official_cloud.btn_resend_countdown', '{{seconds}}s 后重发', {
                        seconds: countdown
                      })
                    : t('official_cloud.btn_send_code', '发送验证码')}
                </Button>
              </View>
            </View>
          )}

          <Input
            value={newPassword}
            onChangeText={(text) => {
              setNewPassword(text)
              setFormError(null)
            }}
            placeholder={t(
              'official_cloud.mobile_placeholder_new_password',
              '设置新密码（至少 8 位）'
            )}
            secureTextEntry={!showNew}
            autoCapitalize="none"
            autoCorrect={false}
            rightSlot={renderEyeSlot(showNew, () => setShowNew((v) => !v))}
          />

          <Input
            value={confirmPassword}
            onChangeText={(text) => {
              setConfirmPassword(text)
              setFormError(null)
            }}
            placeholder={t(
              'official_cloud.placeholder_confirm_new_password',
              '再次输入新密码以确认'
            )}
            secureTextEntry={!showConfirm}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={() => !submitting && void handleSubmit()}
            rightSlot={renderEyeSlot(showConfirm, () => setShowConfirm((v) => !v))}
          />
        </ScrollView>

        <View style={modalActionsStyle}>
          <Button variant="outline" size="md" onPress={onClose} isDisabled={submitting}>
            {t('common.cancel', '取消')}
          </Button>
          <Button
            variant="primary"
            size="md"
            onPress={() => void handleSubmit()}
            isLoading={submitting}
            isDisabled={submitting}
          >
            {submitting
              ? t('official_cloud.btn_submitting', '正在处理…')
              : hasPassword
                ? t('official_cloud.btn_confirm_change_login_pwd', '确认修改登录密码')
                : t('official_cloud.btn_confirm_set_login_pwd', '确认设置登录密码')}
          </Button>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  modalStack: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  modalScroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  modalScrollContent: {
    gap: sharedTokens.spacing.smPlus,
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xs
  },
  bodyText: { fontSize: mobileTypography.secondary.fontSize, lineHeight: 20 },
  caption: { fontSize: mobileTypography.caption.fontSize, lineHeight: 18 },
  codeGroup: { gap: sharedTokens.spacing.xs },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  flex1: { flex: 1, minWidth: 0 },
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
