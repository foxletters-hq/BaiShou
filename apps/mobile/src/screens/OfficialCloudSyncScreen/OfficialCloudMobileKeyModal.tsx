import React, { useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Keyboard,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
  type TextInput
} from 'react-native'
import { Copy, Eye, EyeOff } from 'lucide-react-native'
import * as Clipboard from 'expo-clipboard'
import { useTranslation } from 'react-i18next'
import type { BaiShouCloudRecoveryKeyVerifyPayload } from '@baishou/shared'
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
import {
  OfficialCloudMobileRecoveryUsageGuide,
  OfficialCloudMobileSetupGuideList
} from './OfficialCloudMobileKeyGuideBlocks'
import { OfficialCloudMobileRecoveryVerifyView } from './OfficialCloudMobileRecoveryVerifyView'
import { officialCloudMobileKeyModalStyles as styles } from './official-cloud-mobile-key-modal.styles'
import { useOfficialCloudModalMaxHeight } from './official-cloud-modal-layout.util'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']
export type KeyModalMode = 'setup' | 'unlock' | 'change' | 'recovery'

export interface OfficialCloudMobileKeyModalProps {
  visible: boolean
  mode: KeyModalMode
  userEmail?: string
  recoveryOrigin?: 'generated' | 'view'
  unlockTab: 'password' | 'recovery'
  changeAuthTab: 'password' | 'recovery'
  currentMasterPwd: string
  masterPwd: string
  confirmPwd: string
  recoveryInput: string
  generatedRecovery: string | null
  busy: boolean
  colors: ThemeColors
  onChangeUnlockTab: (tab: 'password' | 'recovery') => void
  onChangeChangeAuthTab: (tab: 'password' | 'recovery') => void
  onChangeCurrentMasterPwd: (val: string) => void
  onChangeMasterPwd: (val: string) => void
  onChangeConfirmPwd: (val: string) => void
  onChangeRecoveryInput: (val: string) => void
  onJumpToResetByRecovery?: () => void
  onSendRecoveryVerifyCode?: () => Promise<{ cooldownSeconds: number; devCode?: string | null }>
  onSubmitRecoveryVerify?: (payload: BaiShouCloudRecoveryKeyVerifyPayload) => Promise<void>
  onClose: () => void
  onSubmitSetupOrChange: () => void
  onSubmitUnlock: () => void
}

