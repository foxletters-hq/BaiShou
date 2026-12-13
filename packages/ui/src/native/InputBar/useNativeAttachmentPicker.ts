import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { logger, type MockChatAttachment } from '@baishou/shared'
import { pickAttachmentsBySource, type AttachmentSourceChoice } from './attachment-picker.util'

interface NativeAttachmentPickerParams {
  inputRef: MutableRefObject<{ isFocused?: () => boolean } | null>
  isFocusedRef: MutableRefObject<boolean>
  wasFocusedBeforePlusPanelRef: MutableRefObject<boolean>
  isPickingAttachmentRef: MutableRefObject<boolean>
  composerEnabledRef: MutableRefObject<boolean>
  isMountedRef: MutableRefObject<boolean>
  cancelPendingFocusRestore: () => void
  scheduleFocusRestoreWhenActive: () => void
  schedulePlusPanelPremount: () => void
  schedulePostReturnPlusPanelReset: () => void
  closePlusPanelImmediate: () => void
  dismissComposerKeyboard: () => void
  syncBlurredState: (notifyParent?: boolean) => void
  setAttachments: Dispatch<SetStateAction<MockChatAttachment[]>>
  toast: { showError: (msg: string) => void }
  t: (key: string) => string
}

/**
 * 管理原生输入栏的相册/拍照/文件选图全链路：
 * - 唤起前记录原有聚焦意图，并同步关闭 + 面板、收起键盘与通知失焦（防止跨 Activity 丢失 onBlur 造成悬空留白）
 * - 选图成功且唤起前处于聚焦态时，等待 AppState 回到 active 后恢复焦点
 * - 取消、权限拒绝或异常时确保完整失焦复位，绝不残留键盘偏移或僵尸聚焦
 */
export function useNativeAttachmentPicker({
  inputRef,
  isFocusedRef,
  wasFocusedBeforePlusPanelRef,
  isPickingAttachmentRef,
  composerEnabledRef,
  isMountedRef,
  cancelPendingFocusRestore,
  scheduleFocusRestoreWhenActive,
  schedulePlusPanelPremount,
  schedulePostReturnPlusPanelReset,
  closePlusPanelImmediate,
  dismissComposerKeyboard,
  syncBlurredState,
  setAttachments,
  toast,
  t
}: NativeAttachmentPickerParams) {
  return useCallback(
    async (choice: AttachmentSourceChoice) => {
      if (isPickingAttachmentRef.current) return
      const shouldRestoreFocus =
        wasFocusedBeforePlusPanelRef.current ||
        isFocusedRef.current ||
        Boolean(inputRef.current?.isFocused?.())
      isPickingAttachmentRef.current = true
      cancelPendingFocusRestore()
      closePlusPanelImmediate()
      dismissComposerKeyboard()
      syncBlurredState(true)
      try {
        const result = await pickAttachmentsBySource(choice)
        if (!isMountedRef.current) return
        if (!result.ok) {
          if (result.reason === 'permission_denied') {
            toast.showError(t('input.attachment_permission_denied'))
          } else if (result.reason === 'text_too_large') {
            toast.showError(t('input.file_too_large'))
          }
          syncBlurredState(true)
          return
        }
        setAttachments((prev) => [...prev, ...result.attachments])
        if (shouldRestoreFocus && composerEnabledRef.current) {
          scheduleFocusRestoreWhenActive()
        } else {
          syncBlurredState(true)
        }
      } catch (err) {
        logger.warn(
          '[InputBar] Attachment picker error:',
          err instanceof Error ? err : { error: String(err) }
        )
        if (isMountedRef.current) {
          syncBlurredState(true)
        }
      } finally {
        isPickingAttachmentRef.current = false
        if (isMountedRef.current) {
          schedulePostReturnPlusPanelReset()
          schedulePlusPanelPremount()
        }
      }
    },
    [
      cancelPendingFocusRestore,
      closePlusPanelImmediate,
      composerEnabledRef,
      dismissComposerKeyboard,
      inputRef,
      isFocusedRef,
      isMountedRef,
      isPickingAttachmentRef,
      scheduleFocusRestoreWhenActive,
      schedulePlusPanelPremount,
      schedulePostReturnPlusPanelReset,
      setAttachments,
      syncBlurredState,
      t,
      toast,
      wasFocusedBeforePlusPanelRef
    ]
  )
}
