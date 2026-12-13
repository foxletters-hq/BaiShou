import type { TFunction } from 'i18next'
import type { SyncConfig } from '@baishou/core-mobile'
import { isRemoteCloudSyncConfigured } from '@baishou/shared'

export async function ensureCloudSyncTargetReady(params: {
  syncConfig: SyncConfig
  t: TFunction
  confirm: (
    message: string,
    options?: {
      title?: string
      confirmText?: string
      cancelText?: string
    }
  ) => Promise<boolean>
  openSettings: () => void
}): Promise<boolean> {
  const { syncConfig, t, confirm, openSettings } = params

  if (syncConfig.target === 'local') {
    const confirmed = await confirm(
      t(
        'data_sync.target_local_dialog_desc',
        '当前备份目标为本地存储，尚未配置云端存储。\n\n• 如需备份至云端，请前往「备份设置」配置 WebDAV 或 S3。\n• 如需导出到本机，可切换至「本地备份」标签页。'
      ),
      {
        title: t('data_sync.cloud_backup_not_configured', '未配置云端存储'),
        confirmText: t('data_sync.sync_settings_button', '备份设置'),
        cancelText: t('common.cancel', '取消')
      }
    )
    if (confirmed) openSettings()
    return false
  }

  if (!isRemoteCloudSyncConfigured(syncConfig)) {
    const confirmed = await confirm(
      t(
        'data_sync.cloud_config_incomplete_confirm',
        '云端存储配置信息不完整，无法开始备份。是否前往完善配置？'
      ),
      {
        title: t('data_sync.cloud_config_incomplete_title', '配置不完整'),
        confirmText: t('data_sync.sync_settings_button', '备份设置'),
        cancelText: t('common.cancel', '取消')
      }
    )
    if (confirmed) openSettings()
    return false
  }

  return true
}
