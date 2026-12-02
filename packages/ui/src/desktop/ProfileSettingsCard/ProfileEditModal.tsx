import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  USER_GENDER_OPTIONS,
  getUserGenderI18nKey,
  isDefaultGraphSelfName,
  type UserGender
} from '@baishou/shared'
import { Button } from '../Button/Button'
import { DatePicker } from '../DatePicker'
import { Input } from '../Input/Input'
import { Modal } from '../Modal/Modal'
import { Switch } from '../Switch/Switch'
import type { ProfileData } from './index'
import styles from './ProfileEditModal.module.css'

export interface ProfileEditModalProps {
  isOpen: boolean
  onClose: () => void
  profile: ProfileData
  onSave: (data: ProfileData) => Promise<void> | void
}

function resolveInitialNickname(nickname: string | null | undefined): string {
  const raw = nickname?.trim() || ''
  return isDefaultGraphSelfName(raw) ? '' : raw
}

export const ProfileEditModal: React.FC<ProfileEditModalProps> = ({
  isOpen,
  onClose,
  profile,
  onSave
}) => {
  const { t } = useTranslation()
  const [formNickname, setFormNickname] = useState(() => resolveInitialNickname(profile.nickname))
  const [formBirthday, setFormBirthday] = useState(() => profile.birthday?.trim() || '')
  const [formGender, setFormGender] = useState<UserGender | ''>(() => profile.gender || '')
  const [formCustomGender, setFormCustomGender] = useState(() => profile.customGender || '')
  const [formShowIdentity, setFormShowIdentity] = useState(
    () => profile.showIdentityInProfile !== false
  )
  const [formShareWithCompanion, setFormShareWithCompanion] = useState(
    () => profile.shareIdentityWithCompanion !== false
  )
  const [nicknameError, setNicknameError] = useState('')
  const [saving, setSaving] = useState(false)

  const maxBirthdayDate = useMemo(() => new Date(), [])

  useEffect(() => {
    if (!isOpen) return
    setFormNickname(resolveInitialNickname(profile.nickname))
    setFormBirthday(profile.birthday?.trim() || '')
    setFormGender(profile.gender || '')
    setFormCustomGender(profile.customGender || '')
    setFormShowIdentity(profile.showIdentityInProfile !== false)
    setFormShareWithCompanion(profile.shareIdentityWithCompanion !== false)
    setNicknameError('')
  }, [
    isOpen,
    profile.nickname,
    profile.birthday,
    profile.gender,
    profile.customGender,
    profile.showIdentityInProfile,
    profile.shareIdentityWithCompanion
  ])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return

    const trimmedName = formNickname.trim()
    if (!trimmedName) {
      setNicknameError(t('profile.nickname_empty_error', '请输入昵称'))
      return
    }
    if (isDefaultGraphSelfName(trimmedName)) {
      setNicknameError(t('profile.nickname_default_error', '请设置您的专属称呼（不能为默认昵称）'))
      return
    }

    setSaving(true)
    try {
      await onSave({
        ...profile,
        nickname: trimmedName,
        birthday: formBirthday.trim() || null,
        gender: formGender || null,
        customGender: formGender === 'other' ? formCustomGender.trim() || null : null,
        showIdentityInProfile: formShowIdentity,
        shareIdentityWithCompanion: formShareWithCompanion
      })
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!saving) onClose()
      }}
      title={t('profile.identity_title', '身份资料')}
      closeOnOverlayClick={!saving}
      animation="fade"
      className={styles.modalContainer}
    >
      <form
        className={styles.form}
        onSubmit={(e) => void handleSubmit(e)}
        data-testid="profile-edit-modal-form"
      >
        <p className={styles.hint}>
          {t(
            'profile.identity_hint',
            '用于在日记和记忆图谱中识别「我」，并辅助推算年龄与人生关系。'
          )}
        </p>

        <div className={styles.fieldList}>
          <div className={styles.field}>
            <div className={styles.fieldLabelRow}>
              <label className={styles.fieldLabel} htmlFor="profile-edit-nickname">
                {t('profile.nickname_label', '昵称')}
              </label>
              <span className={styles.requiredMark} aria-hidden>
                *
              </span>
            </div>
            <Input
              id="profile-edit-nickname"
              value={formNickname}
              disabled={saving}
              onChange={(e) => {
                setFormNickname(e.target.value)
                if (nicknameError) setNicknameError('')
              }}
              placeholder={t('graph.awaken_nickname_placeholder', '怎么称呼你？')}
              error={nicknameError || undefined}
            />
          </div>

          <div className={styles.field}>
            <span className={styles.fieldLabel}>{t('profile.birthday_label', '生日')}</span>
            <DatePicker
              id="profile-edit-birthday"
              value={formBirthday || null}
              onChange={(_date, ymd) => setFormBirthday(ymd)}
              placeholder={t('profile.birthday_placeholder', '选择你的生日（选填）')}
              minDate="1900-01-01"
              maxDate={maxBirthdayDate}
              disabled={saving}
              clearable
              aria-label={t('profile.birthday_label', '生日')}
            />
          </div>

          <div className={styles.field}>
            <span className={styles.fieldLabel}>{t('profile.gender_label', '性别')}</span>
            <div
              className={styles.genderGrid}
              role="radiogroup"
              aria-label={t('profile.gender_label', '性别')}
            >
              {USER_GENDER_OPTIONS.map((g) => {
                const active = formGender === g
                return (
                  <button
                    key={g}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={saving}
                    className={active ? styles.genderChipActive : styles.genderChip}
                    onClick={() => setFormGender(g)}
                    data-testid={`profile-gender-option-${g}`}
                  >
                    {t(getUserGenderI18nKey(g))}
                  </button>
                )
              })}
            </div>
            {formGender === 'other' ? (
              <div className={styles.customGenderWrap}>
                <Input
                  value={formCustomGender}
                  disabled={saving}
                  onChange={(e) => setFormCustomGender(e.target.value)}
                  placeholder={t('profile.custom_gender_placeholder', '输入自定义性别')}
                  aria-label={t('profile.custom_gender_placeholder', '输入自定义性别')}
                />
              </div>
            ) : null}
          </div>

          <div className={styles.switchGroup}>
            <div className={styles.switchRow}>
              <div className={styles.switchMeta}>
                <span className={styles.switchTitle}>
                  {t('profile.show_identity_in_profile', '在资料卡展示生日与性别')}
                </span>
                <span className={styles.switchHint}>
                  {t(
                    'profile.show_identity_in_profile_hint',
                    '关闭后个人资料主卡片不再显示生日和性别'
                  )}
                </span>
              </div>
              <Switch
                checked={formShowIdentity}
                disabled={saving}
                onChange={(e) => setFormShowIdentity(e.target.checked)}
                aria-label={t('profile.show_identity_in_profile', '在资料卡展示生日与性别')}
              />
            </div>

            <div className={styles.switchRow}>
              <div className={styles.switchMeta}>
                <span className={styles.switchTitle}>
                  {t('profile.share_identity_with_companion', '与 AI 伙伴对话时同步生日与性别')}
                </span>
                <span className={styles.switchHint}>
                  {t(
                    'profile.share_identity_with_companion_hint',
                    '开启后伙伴将知晓你的生日与性别'
                  )}
                </span>
              </div>
              <Switch
                checked={formShareWithCompanion}
                disabled={saving}
                onChange={(e) => setFormShareWithCompanion(e.target.checked)}
                aria-label={t(
                  'profile.share_identity_with_companion',
                  '与 AI 伙伴对话时同步生日与性别'
                )}
              />
            </div>
          </div>
        </div>

        <div className={styles.footer}>
          <Button type="button" variant="outlined" size="small" disabled={saving} onClick={onClose}>
            {t('common.cancel', '取消')}
          </Button>
          <Button
            type="submit"
            variant="elevated"
            size="small"
            disabled={saving}
            data-testid="profile-edit-save-btn"
          >
            {t('common.save', '保存')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
