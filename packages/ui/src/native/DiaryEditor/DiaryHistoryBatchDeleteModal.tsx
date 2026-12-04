import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Button } from '../Button/Button'
import { Modal, modalActionsStyle } from '../Modal/Modal'
import { useNativeTheme } from '../theme'
import { mobileTypography } from '../../theme/tokens'

export interface DiaryHistoryBatchDeleteModalProps {
  visible: boolean
  selectedCount: number
  isDeleting: boolean
  onCancel: () => void
  onConfirm: () => void
}

export const DiaryHistoryBatchDeleteModal: React.FC<DiaryHistoryBatchDeleteModalProps> = ({
  visible,
  selectedCount,
  isDeleting,
  onCancel,
  onConfirm
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()

  return (
    <Modal
      visible={visible}
      avoidKeyboard={false}
      title={t('diary.history_batch_delete_confirm_title', '批量删除历史快照')}
      onClose={() => {
        if (!isDeleting) onCancel()
      }}
    >
      <Text style={[styles.description, { color: colors.textSecondary }]}>
        {t(
          'diary.history_batch_delete_confirm_desc',
          '确定要删除选中的 {{count}} 份历史快照吗？当前最新状态与正在编辑的内容不会受影响，删除后不可恢复。',
          { count: selectedCount }
        )}
      </Text>
      <View style={modalActionsStyle}>
        <Button size="sm" variant="outlined" disabled={isDeleting} onPress={onCancel}>
          {t('common.cancel', '取消')}
        </Button>
        <Button
          size="sm"
          variant="primary"
          destructive
          isLoading={isDeleting}
          disabled={isDeleting || selectedCount <= 0}
          onPress={onConfirm}
        >
          {isDeleting
            ? t('diary.history_deleting', '删除中...')
            : t('diary.history_batch_delete_confirm_action', '确认删除')}
        </Button>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  description: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  }
})
