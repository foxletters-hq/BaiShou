import React, { useEffect, useState, useRef } from 'react'
import styles from './ProfileSettingsCard.module.css'
import { useTranslation } from 'react-i18next'
import { Modal } from '../Modal/Modal'
import { AvatarCropModal } from '../AvatarCropModal'
import { WEB_APP_BRAND_ICON_SRC, resolveDesktopUserAvatarSrc } from '../user-avatar.util'
import { DESKTOP_BUILTIN_USER_AVATAR_URLS } from '../builtin-user-avatar.sources'
import {
  BUILTIN_USER_AVATAR_IDS,
  type BaiShouCloudUserTitleDto,
  type BuiltinUserAvatarId,
  type CloudAccountAvatarOption,
  type UserGender,
  getUserGenderI18nKey,
  isCustomUserAvatar,
  parseBuiltinUserAvatarId,
  toBuiltinUserAvatarPath
} from '@baishou/shared'
import { CalendarDays, Camera, Cloud, ImagePlus, LayoutGrid, Pencil } from 'lucide-react'
import { CloudUserTitleBadge } from '../CloudUserTitleBadge'
import { ProfileEditModal, type ProfileEditModalProps } from './ProfileEditModal'

export type { ProfileEditModalProps }
export { ProfileEditModal }
export type ProfileCloudAccountAvatarOption = CloudAccountAvatarOption

export interface ProfileData {
  nickname: string
  birthday?: string | null
  gender?: UserGender | null
  customGender?: string | null
  avatarPath?: string | null
  showIdentityInProfile?: boolean
  shareIdentityWithCompanion?: boolean
}

export interface ProfileSettingsCardProps {
  profile: ProfileData
  onSave: (data: ProfileData) => Promise<void> | void
  cloudAccountAvatar?: CloudAccountAvatarOption
  cloudEquippedTitle?: BaiShouCloudUserTitleDto | null
}

