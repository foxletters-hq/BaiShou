import React, { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { normalizeBaiShouCloudClientErrorMessage } from '@baishou/shared'
import { Button, Input, Modal, SegmentedControl, useToast } from '@baishou/ui'
import { emitDesktopCloudAutoSyncTrigger } from '../../../hooks/official-cloud-sync-guard.helper'
import {
  OfficialCloudKeySetupGuide,
  OfficialCloudRecoveryKeyView
} from './OfficialCloudKeyGuideBlocks'
import styles from './OfficialCloudSync.module.css'
import modalStyles from './OfficialCloudModals.module.css'

export type OfficialCloudKeyModalMode = 'setup' | 'unlock' | 'change' | 'recovery'

export interface OfficialCloudKeyModalProps {
  mode: OfficialCloudKeyModalMode | null
  initialChangeTab?: 'password' | 'recovery'
  onSwitchToResetWithRecovery?: () => void
  onClose: () => void
  onCompleted: () => void
}

export const OfficialCloudKeyModal: React.FC<OfficialCloudKeyModalProps> = ({
  mode,
  initialChangeTab = 'password',
  onSwitchToResetWithRecovery,
  onClose,
  onCompleted
}) => {
  const { t } = useTranslation()
  const toast = useToast()
  const onCloseRef = useRef(onClose)
  const tRef = useRef(t)
  const toastRef = useRef(toast)
  onCloseRef.current = onClose
  tRef.current = t
  toastRef.current = toast

  const [unlockTab, setUnlockTab] = useState<'password' | 'recovery'>('password')
  const [changeTab, setChangeTab] = useState<'password' | 'recovery'>(initialChangeTab)
  const [currentMasterPwd, setCurrentMasterPwd] = useState('')
  const [showCurrentPwd, setShowCurrentPwd] = useState(false)
  const [masterPwd, setMasterPwd] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [showMasterPwd, setShowMasterPwd] = useState(false)
  const [showConfirmPwd, setShowConfirmPwd] = useState(false)
  const [recoveryInput, setRecoveryInput] = useState('')
  const [generatedRecovery, setGeneratedRecovery] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!mode) return
    let cancelled = false
    setUnlockTab('password')
    setChangeTab(initialChangeTab)
    setCurrentMasterPwd('')
    setShowCurrentPwd(false)
    setMasterPwd('')
    setConfirmPwd('')
    setShowMasterPwd(false)
    setShowConfirmPwd(false)
    setRecoveryInput('')
    setGeneratedRecovery('')
    if (mode === 'recovery') {
      void window.api.baishouCloud
        .getRecoveryKey()
        .then((res) => {
          if (!cancelled) setGeneratedRecovery(res.recoveryKey)
        })
        .catch((err: unknown) => {
          if (cancelled) return
          const msg = normalizeBaiShouCloudClientErrorMessage(err)
          toastRef.current.showError(msg || tRef.current('official_cloud.toast_key_failed'))
          onCloseRef.current()
        })
    }
    return () => {
      cancelled = true
    }
  }, [mode, initialChangeTab])

  const handleCopyRecovery = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      toast.showSuccess(t('official_cloud.toast_recovery_copied', '应急恢复码已复制到剪贴板'))
    } catch {
      // ignore clipboard error
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      if (mode === 'setup') {
        if (masterPwd.length < 8) {
          toast.showError(
            t('official_cloud.toast_master_pwd_min', '云同步加密密码至少需要 8 位字符')
          )
          return
        }
        if (masterPwd !== confirmPwd) {
          toast.showError(
            t('official_cloud.toast_master_pwd_mismatch', '两次输入的云同步加密密码不一致')
          )
          return
        }
        const res = await window.api.baishouCloud.setupMasterPassword({ masterPassword: masterPwd })
        setGeneratedRecovery(res.recoveryKey)
        toast.showSuccess(
          t('official_cloud.toast_key_setup_done', '云同步加密密码已启用，请务必保存好应急恢复码')
        )
        emitDesktopCloudAutoSyncTrigger('dek-unlocked')
        onCompleted()
      } else if (mode === 'change') {
        if (changeTab === 'password' && !currentMasterPwd) {
          toast.showError(
            t('official_cloud.toast_enter_current_pwd', '请输入当前的云同步加密密码以验证身份')
          )
          return
        }
        if (changeTab === 'recovery' && !recoveryInput.trim()) {
          toast.showError(t('official_cloud.toast_enter_recovery_key', '请输入 64 位应急恢复码'))
          return
        }
        if (masterPwd.length < 8) {
          toast.showError(
            t('official_cloud.toast_master_pwd_min', '新的云同步加密密码至少需要 8 位字符')
          )
          return
        }
        if (masterPwd !== confirmPwd) {
          toast.showError(
            t('official_cloud.toast_master_pwd_mismatch', '两次输入的云同步加密密码不一致')
          )
          return
        }
        const res = await window.api.baishouCloud.changeMasterPassword({
          newMasterPassword: masterPwd,
          ...(changeTab === 'recovery'
            ? { recoveryKey: recoveryInput.trim() }
            : { currentMasterPassword: currentMasterPwd })
        })
        setGeneratedRecovery(res.recoveryKey)
        toast.showSuccess(
          t(
            'official_cloud.toast_key_changed',
            '云同步加密密码已更新，云端加密日记无需重传，原应急恢复码继续有效'
          )
        )
        onCompleted()
      } else if (mode === 'unlock') {
        if (unlockTab === 'password') {
          if (!masterPwd) {
            toast.showError(
              t('official_cloud.toast_master_pwd_min', '云同步加密密码至少需要 8 位字符')
            )
            return
          }
          await window.api.baishouCloud.unlockWithMasterPassword({ masterPassword: masterPwd })
        } else {
          if (!recoveryInput.trim()) {
            toast.showError(
              t(
                'official_cloud.toast_key_failed',
                '验证未通过，请检查云同步加密密码或应急恢复码是否正确'
              )
            )
            return
          }
          await window.api.baishouCloud.unlockWithRecoveryKey({
            recoveryKey: recoveryInput.trim()
          })
        }
        toast.showSuccess(t('official_cloud.toast_key_unlocked', '本机端到端加密验证已通过'))
        emitDesktopCloudAutoSyncTrigger('dek-unlocked')
        onCompleted()
        onClose()
      }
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

  const title = generatedRecovery
    ? t('official_cloud.key_modal_title_recovery', '请妥善保存「应急恢复码」')
    : mode === 'setup'
      ? t('official_cloud.key_modal_title_setup', '设置「云同步加密密码」')
      : mode === 'unlock'
        ? t('official_cloud.key_modal_title_unlock', '输入「云同步加密密码」验证本机')
        : mode === 'change'
          ? t('official_cloud.key_modal_title_change', '修改「云同步加密密码」')
          : t('official_cloud.key_modal_title_recovery', '请妥善保存「应急恢复码」')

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
      isOpen={mode !== null}
      onClose={() => {
        if (!busy) onClose()
      }}
      className={modalStyles.modalShell}
      title={title}
      animation="fade"
    >
      {generatedRecovery ? (
        <OfficialCloudRecoveryKeyView
          recoveryKey={generatedRecovery}
          canJumpToReset={mode === 'recovery'}
          onCopy={(v) => void handleCopyRecovery(v)}
          onClose={onClose}
          onJumpToReset={onSwitchToResetWithRecovery}
        />
      ) : busy ? (
        <div
          className={modalStyles.keyBusyState}
          data-testid="official-cloud-key-busy-view"
          role="status"
          aria-live="polite"
        >
          <div className={modalStyles.keyBusySpinnerRing}>
            <Loader2 size={28} className={modalStyles.keyBusySpinnerIcon} />
          </div>
          <div className={modalStyles.keyBusyTitle}>{busyTitle}</div>
          <div className={modalStyles.keyBusyDesc}>{busyDesc}</div>
        </div>
      ) : (
        <form className={modalStyles.modalBodyStack} onSubmit={handleSubmit}>
          {mode === 'setup' && <OfficialCloudKeySetupGuide />}

          {mode === 'change' && (
            <>
              <div className={styles.metaText}>
                {t(
                  'official_cloud.key_change_intro',
                  '可验证原加密密码修改，或在忘记原密码时粘贴「应急恢复码」重设新密码；云端已有加密日记无需重新上传，原应急恢复码保持有效。'
                )}
              </div>
              <SegmentedControl<'password' | 'recovery'>
                stretch
                value={changeTab}
                onChange={setChangeTab}
                className={modalStyles.modalSegmented}
                options={[
                  {
                    value: 'password',
                    label: t('official_cloud.key_change_tab_password', '验证原密码修改')
                  },
                  {
                    value: 'recovery',
                    label: t('official_cloud.key_change_tab_recovery', '用应急恢复码重设')
                  }
                ]}
              />
            </>
          )}

          {mode === 'unlock' && (
            <>
              <div className={styles.metaText}>
                {t(
                  'official_cloud.key_unlock_intro',
                  '请输入你首次开启官方云同步时设置的「云同步加密密码」（区别于账号登录密码）。若已遗忘密码，可切换至右侧使用「应急恢复码」恢复。'
                )}
              </div>
              <SegmentedControl<'password' | 'recovery'>
                stretch
                value={unlockTab}
                onChange={setUnlockTab}
                className={modalStyles.modalSegmented}
                options={[
                  {
                    value: 'password',
                    label: t('official_cloud.key_tab_password', '用加密密码验证')
                  },
                  {
                    value: 'recovery',
                    label: t('official_cloud.key_tab_recovery', '用应急恢复码恢复')
                  }
                ]}
              />
            </>
          )}

          {mode === 'change' && changeTab === 'password' && (
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>
                {t('official_cloud.label_current_master_pwd', '当前云同步加密密码')}
              </label>
              <Input
                fieldSize="small"
                type={showCurrentPwd ? 'text' : 'password'}
                value={currentMasterPwd}
                onChange={(e) => setCurrentMasterPwd(e.target.value)}
                placeholder={t('official_cloud.placeholder_current_master_pwd', '输入原加密密码')}
                trailing={renderEyeButton(showCurrentPwd, () => setShowCurrentPwd((v) => !v))}
              />
              <button
                type="button"
                className={modalStyles.inlineLinkBtn}
                onClick={() => setChangeTab('recovery')}
              >
                {t('official_cloud.link_forgot_use_recovery', '忘记密码？用应急恢复码重设')}
              </button>
            </div>
          )}

          {((mode === 'unlock' && unlockTab === 'recovery') ||
            (mode === 'change' && changeTab === 'recovery')) && (
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>
                {t('official_cloud.label_recovery_input', '64 位应急恢复码')}
              </label>
              <Input
                fieldSize="small"
                value={recoveryInput}
                onChange={(e) => setRecoveryInput(e.target.value)}
                placeholder={t('official_cloud.placeholder_recovery_input', '粘贴应急恢复码')}
              />
            </div>
          )}

          {(mode === 'setup' ||
            mode === 'change' ||
            (mode === 'unlock' && unlockTab === 'password')) && (
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>
                {mode === 'change'
                  ? t('official_cloud.label_new_master_pwd', '设置新的加密密码（至少 8 位）')
                  : t('official_cloud.label_master_pwd', '云同步加密密码（至少 8 位）')}
              </label>
              <Input
                fieldSize="small"
                type={showMasterPwd ? 'text' : 'password'}
                value={masterPwd}
                onChange={(e) => setMasterPwd(e.target.value)}
                placeholder={
                  mode === 'unlock'
                    ? t('official_cloud.placeholder_unlock_pwd', '输入云同步加密密码')
                    : mode === 'change'
                      ? t('official_cloud.placeholder_new_master_pwd', '新加密密码（至少 8 位）')
                      : t('official_cloud.placeholder_master_pwd', '设置加密密码（至少 8 位）')
                }
                trailing={renderEyeButton(showMasterPwd, () => setShowMasterPwd((v) => !v))}
              />
            </div>
          )}

          {(mode === 'setup' || mode === 'change') && (
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>
                {t('official_cloud.label_confirm_master_pwd', '再次输入新密码确认')}
              </label>
              <Input
                fieldSize="small"
                type={showConfirmPwd ? 'text' : 'password'}
                value={confirmPwd}
                onChange={(e) => setConfirmPwd(e.target.value)}
                placeholder={t('official_cloud.placeholder_confirm_master_pwd', '再次输入加密密码')}
                trailing={renderEyeButton(showConfirmPwd, () => setShowConfirmPwd((v) => !v))}
              />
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
              {mode === 'setup'
                ? t('official_cloud.btn_confirm_setup_key', '下一步：生成应急恢复码')
                : mode === 'change'
                  ? t('official_cloud.btn_confirm_change_key', '确认更新加密密码')
                  : t('official_cloud.btn_confirm_unlock_key', '验证并启用本机同步')}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
