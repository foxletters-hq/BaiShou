import type { TFunction } from 'i18next'
import type { DialogContextState } from '@baishou/ui'

export type DiaryLeaveDecision = 'leave' | 'save-and-leave' | 'stay'

export async function promptDiaryEditorLeaveDecision(
  dialog: Pick<DialogContextState, 'choose' | 'confirm'>,
  t: TFunction
): Promise<DiaryLeaveDecision> {
  if (typeof dialog.choose === 'function') {
    const choice = await dialog.choose(
      t('common.confirm_leave', '未保存的修改'),
      [
        {
          value: 'save',
          label: t('diary.save_and_leave', '保存并离开'),
          description: t('diary.save_and_leave_desc', '保存当前修改并返回列表')
        },
        {
          value: 'discard',
          label: t('diary.discard_and_leave', '放弃修改'),
          description: t('diary.discard_and_leave_desc', '丢弃刚才未保存的修改并直接返回'),
          destructive: true
        }
      ],
      t('diary.editor_leave_choose_message', '当前日记有尚未保存的更改，离开前要如何处理？')
    )
    if (!choice) return 'stay'
    return choice === 'save' ? 'save-and-leave' : 'leave'
  }

  const ok = await dialog.confirm(
    t(
      'diary.editor_leave_confirm',
      '当前有尚未保存的文字，如果强行退出，将不会保存刚才键入的内容。确定要丢弃并离开吗？'
    ),
    t('common.confirm_leave', '确认离开')
  )
  return ok ? 'leave' : 'stay'
}
