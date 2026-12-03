import React from 'react'
import { View, RefreshControl, ScrollView } from 'react-native'
import { NativeImagePreviewModal } from '../DiaryEditor/NativeImagePreviewModal'
import { SegmentedContent, SegmentedControl } from '../SegmentedControl'
import { ShimmerLoadingText } from '../ShimmerLoadingText'
import type { AttachmentManagementViewProps } from './attachment-management.types'
import { useAttachmentManagementView } from './useAttachmentManagementView'
import { attachmentManagementStyles as styles } from './attachment-management.styles'
import { SessionAttachmentPane } from './SessionAttachmentPane'
import { DiaryAttachmentPane } from './DiaryAttachmentPane'
import { EmojiAttachmentPane } from './EmojiAttachmentPane'

export type {
  AttachmentFileItem,
  SessionAttachmentGroup,
  DiaryAttachmentFileItem,
  EmojiAttachmentListItem,
  AttachmentManagementViewProps
} from './attachment-management.types'

export const AttachmentManagementView: React.FC<AttachmentManagementViewProps> = (props) => {
  const { isLoading = false, onRefresh, style, ...rest } = props
  const vm = useAttachmentManagementView(props)
  const [refreshing, setRefreshing] = React.useState(false)
  const scrollViewRef = React.useRef<ScrollView>(null)
  const prevPageKeyRef = React.useRef<string>('')

  const activePageKey = `${vm.activePane}:${vm.currentDiaryPage}:${vm.currentSessionPage}:${vm.currentEmojiPage}`

  React.useEffect(() => {
    if (prevPageKeyRef.current && prevPageKeyRef.current !== activePageKey) {
      scrollViewRef.current?.scrollTo({ y: 0, animated: true })
    }
    prevPageKeyRef.current = activePageKey
  }, [activePageKey])

  const handleRefresh = async () => {
    if (!onRefresh) return
    setRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <View style={[styles.container, style]} {...rest}>
      <View style={styles.mainTabNav}>
        <SegmentedControl
          size="small"
          value={vm.activePane}
          options={[
            { value: 'diary', label: vm.t('settings.attachment_pane_diary', '日记附件') },
            { value: 'session', label: vm.t('settings.attachment_pane_session', 'AI 会话附件') },
            { value: 'emoji', label: vm.t('settings.attachment_pane_emoji', '表情包附件') }
          ]}
          onChange={vm.setActivePane}
        />
      </View>

      {isLoading ? (
        <ShimmerLoadingText
          visible
          mode="inline"
          label={vm.t('settings.loading_attachments', '正在加载附件…')}
          fadeInMs={0}
        />
      ) : (
        <ScrollView
          ref={scrollViewRef}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} />
            ) : undefined
          }
          keyboardShouldPersistTaps="handled"
        >
          <SegmentedContent value={vm.activePane}>
            {vm.activePane === 'diary' ? (
              <DiaryAttachmentPane vm={vm} />
            ) : vm.activePane === 'session' ? (
              <SessionAttachmentPane vm={vm} />
            ) : (
              <EmojiAttachmentPane vm={vm} />
            )}
          </SegmentedContent>
        </ScrollView>
      )}

      <NativeImagePreviewModal
        uri={vm.imagePreview?.src ?? null}
        onClose={() => vm.setImagePreview(null)}
      />
    </View>
  )
}
