import React, { useState } from 'react'
import { Keyboard, StyleSheet, Text, View } from 'react-native'
import { KeyRound, ShieldCheck } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  BaiShouCloudApiError,
  createMasterKeyEnvelope,
  normalizeBaiShouCloudClientErrorMessage,
  reencryptEnvelopeWithNewMasterPassword,
  unlockEnvelopeWithMasterPassword,
  unlockEnvelopeWithRecoveryKey,
  type BaiShouCloudKeyEnvelopeDto,
  type BaiShouCloudRecoveryKeyVerifyPayload,
  type BaiShouCloudSessionStateDto
} from '@baishou/shared'
import {
  Button,
  SettingsHelpIconButton,
  useNativeToast,
  type useNativeTheme
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { mobileBaiShouCloudSessionStore } from '../../services/mobile-baishou-cloud-session.store'
import { OfficialCloudMobileE2eeHelpModal } from './OfficialCloudMobileHelpModals'
import { OfficialCloudMobileKeyModal, type KeyModalMode } from './OfficialCloudMobileKeyModal'
import { verifyAndReadMobileRecoveryKey } from './official-cloud-mobile-recovery-verify.helper'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileKeyCardProps {
  session: BaiShouCloudSessionStateDto
  envelope: BaiShouCloudKeyEnvelopeDto | null
  colors: ThemeColors
  onKeyChanged: () => void
}

export const OfficialCloudMobileKeyCard: React.FC<OfficialCloudMobileKeyCardProps> = ({
  session,
  envelope,
  colors,
  onKeyChanged
}) => {
  const { t } = useTranslation()
  const toast = useNativeToast()

  const [modalVisible, setModalVisible] = useState(false)
  const [helpModalVisible, setHelpModalVisible] = useState(false)
  const [modalMode, setModalMode] = useState<KeyModalMode>('setup')
  const [recoveryOrigin, setRecoveryOrigin] = useState<'generated' | 'view'>('generated')
  const [unlockTab, setUnlockTab] = useState<'password' | 'recovery'>('password')
  const [changeAuthTab, setChangeAuthTab] = useState<'password' | 'recovery'>('password')
  const [currentMasterPwd, setCurrentMasterPwd] = useState('')
  const [masterPwd, setMasterPwd] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [recoveryInput, setRecoveryInput] = useState('')
  const [generatedRecovery, setGeneratedRecovery] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const unlocked = session.unlocked
  const hasRemoteEnvelope = Boolean(envelope || session.user?.hasE2eeMasterKey)

  const openModal = (
    nextMode: KeyModalMode,
    recoveryVal: string | null = null,
    origin: 'generated' | 'view' = 'generated',
    initialChangeTab: 'password' | 'recovery' = 'password'
  ) => {
    setModalMode(nextMode)
    setRecoveryOrigin(origin)
    setChangeAuthTab(initialChangeTab)
    setGeneratedRecovery(recoveryVal)
    setCurrentMasterPwd('')
    setMasterPwd('')
    setConfirmPwd('')
    setRecoveryInput('')
    setModalVisible(true)
  }

  const yieldUiFrame = () =>
    new Promise<void>((resolve) => {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => resolve())
      } else {
        resolve()
      }
    })

  const handleSetupOrChange = async () => {
    if (modalMode === 'change') {
      if (changeAuthTab === 'password' && !currentMasterPwd.trim()) {
        toast.showError(
          t('official_cloud.toast_enter_current_pwd', '请输入原云同步加密密码后再修改')
        )
        return
      }
      if (changeAuthTab === 'recovery' && !recoveryInput.trim()) {
        toast.showError(t('official_cloud.toast_enter_recovery_key', '请输入 64 位应急恢复码'))
        return
      }
    }
    if (masterPwd.length < 8) {
      toast.showError(t('official_cloud.toast_master_pwd_min', '云同步加密密码至少需要 8 位字符'))
      return
    }
    if (masterPwd !== confirmPwd) {
      toast.showError(
        t('official_cloud.toast_master_pwd_mismatch', '两次输入的云同步加密密码不一致')
      )
      return
    }
    Keyboard.dismiss()
    setBusy(true)
    await yieldUiFrame()
    try {
      const client = mobileBaiShouCloudSessionStore.createApiClient(session.apiBaseUrl)
      if (modalMode === 'change') {
        const { envelope: remoteEnvelope } = await client.getKeyEnvelope()
        const targetEnvelope = remoteEnvelope ?? envelope
        if (!targetEnvelope) {
          toast.showError(
            t('official_cloud.err_unlock_before_change', '未找到云端密钥配置，请刷新页面后重试')
          )
          return
        }
        const verified =
          changeAuthTab === 'recovery'
            ? unlockEnvelopeWithRecoveryKey(targetEnvelope, recoveryInput)
            : await unlockEnvelopeWithMasterPassword(targetEnvelope, currentMasterPwd)
        const rotated = await reencryptEnvelopeWithNewMasterPassword({
          envelope: targetEnvelope,
          dekHex: verified.dekHex,
          newMasterPassword: masterPwd
        })
        let savedEnvelope: BaiShouCloudKeyEnvelopeDto | null = null
        try {
          savedEnvelope = (await client.upsertKeyEnvelope(rotated.request)).envelope
        } catch (err) {
          if (err instanceof BaiShouCloudApiError && err.status === 409) {
            const { envelope: latest } = await client.getKeyEnvelope()
            if (!latest) throw err
            const retried = await reencryptEnvelopeWithNewMasterPassword({
              envelope: latest,
              dekHex: verified.dekHex,
              newMasterPassword: masterPwd
            })
            savedEnvelope = (await client.upsertKeyEnvelope(retried.request)).envelope
          } else {
            throw err
          }
        }
        await mobileBaiShouCloudSessionStore.setDekHex(rotated.dekHex)
        if (savedEnvelope) {
          await mobileBaiShouCloudSessionStore.setCachedKeyEnvelope(savedEnvelope)
        }
        setGeneratedRecovery(rotated.recoveryKey)
        setRecoveryOrigin('generated')
        toast.showSuccess(
          t(
            'official_cloud.toast_key_changed',
            '云同步加密密码已更新，云端加密日记无需重传，原应急恢复码继续有效'
          )
        )
      } else {
        const created = await createMasterKeyEnvelope({
          masterPassword: masterPwd,
          ...(envelope ? { expectedKeyVersion: envelope.keyVersion } : {})
        })
        const saved = await client.upsertKeyEnvelope(created.request)
        await mobileBaiShouCloudSessionStore.setDekHex(created.dekHex)
        await mobileBaiShouCloudSessionStore.setCachedKeyEnvelope(saved.envelope)
        setGeneratedRecovery(created.recoveryKey)
        setRecoveryOrigin('generated')
        toast.showSuccess(
          t('official_cloud.toast_key_setup_done', '云同步加密密码已启用，请务必保存好应急恢复码')
        )
      }
      setModalMode('recovery')
      setCurrentMasterPwd('')
      setMasterPwd('')
      setConfirmPwd('')
      setRecoveryInput('')
      onKeyChanged()
    } catch (err: unknown) {
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      toast.showError(
        msg ||
          t(
            'official_cloud.toast_key_failed',
            '验证未通过，请检查云同步加密密码或应急恢复码是否正确'
          )
      )
    } finally {
      setBusy(false)
    }
  }

  const handleUnlock = async () => {
    Keyboard.dismiss()
    setBusy(true)
    await yieldUiFrame()
    try {
      const client = mobileBaiShouCloudSessionStore.createApiClient(session.apiBaseUrl)
      const targetEnvelope = envelope ?? (await client.getKeyEnvelope()).envelope
      let dekHex: string
      if (unlockTab === 'password') {
        if (!targetEnvelope) {
          toast.showError(
            t('official_cloud.err_unlock_before_change', '未找到云端密钥配置，请刷新页面后重试')
          )
          return
        }
        dekHex = (await unlockEnvelopeWithMasterPassword(targetEnvelope, masterPwd)).dekHex
      } else {
        dekHex = unlockEnvelopeWithRecoveryKey(targetEnvelope, recoveryInput).dekHex
      }
      await mobileBaiShouCloudSessionStore.setDekHex(dekHex)
      if (targetEnvelope) {
        await mobileBaiShouCloudSessionStore.setCachedKeyEnvelope(targetEnvelope)
      }
      setMasterPwd('')
      setRecoveryInput('')
      setModalVisible(false)
      toast.showSuccess(t('official_cloud.toast_key_unlocked', '本机云同步加密保护已成功解锁'))
      onKeyChanged()
    } catch (err: unknown) {
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      toast.showError(
        msg ||
          t(
            'official_cloud.toast_key_failed',
            '验证未通过，请检查云同步加密密码或应急恢复码是否正确'
          )
      )
    } finally {
      setBusy(false)
    }
  }

  const handleShowRecovery = () => {
    const curDek = mobileBaiShouCloudSessionStore.peekCached().dekHex
    if (curDek && curDek.length === 64) {
      openModal('recovery', null, 'view')
      return
    }
    toast.showError(
      t(
        'official_cloud.err_unlock_before_recovery',
        '当前设备尚未验证云同步加密密码，无法读取应急恢复码'
      )
    )
  }

  const handleSendRecoveryVerifyCode = async () => {
    const email = (session.user?.email ?? '').trim()
    const client = mobileBaiShouCloudSessionStore.createApiClient(session.apiBaseUrl)
    return client.sendCode(email, 'verify_identity')
  }

  const handleVerifyRecovery = async (payload: BaiShouCloudRecoveryKeyVerifyPayload) => {
    Keyboard.dismiss()
    setBusy(true)
    await yieldUiFrame()
    try {
      const curDek = mobileBaiShouCloudSessionStore.peekCached().dekHex
      const recoveryKey = await verifyAndReadMobileRecoveryKey({
        dekHex: curDek,
        payload,
        inMemoryEnvelope: envelope,
        getCachedEnvelope: () => mobileBaiShouCloudSessionStore.getCachedKeyEnvelope(),
        setCachedEnvelope: (env) => mobileBaiShouCloudSessionStore.setCachedKeyEnvelope(env),
        createApiClient: () => mobileBaiShouCloudSessionStore.createApiClient(session.apiBaseUrl),
        t
      })
      setGeneratedRecovery(recoveryKey)
    } finally {
      setBusy(false)
    }
  }

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: unlocked ? colors.bgSurface : colors.primaryLight,
          borderColor: unlocked ? colors.borderSubtle : colors.primary
        }
      ]}
    >
      <View style={styles.row}>
        <View
          style={[
            styles.iconBadge,
            { backgroundColor: unlocked ? colors.primaryLight : colors.bgSurface }
          ]}
        >
          {unlocked ? (
            <ShieldCheck size={18} color={colors.primary} strokeWidth={2.2} />
          ) : (
            <KeyRound size={18} color={colors.primary} strokeWidth={2.2} />
          )}
        </View>
        <View style={styles.titleRow}>
          <Text style={[styles.keyTitle, { color: colors.textPrimary }]}>
            {unlocked
              ? t('official_cloud.e2ee_ready_badge', '端到端加密保护已就绪')
              : hasRemoteEnvelope
                ? t(
                    'official_cloud.e2ee_unlock_title',
                    '新设备验证：请输入「云同步加密密码」解锁本机'
                  )
                : t(
                    'official_cloud.e2ee_setup_title',
                    '开启前一步：请设置独立的「云同步加密密码」'
                  )}
          </Text>
          <SettingsHelpIconButton
            accessibilityLabel={t('official_cloud.e2ee_help_aria', '查看端到端加密保护说明')}
            onPress={() => setHelpModalVisible(true)}
          />
        </View>
      </View>

      {!unlocked ? (
        <Text style={[styles.caption, { color: colors.textSecondary }]}>
          {hasRemoteEnvelope
            ? t(
                'official_cloud.e2ee_unlock_short_hint',
                '请输入云同步加密密码或 64 位应急恢复码验证本机。'
              )
            : t(
                'official_cloud.e2ee_setup_short_hint',
                '首次开启请设置独立的云同步加密密码，完成后即可启用自动同步。'
              )}
        </Text>
      ) : null}

      {unlocked ? (
        <View key="key-actions-unlocked" style={styles.equalBtnRow}>
          <Button variant="outline" size="md" onPress={handleShowRecovery} style={styles.flex1}>
            {t('official_cloud.btn_view_recovery_key', '查看应急恢复码')}
          </Button>
          <Button
            variant="outline"
            size="md"
            onPress={() => openModal('change')}
            style={styles.flex1}
          >
            {t('official_cloud.btn_change_master_pwd', '修改加密密码')}
          </Button>
        </View>
      ) : (
        <View key="key-actions-locked" style={styles.btnWrapRow}>
          <Button
            variant="primary"
            size="md"
            onPress={() => openModal(hasRemoteEnvelope ? 'unlock' : 'setup')}
          >
            {hasRemoteEnvelope
              ? t('official_cloud.btn_unlock_e2ee', '输入加密密码解锁')
              : t('official_cloud.btn_setup_e2ee', '设置云同步加密密码')}
          </Button>
        </View>
      )}

      <OfficialCloudMobileE2eeHelpModal
        visible={helpModalVisible}
        onClose={() => setHelpModalVisible(false)}
      />

      <OfficialCloudMobileKeyModal
        visible={modalVisible}
        mode={modalMode}
        userEmail={session.user?.email ?? ''}
        recoveryOrigin={recoveryOrigin}
        unlockTab={unlockTab}
        changeAuthTab={changeAuthTab}
        currentMasterPwd={currentMasterPwd}
        masterPwd={masterPwd}
        confirmPwd={confirmPwd}
        recoveryInput={recoveryInput}
        generatedRecovery={generatedRecovery}
        busy={busy}
        colors={colors}
        onChangeUnlockTab={setUnlockTab}
        onChangeChangeAuthTab={setChangeAuthTab}
        onChangeCurrentMasterPwd={setCurrentMasterPwd}
        onChangeMasterPwd={setMasterPwd}
        onChangeConfirmPwd={setConfirmPwd}
        onChangeRecoveryInput={setRecoveryInput}
        onJumpToResetByRecovery={() => openModal('change', null, 'generated', 'recovery')}
        onSendRecoveryVerifyCode={handleSendRecoveryVerifyCode}
        onSubmitRecoveryVerify={handleVerifyRecovery}
        onClose={() => {
          setModalVisible(false)
          setGeneratedRecovery(null)
        }}
        onSubmitSetupOrChange={() => void handleSetupOrChange()}
        onSubmitUnlock={() => void handleUnlock()}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
    flexBasis: 0,
    flexShrink: 1,
    minWidth: 0
  },
  card: {
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1,
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.smPlus
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  titleRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center'
  },
  keyTitle: {
    flexShrink: 1,
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  caption: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  equalBtnRow: {
    flexDirection: 'row',
    gap: sharedTokens.spacing.sm
  },
  btnWrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: sharedTokens.spacing.sm
  }
})
