import type { TFunction } from 'i18next'
import {
  isDiskFullError,
  resolveBaiShouCloudDownloadTrafficError,
  type ResolveDownloadTrafficErrorOptions
} from '@baishou/shared'

export function friendlySyncError(
  msg: string,
  t: TFunction,
  options?: ResolveDownloadTrafficErrorOptions
): string {
  if (!msg) return t('data_sync.sync_failed_generic', 'Sync failed')
  let cleanMsg = msg.replace(/^Error:\s*/i, '')
  cleanMsg = cleanMsg.replace(/^Error invoking remote method '.*?':\s*/i, '')

  if (cleanMsg.includes('SyncIpcTimeoutError') || cleanMsg.includes('SyncIpcStallError')) {
    return t('data_sync.sync_timeout_failed', {
      max: 3,
      defaultValue: '同步请求超时，已重试 3 次仍未响应，请检查网络连接后重试'
    })
  }
  if (cleanMsg.includes('SyncInProgressError') || cleanMsg.includes('already in progress')) {
    return t('data_sync.error_in_progress', 'Sync is already in progress. Please wait.')
  }
  if (cleanMsg.includes('not initialized') || cleanMsg.includes('Please update config first')) {
    return t(
      'data_sync.error_not_initialized',
      'Sync service is not initialized. Please save your connection settings first.'
    )
  }
  if (cleanMsg.includes('S3NotConfiguredError')) {
    return t(
      'data_sync.error_not_configured',
      'Sync is not enabled or configuration is incomplete.'
    )
  }
  if (cleanMsg.includes('InvalidAccessKeyId')) {
    return t(
      'data_sync.error_invalid_access_key',
      'Access Key is invalid or expired. Please update your credentials.'
    )
  }
  if (
    cleanMsg.includes('SignatureDoesNotMatch') ||
    (cleanMsg.includes('signature') && cleanMsg.includes('does not match'))
  ) {
    return t(
      'data_sync.error_invalid_secret',
      'Secret Key is invalid. Please update your credentials.'
    )
  }
  if (cleanMsg.includes('AccessDenied')) {
    return t(
      'data_sync.error_access_denied',
      'Access denied. Please check bucket permissions or credentials.'
    )
  }
  if (cleanMsg.includes('NoSuchBucket')) {
    return t('data_sync.error_no_bucket', 'Bucket does not exist. Please check the bucket name.')
  }
  if (cleanMsg.includes('ENOTFOUND') || cleanMsg.includes('getaddrinfo')) {
    return t(
      'data_sync.error_dns',
      'Unable to resolve hostname. Please check the endpoint and network.'
    )
  }
  if (cleanMsg.includes('ECONNREFUSED')) {
    return t(
      'data_sync.error_conn_refused',
      'Connection refused. Please check the endpoint and service status.'
    )
  }
  if (isDiskFullError(cleanMsg)) {
    return t(
      'data_sync.error_disk_full',
      '磁盘空间不足，请清理空间后重试。Git 同步与数据导出都需要足够的可用磁盘空间。'
    )
  }
  if (
    cleanMsg.includes('SYNC_STORAGE_QUOTA_EXCEEDED') ||
    cleanMsg.includes('STORAGE_QUOTA_EXCEEDED')
  ) {
    return t(
      'data_sync.error_cloud_storage_quota_exceeded',
      '云端主存储空间已满，无法继续上传新文件。请清理不需要的云端附件或前往会员中心升级套餐。'
    )
  }
  if (
    cleanMsg.includes('SYNC_DOWNLOAD_TRAFFIC_EXCEEDED') ||
    cleanMsg.includes('DOWNLOAD_TRAFFIC_EXCEEDED')
  ) {
    return resolveBaiShouCloudDownloadTrafficError(cleanMsg, t, options)
  }
  if (cleanMsg.includes('BILLING_ADDON_REQUIRES_MEMBERSHIP')) {
    return t(
      'data_sync.error_cloud_addon_requires_membership',
      '需先开通或处于 30 天只读宽限期内方可购买下载流量加油包；超过 30 天宽限期或未开通会员请先购买或续费基础套餐。'
    )
  }
  if (cleanMsg.includes('SUBSCRIPTION_EXPIRED_READONLY')) {
    return t(
      'data_sync.error_cloud_subscription_readonly',
      '云同步会员已到期，当前处于 30 天只读宽限期（支持拉取、查看历史版本与下载备份，暂停上传修改；可用有效加油包补充流量，逾期后将停止云端访问并进入自动清理队列，最晚于 7 天内清理完毕），续费后即可立即恢复上传。'
    )
  }
  if (cleanMsg.includes('SUBSCRIPTION_FROZEN')) {
    return t(
      'data_sync.error_cloud_subscription_frozen',
      '云同步会员已超过 30 天宽限期，当前已停止全部云端访问并进入自动清理队列（7 天内完成清除）；在清除完成前续费即可恢复完整同步。'
    )
  }
  if (cleanMsg.includes('SUBSCRIPTION_REQUIRED')) {
    return t(
      'data_sync.error_cloud_subscription_required',
      '尚未开通白守云同步会员或会员已失效，请先前往会员中心开通订阅或兑换卡密。'
    )
  }
  if (cleanMsg.includes('FILE_TOO_LARGE_FOR_PLAN')) {
    return t(
      'data_sync.error_cloud_file_too_large',
      '单个文件大小超出当前会员套餐上限，请压缩附件体积或升级更高档位会员套餐。'
    )
  }
  if (cleanMsg.includes('E2EE_MASTER_KEY_REQUIRED')) {
    return t(
      'data_sync.error_cloud_e2ee_key_required',
      '尚未初始化端到端零知识加密主密钥，请先设置同步主密码完成加密初始化后再试。'
    )
  }
  if (cleanMsg.includes('DEVICE_REVOKED')) {
    return t(
      'data_sync.error_cloud_device_revoked',
      '当前设备已被远程移除下线或登录凭证已失效，请重新登录云同步账号。'
    )
  }
  if (cleanMsg.includes('DEVICE_LIMIT_EXCEEDED')) {
    return t(
      'data_sync.error_cloud_device_limit_exceeded',
      '当前账号同时在线的同步设备数已达套餐上限，请在设备管理中移除旧设备或升级套餐。'
    )
  }
  if (
    cleanMsg.includes('AUTH_TOKEN_EXPIRED') ||
    cleanMsg.includes('AUTH_REFRESH_TOKEN_INVALID') ||
    cleanMsg.includes('AUTH_UNAUTHORIZED')
  ) {
    return t('data_sync.error_cloud_auth_expired', '云同步登录状态已过期，请重新登录账号后再试。')
  }
  if (cleanMsg.includes('SYNC_REVISION_CONFLICT')) {
    return t(
      'data_sync.error_cloud_revision_conflict',
      '检测到云端同一文件刚刚被其他设备更新（版本冲突），已自动保护本地修改，请重新执行一次同步完成合并。'
    )
  }
  if (cleanMsg.includes('SyncDivergenceExceededError')) {
    const match = cleanMsg.match(/divergence (\d+)% exceeds limit (\d+)%/)
    if (match) {
      return t('data_sync.error_divergence_exceeded', {
        divergence: match[1],
        limit: match[2]
      })
    }
    return t('data_sync.error_divergence_exceeded_generic')
  }
  if (cleanMsg.includes('SyncDeletePropagationBlockedError')) {
    if (cleanMsg.includes('local_data_loss')) {
      return t('data_sync.error_delete_propagation_local_data_loss')
    }
    return t('data_sync.error_delete_propagation_mass_delete')
  }
  return t('data_sync.error_sync_failed_with_msg', 'Sync failed: {{msg}}', { msg: cleanMsg })
}
