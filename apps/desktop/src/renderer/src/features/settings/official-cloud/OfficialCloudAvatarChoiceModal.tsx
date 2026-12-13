import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@baishou/ui/desktop/Button/Button'
import { Modal } from '@baishou/ui/desktop/Modal/Modal'
import {
  WEB_APP_BRAND_ICON_SRC,
  resolveDesktopUserAvatarSrc
} from '@baishou/ui/desktop/user-avatar.util'
import modalStyles from './OfficialCloudAvatarChoiceModal.module.css'
import syncStyles from './OfficialCloudSync.module.css'

export interface CloudAvatarChoicePromptPayload {
  userId?: string | null
  cloudAvatarUrl: string
  cloudAccountName?: string | null
  localAvatarPath?: string | null
  localNickname?: string | null
}

export interface OfficialCloudAvatarChoiceModalProps {
  prompt: CloudAvatarChoicePromptPayload | null
  onUseCloudAvatar: () => Promise<void> | void
  onKeepLocalAvatar: () => void
}

export const OfficialCloudAvatarChoiceModal: React.FC<OfficialCloudAvatarChoiceModalProps> = ({
  prompt,
  onUseCloudAvatar,
  onKeepLocalAvatar
}) => {
  const { t } = useTranslation()
  const [applying, setApplying] = useState(false)
  const [localImgBroken, setLocalImgBroken] = useState(false)

  useEffect(() => {
    setLocalImgBroken(false)
    setApplying(false)
  }, [prompt?.cloudAvatarUrl, prompt?.localAvatarPath])

  const handleConfirmCloud = async () => {
    if (!prompt || applying) return
    setApplying(true)
    try {
      await onUseCloudAvatar()
    } finally {
      setApplying(false)
    }
  }

  return (
    <Modal
      isOpen={prompt !== null}
      onClose={() => {
        if (!applying) onKeepLocalAvatar()
      }}
      title={t('official_cloud.avatar_choice_modal_title', '选择要使用的个人头像')}
      closeOnOverlayClick={!applying}
      className={modalStyles.modalContainer}
    >
      {prompt ? (
        <div className={modalStyles.body} data-testid="official-cloud-avatar-choice-modal">
          <p className={modalStyles.desc}>
            {t(
              'official_cloud.avatar_choice_modal_desc',
              '检测到你的官方云账号已设置专属头像，是否将其应用为当前设备的本地头像？'
            )}
          </p>

          <div className={modalStyles.compareGrid}>
            <div className={`${modalStyles.avatarCard} ${modalStyles.avatarCardCloud}`}>
              <div className={modalStyles.avatarFrame}>
                <img
                  src={prompt.cloudAvatarUrl}
                  alt={t('official_cloud.avatar_choice_cloud_label', '云账号头像')}
                  className={modalStyles.avatarImg}
                  data-testid="cloud-choice-cloud-avatar-img"
                />
              </div>
              <span className={modalStyles.cardLabel}>
                {t('official_cloud.avatar_choice_cloud_label', '云账号头像')}
              </span>
              {prompt.cloudAccountName ? (
                <span className={modalStyles.cardSub}>{prompt.cloudAccountName}</span>
              ) : null}
            </div>

            <div className={modalStyles.avatarCard}>
              <div className={modalStyles.avatarFrame}>
                <img
                  src={
                    localImgBroken
                      ? WEB_APP_BRAND_ICON_SRC
                      : resolveDesktopUserAvatarSrc(prompt.localAvatarPath)
                  }
                  alt={t('official_cloud.avatar_choice_local_label', '当前本地头像')}
                  className={modalStyles.avatarImg}
                  data-testid="cloud-choice-local-avatar-img"
                  onError={() => {
                    if (!localImgBroken) setLocalImgBroken(true)
                  }}
                />
              </div>
              <span className={modalStyles.cardLabel}>
                {t('official_cloud.avatar_choice_local_label', '当前本地头像')}
              </span>
              <span className={modalStyles.cardSub}>
                {prompt.localNickname?.trim() || t('profile.default_nickname', '用户')}
              </span>
            </div>
          </div>

          <div className={modalStyles.footer}>
            <Button
              type="button"
              variant="outlined"
              size="small"
              disabled={applying}
              onClick={onKeepLocalAvatar}
              data-testid="cloud-choice-keep-local-btn"
            >
              {t('official_cloud.avatar_choice_keep_local_btn', '保留本地头像')}
            </Button>
            <Button
              type="button"
              variant="elevated"
              size="small"
              className={syncStyles.primaryBtn}
              disabled={applying}
              onClick={() => void handleConfirmCloud()}
              data-testid="cloud-choice-use-cloud-btn"
            >
              {t('official_cloud.avatar_choice_use_cloud_btn', '使用云账号头像')}
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  )
}