export const OfficialCloudMobileKeyModal: React.FC<OfficialCloudMobileKeyModalProps> = ({
  visible,
  mode,
  userEmail = '',
  recoveryOrigin = 'generated',
  unlockTab,
  changeAuthTab,
  currentMasterPwd,
  masterPwd,
  confirmPwd,
  recoveryInput,
  generatedRecovery,
  busy,
  colors,
  onChangeUnlockTab,
  onChangeChangeAuthTab,
  onChangeCurrentMasterPwd,
  onChangeMasterPwd,
  onChangeConfirmPwd,
  onChangeRecoveryInput,
  onJumpToResetByRecovery,
  onSendRecoveryVerifyCode,
  onSubmitRecoveryVerify,
  onClose,
  onSubmitSetupOrChange,
  onSubmitUnlock
}) => {
  const { t } = useTranslation()
  const { isDark } = useNativeTheme()
  const modalMaxHeight = useOfficialCloudModalMaxHeight()
  const toast = useNativeToast()

  const [showCurrentPwd, setShowCurrentPwd] = useState(false)
  const [showMasterPwd, setShowMasterPwd] = useState(false)
  const [showConfirmPwd, setShowConfirmPwd] = useState(false)
  const setupScrollRef = useRef<ScrollView>(null)
  const masterPwdInputRef = useRef<TextInput>(null)
  const confirmPwdInputRef = useRef<TextInput>(null)

  const scrollSetupInputsIntoView = () => {
    setupScrollRef.current?.scrollToEnd({ animated: true })
  }

  useEffect(() => {
    if (!visible) {
      setShowCurrentPwd(false)
      setShowMasterPwd(false)
      setShowConfirmPwd(false)
    }
  }, [visible, mode])

  useEffect(() => {
    if (!visible || (mode !== 'setup' && mode !== 'change')) return
    const sub = Keyboard.addListener('keyboardDidShow', () => {
      setupScrollRef.current?.scrollToEnd({ animated: true })
    })
    return () => sub.remove()
  }, [visible, mode])

  const handleCopyRecovery = async (val: string) => {
    try {
      await Clipboard.setStringAsync(val)
      toast.showSuccess(t('official_cloud.toast_recovery_copied', '应急恢复码已复制到剪贴板'))
    } catch {
      toast.showError(t('common.copy_failed', '复制失败，请手动复制'))
    }
  }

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

  const isRecoveryVerifyStage = mode === 'recovery' && !generatedRecovery

  const modalTitle =
    mode === 'recovery'
      ? !generatedRecovery
        ? t('official_cloud.key_modal_title_recovery_verify', '验证身份以查看「应急恢复码」')
        : recoveryOrigin === 'view'
          ? t('official_cloud.key_modal_title_recovery_view', '查看「应急恢复码」与使用说明')
          : t('official_cloud.key_modal_title_recovery', '请妥善保存「应急恢复码」')
      : mode === 'change'
        ? t('official_cloud.key_modal_title_change', '修改「云同步加密密码」')
        : mode === 'unlock'
          ? t('official_cloud.key_modal_title_unlock', '输入「云同步加密密码」解锁本机')
          : t('official_cloud.key_modal_title_setup', '设置「云同步加密密码」')

  const busyTitle =
    mode === 'change'
      ? t('official_cloud.key_updating_title', '正在应用最新的加密密码…')
      : mode === 'unlock'
        ? t('official_cloud.key_unlocking_title', '正在验证加密密码…')
        : t('official_cloud.key_setting_up_title', '正在启用云端端到端加密…')

  const busyDesc =
    mode === 'change'
      ? t(
          'official_cloud.key_updating_desc',
          '正在安全校验并更新云端加密配置，请稍候，切勿关闭应用。'
        )
      : mode === 'unlock'
        ? t('official_cloud.key_unlocking_desc', '正在校验密码并解锁本机云同步加密通道，请稍候。')
        : t(
            'official_cloud.key_setting_up_desc',
            '正在本机生成专属密钥并同步云端加密配置，请稍候。'
          )

  return (
    <Modal
      visible={visible}
      title={busy && (!generatedRecovery || mode !== 'recovery') ? undefined : modalTitle}
      contentMaxHeight={modalMaxHeight}
      avoidKeyboard={(mode !== 'recovery' || isRecoveryVerifyStage) && !busy}
      onClose={() => !busy && onClose()}
    >
      {isRecoveryVerifyStage && onSendRecoveryVerifyCode && onSubmitRecoveryVerify ? (
        <OfficialCloudMobileRecoveryVerifyView
          userEmail={userEmail}
          busy={busy}
          colors={colors}
          onSendVerifyCode={onSendRecoveryVerifyCode}
          onSubmitVerify={onSubmitRecoveryVerify}
          onClose={onClose}
        />
      ) : busy && mode !== 'recovery' ? (
        <View style={styles.busyContainer} testID="official-cloud-key-busy-view">
          <View style={[styles.busySpinnerRing, { backgroundColor: colors.primaryLight }]}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
          <Text style={[styles.busyTitle, { color: colors.textPrimary }]}>{busyTitle}</Text>
          <Text style={[styles.busyDesc, { color: colors.textSecondary }]}>{busyDesc}</Text>
        </View>
      ) : mode === 'recovery' && generatedRecovery ? (
        <>
          <ScrollView
            style={styles.modalScroll}
            contentContainerStyle={styles.modalScrollContent}
            showsVerticalScrollIndicator
            indicatorStyle={scrollIndicatorStyle(isDark)}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            <Text style={[styles.caption, { color: colors.textSecondary }]}>
              {t(
                'official_cloud.recovery_warning',
                '这是你在遗忘「云同步加密密码」时找回云端日记的唯一备用钥匙！正因白守官方不保存你的密码、无法通过邮箱代为重置，请立即复制并保存到备忘录、密码管理器或离线文档中。'
              )}
            </Text>
            <Text
              style={[
                styles.codeText,
                {
                  color: colors.textPrimary,
                  backgroundColor: colors.primaryLight,
                  borderColor: colors.primary
                }
              ]}
              selectable
            >
              {generatedRecovery}
            </Text>
            <OfficialCloudMobileRecoveryUsageGuide colors={colors} />
            {recoveryOrigin === 'view' && onJumpToResetByRecovery ? (
              <View style={styles.rightActionRow}>
                <Button variant="outline" size="sm" onPress={onJumpToResetByRecovery}>
                  {t('official_cloud.btn_reset_pwd_with_recovery', '使用恢复码重设密码')}
                </Button>
              </View>
            ) : null}
          </ScrollView>
          <View style={modalActionsStyle}>
            <Button
              variant="outline"
              size="sm"
              onPress={() => void handleCopyRecovery(generatedRecovery)}
            >
              <Copy size={14} color={colors.textPrimary} strokeWidth={2} />
              {t('official_cloud.btn_copy_recovery', '一键复制恢复码')}
            </Button>
            <Button variant="primary" size="sm" onPress={onClose}>
              {t('official_cloud.btn_saved_recovery', '我已保存妥当')}
            </Button>
          </View>
        </>
      ) : mode === 'unlock' ? (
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
                { backgroundColor: colors.primaryLight, borderColor: colors.primary }
              ]}
            >
              <Text style={[styles.caption, { color: colors.textPrimary }]}>
                {t(
                  'official_cloud.key_unlock_intro',
                  '请输入你设置的「云同步加密密码」（注意：既不是手机锁屏密码，也不是白守账号登录密码，而是日记上传云端前用来加密防泄露的内容加密密码）。若已遗忘，可切换右侧使用「应急恢复码」恢复解锁。'
                )}
              </Text>
            </View>
            <SegmentedControl<'password' | 'recovery'>
              value={unlockTab}
              onChange={onChangeUnlockTab}
              size="small"
              options={[
                {
                  value: 'password',
                  label: t('official_cloud.key_tab_password', '用加密密码解锁')
                },
                {
                  value: 'recovery',
                  label: t('official_cloud.key_tab_recovery', '用应急恢复码解锁')
                }
              ]}
            />
            {unlockTab === 'password' ? (
              <Input
                value={masterPwd}
                onChangeText={onChangeMasterPwd}
                placeholder={t('official_cloud.placeholder_unlock_pwd', '输入云同步加密密码')}
                secureTextEntry={!showMasterPwd}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={() => !busy && onSubmitUnlock()}
                rightSlot={renderEyeSlot(showMasterPwd, () => setShowMasterPwd((v) => !v))}
              />
            ) : (
              <Input
                value={recoveryInput}
                onChangeText={onChangeRecoveryInput}
                placeholder={t('official_cloud.placeholder_recovery_input', '粘贴应急恢复码')}
                autoCapitalize="characters"
                returnKeyType="done"
                onSubmitEditing={() => !busy && onSubmitUnlock()}
              />
            )}
          </ScrollView>
          <View style={modalActionsStyle}>
            <Button variant="outline" size="md" onPress={onClose} isDisabled={busy}>
              {t('common.cancel', '取消')}
            </Button>
            <Button
              variant="primary"
              size="md"
              onPress={onSubmitUnlock}
              isLoading={busy}
              isDisabled={busy}
            >
              {t('official_cloud.btn_confirm_unlock_key', '立即解锁本机')}
            </Button>
          </View>
        </>
      ) : (
        <>
          <ScrollView
            ref={setupScrollRef}
            style={styles.modalScroll}
            contentContainerStyle={styles.modalScrollContent}
            showsVerticalScrollIndicator
            indicatorStyle={scrollIndicatorStyle(isDark)}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {mode === 'setup' ? (
              <OfficialCloudMobileSetupGuideList colors={colors} />
            ) : (
              <>
                <View
                  style={[
                    styles.clarifyBox,
                    { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
                  ]}
                >
                  <Text style={[styles.caption, { color: colors.textSecondary }]}>
                    {t(
                      'official_cloud.key_change_intro',
                      '可验证原「云同步加密密码」修改，或在忘记原密码时粘贴「应急恢复码」重设新密码；云端已有加密日记无需重新上传，原应急恢复码保持有效。'
                    )}
                  </Text>
                </View>
                <SegmentedControl<'password' | 'recovery'>
                  value={changeAuthTab}
                  onChange={onChangeChangeAuthTab}
                  size="small"
                  options={[
                    {
                      value: 'password',
                      label: t('official_cloud.change_tab_verify_pwd', '验证原密码修改')
                    },
                    {
                      value: 'recovery',
                      label: t('official_cloud.change_tab_use_recovery', '用应急恢复码重设')
                    }
                  ]}
                />
                {changeAuthTab === 'password' ? (
                  <View style={styles.pwdWithForgotGroup}>
                    <Input
                      value={currentMasterPwd}
                      onChangeText={onChangeCurrentMasterPwd}
                      placeholder={t(
                        'official_cloud.placeholder_current_master_pwd',
                        '输入原加密密码'
                      )}
                      secureTextEntry={!showCurrentPwd}
                      autoCapitalize="none"
                      autoCorrect={false}
                      returnKeyType="next"
                      blurOnSubmit={false}
                      onSubmitEditing={() => masterPwdInputRef.current?.focus()}
                      rightSlot={renderEyeSlot(showCurrentPwd, () => setShowCurrentPwd((v) => !v))}
                    />
                    <TouchableOpacity
                      onPress={() => onChangeChangeAuthTab('recovery')}
                      style={styles.forgotLinkBtn}
                      accessibilityRole="button"
                    >
                      <Text style={[styles.forgotLinkText, { color: colors.primary }]}>
                        {t('official_cloud.link_forgot_use_recovery', '忘记密码？用应急恢复码重设')}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <Input
                    value={recoveryInput}
                    onChangeText={onChangeRecoveryInput}
                    placeholder={t('official_cloud.placeholder_recovery_input', '粘贴应急恢复码')}
                    autoCapitalize="characters"
                    returnKeyType="next"
                    blurOnSubmit={false}
                    onSubmitEditing={() => masterPwdInputRef.current?.focus()}
                  />
                )}
              </>
            )}
            <Input
              ref={masterPwdInputRef}
              value={masterPwd}
              onChangeText={onChangeMasterPwd}
              placeholder={
                mode === 'change'
                  ? t('official_cloud.placeholder_new_master_pwd', '新加密密码（至少 8 位）')
                  : t('official_cloud.placeholder_master_pwd', '设置加密密码（至少 8 位）')
              }
              secureTextEntry={!showMasterPwd}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="next"
              blurOnSubmit={false}
              onFocus={scrollSetupInputsIntoView}
              onSubmitEditing={() => {
                confirmPwdInputRef.current?.focus()
                scrollSetupInputsIntoView()
              }}
              rightSlot={renderEyeSlot(showMasterPwd, () => setShowMasterPwd((v) => !v))}
            />
            <Input
              ref={confirmPwdInputRef}
              value={confirmPwd}
              onChangeText={onChangeConfirmPwd}
              placeholder={t('official_cloud.placeholder_confirm_master_pwd', '再次输入加密密码')}
              secureTextEntry={!showConfirmPwd}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onFocus={scrollSetupInputsIntoView}
              onSubmitEditing={() => !busy && onSubmitSetupOrChange()}
              rightSlot={renderEyeSlot(showConfirmPwd, () => setShowConfirmPwd((v) => !v))}
            />
          </ScrollView>
          <View style={modalActionsStyle}>
            <Button variant="outline" size="md" onPress={onClose} isDisabled={busy}>
              {t('common.cancel', '取消')}
            </Button>
            <Button
              variant="primary"
              size="md"
              onPress={onSubmitSetupOrChange}
              isLoading={busy}
              isDisabled={busy}
            >
              {mode === 'change'
                ? t('official_cloud.btn_confirm_change_key', '确认更新加密密码')
                : t('official_cloud.btn_confirm_setup_key', '下一步：生成应急恢复码')}
            </Button>
          </View>
        </>
      )}
    </Modal>
  )
}
