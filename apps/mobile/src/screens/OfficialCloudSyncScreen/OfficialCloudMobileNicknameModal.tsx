import React from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Button, Input, Modal, modalActionsStyle } from '@baishou/ui/native'
import { officialCloudAccountCardStyles as styles } from './official-cloud-account-card.styles'

export interface OfficialCloudMobileNicknameModalProps {
  visible: boolean
  nicknameDraft: string
  savingNickname: boolean
  onChangeDraft: (next: string) => void
  onClose: () => void
  onSave: () => void
}

export const OfficialCloudMobileNicknameModal: React.FC<OfficialCloudMobileNicknameModalProps> = ({
  visible,
  nicknameDraft,
  savingNickname,
  onChangeDraft,
  onClose,
  onSave
}) => {
  const { t } = useTranslation()

  return (
    <Modal
      visible={visible}
      title={t('official_cloud.edit_cloud_nickname', '修改官方云昵称')}
      onClose={() => !savingNickname && onClose()}
    >
      <View style={styles.modalStack}>
        <Input
          value={nicknameDraft}
          onChangeText={onChangeDraft}
          placeholder={t('official_cloud.placeholder_nickname', '请输入名字')}
          maxLength={32}
        />
        <View style={modalActionsStyle}>
          <Button variant="outline" size="md" onPress={onClose} isDisabled={savingNickname}>
            {t('common.cancel', '取消')}
          </Button>
          <Button
            variant="primary"
            size="md"
            onPress={onSave}
            isLoading={savingNickname}
            isDisabled={savingNickname}
          >
            {t('common.save', '保存')}
          </Button>
        </View>
      </View>
    </Modal>
  )
}