export const ProfileSettingsCard: React.FC<ProfileSettingsCardProps> = ({
  profile,
  onSave,
  cloudAccountAvatar,
  cloudEquippedTitle
}) => {
  const { t } = useTranslation()
  const [choiceModalOpen, setChoiceModalOpen] = useState(false)
  const [editModalOpen, setEditModalOpen] = useState(false)
  const [showBuiltinModal, setShowBuiltinModal] = useState(false)
  const [inEditAvatar, setInEditAvatar] = useState(false)
  const [tempImageSrc, setTempImageSrc] = useState<string | null>(null)
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false)
  const [cloudThumbFailed, setCloudThumbFailed] = useState(false)
  const [applyingCloud, setApplyingCloud] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const selectedBuiltinId = parseBuiltinUserAvatarId(profile.avatarPath)
  const cloudAvatarUrl = cloudAccountAvatar?.avatarUrl?.trim() || ''
  const hasCloudAvatar = Boolean(cloudAccountAvatar?.isLoggedIn && cloudAvatarUrl)
  const effectiveEquippedTitle =
    cloudEquippedTitle !== undefined
      ? cloudEquippedTitle
      : cloudAccountAvatar?.isLoggedIn
        ? (cloudAccountAvatar.equippedTitle ?? null)
        : null

  const displayName = profile.nickname?.trim() || t('profile.default_nickname', '用户')
  const genderLabel =
    profile.gender && profile.gender !== 'unspecified'
      ? profile.gender === 'other' && profile.customGender?.trim()
        ? profile.customGender.trim()
        : t(getUserGenderI18nKey(profile.gender))
      : ''
  const birthdayText = profile.birthday?.trim() || ''
  const showIdentity = profile.showIdentityInProfile !== false
  const hasIdentityMeta = Boolean(genderLabel || birthdayText)

  useEffect(() => {
    setAvatarLoadFailed(false)
  }, [profile.avatarPath])

  useEffect(() => {
    setCloudThumbFailed(false)
  }, [cloudAvatarUrl])

  const handleTriggerPick = () => {
    if (fileInputRef.current) fileInputRef.current.click()
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      const reader = new FileReader()
      reader.onload = (ev) => {
        if (typeof ev.target?.result === 'string') {
          setTempImageSrc(ev.target.result)
          setInEditAvatar(true)
        }
      }
      reader.readAsDataURL(file)
    }
    e.target.value = ''
  }

  const cancelCrop = () => {
    setInEditAvatar(false)
    setTempImageSrc(null)
  }

  const finishCrop = (croppedUrl: string) => {
    void onSave({ ...profile, avatarPath: croppedUrl })
    setInEditAvatar(false)
    setTempImageSrc(null)
  }

  const handleBuiltinSelect = (id: BuiltinUserAvatarId) => {
    void onSave({ ...profile, avatarPath: toBuiltinUserAvatarPath(id) })
    setShowBuiltinModal(false)
  }

  const handleUseCloudAvatar = async () => {
    if (!hasCloudAvatar || applyingCloud) return
    setApplyingCloud(true)
    try {
      if (cloudAccountAvatar?.onUseCloudAvatar) {
        await cloudAccountAvatar.onUseCloudAvatar()
      } else {
        await onSave({ ...profile, avatarPath: cloudAvatarUrl })
      }
      setChoiceModalOpen(false)
    } finally {
      setApplyingCloud(false)
    }
  }

  return (
    <>
      <div className={styles.cardContainer}>
        <div
          className={styles.avatarZone}
          onClick={() => setChoiceModalOpen(true)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setChoiceModalOpen(true)
            }
          }}
          title={t('profile.change_avatar', '更换头像')}
          aria-label={t('profile.change_avatar', '更换头像')}
        >
          <img
            className={styles.avatarImg}
            src={
              avatarLoadFailed
                ? WEB_APP_BRAND_ICON_SRC
                : resolveDesktopUserAvatarSrc(profile.avatarPath)
            }
            alt="avatar"
            onError={() => {
              if (!avatarLoadFailed) setAvatarLoadFailed(true)
            }}
          />
          <div className={styles.avatarHover} aria-hidden>
            <Camera size={22} />
          </div>
          <input
            type="file"
            accept="image/*"
            ref={fileInputRef}
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
        </div>

        <div className={styles.infoZone}>
          <div className={styles.nameRow}>
            <h2 className={styles.nickname}>{displayName}</h2>
            {effectiveEquippedTitle ? (
              <CloudUserTitleBadge
                title={effectiveEquippedTitle}
                data-testid="profile-cloud-title-badge"
              />
            ) : null}
            <button
              type="button"
              className={styles.editBtn}
              onClick={() => setEditModalOpen(true)}
              title={t('profile.identity_title', '身份资料')}
              aria-label={t('profile.identity_title', '身份资料')}
              data-testid="profile-edit-identity-btn"
            >
              <Pencil size={15} />
            </button>
          </div>

          {showIdentity ? (
            hasIdentityMeta ? (
              <button
                type="button"
                className={styles.identityMetaBtn}
                onClick={() => setEditModalOpen(true)}
                data-testid="profile-identity-meta"
              >
                {genderLabel ? (
                  <span className={styles.identityBadge} data-testid="profile-gender-badge">
                    {genderLabel}
                  </span>
                ) : null}
                {birthdayText ? (
                  <span className={styles.identityBadge} data-testid="profile-birthday-badge">
                    <CalendarDays size={12} className={styles.badgeIcon} />
                    <span>{birthdayText}</span>
                  </span>
                ) : null}
              </button>
            ) : (
              <button
                type="button"
                className={styles.completePromptBtn}
                onClick={() => setEditModalOpen(true)}
                data-testid="profile-complete-prompt"
              >
                {t('profile.identity_complete_prompt', '完善生日、性别等身份资料 ›')}
              </button>
            )
          ) : null}
        </div>
      </div>

      <ProfileEditModal
        isOpen={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        profile={profile}
        onSave={onSave}
      />

      <Modal
        isOpen={choiceModalOpen}
        onClose={() => setChoiceModalOpen(false)}
        title={t('profile.change_avatar', '更换头像')}
        closeOnOverlayClick
        className={styles.choiceModal}
      >
        <div className={styles.choiceList}>
          <button
            type="button"
            className={styles.choiceOptionBtn}
            onClick={() => {
              setChoiceModalOpen(false)
              handleTriggerPick()
            }}
          >
            <span className={styles.choiceOptionLead}>
              <ImagePlus size={18} />
            </span>
            <span className={styles.choiceOptionBody}>
              <span className={styles.choiceOptionTitle}>
                {t('profile.upload_avatar', '从本地上传')}
              </span>
            </span>
          </button>

          {cloudAccountAvatar?.isLoggedIn ? (
            <button
              type="button"
              className={styles.choiceOptionBtn}
              disabled={!hasCloudAvatar || applyingCloud}
              onClick={() => void handleUseCloudAvatar()}
              data-testid="profile-use-cloud-avatar-btn"
            >
              <span className={styles.choiceOptionLead}>
                {hasCloudAvatar && !cloudThumbFailed ? (
                  <img
                    src={cloudAvatarUrl}
                    alt=""
                    className={styles.cloudOptionThumb}
                    onError={() => setCloudThumbFailed(true)}
                  />
                ) : (
                  <Cloud size={18} />
                )}
              </span>
              <span className={styles.choiceOptionBody}>
                <span className={styles.choiceOptionTitle}>
                  {t('settings.profile_use_cloud_avatar', '使用云账号头像')}
                </span>
                <span className={styles.choiceOptionMeta}>
                  {hasCloudAvatar
                    ? cloudAccountAvatar.accountName || ''
                    : t('settings.profile_use_cloud_avatar_unset', '云账号暂未设置头像')}
                </span>
              </span>
            </button>
          ) : null}

          <button
            type="button"
            className={styles.choiceOptionBtn}
            onClick={() => {
              setChoiceModalOpen(false)
              setShowBuiltinModal(true)
            }}
          >
            <span className={styles.choiceOptionLead}>
              <LayoutGrid size={18} />
            </span>
            <span className={styles.choiceOptionBody}>
              <span className={styles.choiceOptionTitle}>
                {t('profile.select_builtin_avatar', '选择内置头像')}
              </span>
            </span>
          </button>
        </div>
      </Modal>

      <Modal
        isOpen={showBuiltinModal}
        onClose={() => setShowBuiltinModal(false)}
        title={t('profile.builtin_avatars', '内置头像')}
        closeOnOverlayClick
        className={styles.builtinModal}
      >
        <div className={styles.presetGrid}>
          {BUILTIN_USER_AVATAR_IDS.map((id) => {
            const selected = selectedBuiltinId === id && !isCustomUserAvatar(profile.avatarPath)
            return (
              <button
                key={id}
                type="button"
                className={`${styles.presetBtn} ${selected ? styles.presetBtnSelected : ''}`}
                onClick={() => handleBuiltinSelect(id)}
                aria-label={t('profile.select_builtin_avatar', '选择内置头像')}
              >
                <img
                  src={DESKTOP_BUILTIN_USER_AVATAR_URLS[id]}
                  alt=""
                  className={styles.presetImg}
                />
              </button>
            )
          })}
        </div>
      </Modal>

      {inEditAvatar && tempImageSrc && (
        <AvatarCropModal imageSrc={tempImageSrc} onCanceled={cancelCrop} onCropped={finishCrop} />
      )}
    </>
  )
}
