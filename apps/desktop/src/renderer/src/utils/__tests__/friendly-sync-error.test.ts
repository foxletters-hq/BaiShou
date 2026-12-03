import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import { friendlySyncError } from '../friendly-sync-error'

const fallbackT = ((key: string, defaultValueOrOpts?: unknown) => {
  if (typeof defaultValueOrOpts === 'string') return defaultValueOrOpts
  if (
    defaultValueOrOpts &&
    typeof defaultValueOrOpts === 'object' &&
    'defaultValue' in defaultValueOrOpts &&
    typeof (defaultValueOrOpts as { defaultValue?: unknown }).defaultValue === 'string'
  ) {
    return (defaultValueOrOpts as { defaultValue: string }).defaultValue
  }
  return key
}) as unknown as TFunction

describe('friendlySyncError (BaiShou-Cloud error code localization)', () => {
  it('maps both STORAGE_QUOTA_EXCEEDED and SYNC_STORAGE_QUOTA_EXCEEDED to Chinese quota guidance', () => {
    const prepErr =
      'Error: Three-way sync failed ([STORAGE_QUOTA_EXCEEDED] Error: [BaiShouCloud] POST /v1/sync/upload-prepare failed (403 STORAGE_QUOTA_EXCEEDED): 主空间已满)'
    const completeErr =
      'Error: Three-way sync failed ([SYNC_STORAGE_QUOTA_EXCEEDED] Error: [BaiShouCloud] POST /v1/sync/upload-complete failed (403 SYNC_STORAGE_QUOTA_EXCEEDED): 主空间已满)'

    expect(friendlySyncError(prepErr, fallbackT)).toContain('云端主存储空间已满')
    expect(friendlySyncError(completeErr, fallbackT)).toContain('云端主存储空间已满')
  })

  it('maps DOWNLOAD_TRAFFIC_EXCEEDED to Chinese traffic add-on pack (¥5/10GB) guidance', () => {
    const msg =
      'Error: [BaiShouCloud] POST /v1/sync/download-url failed (429 DOWNLOAD_TRAFFIC_EXCEEDED): 当月下行流量已耗尽'
    const translated = friendlySyncError(msg, fallbackT)
    expect(translated).toContain('下行流量已用尽')
    expect(translated).toContain('¥5/10GB')
    expect(translated).toContain('30 天有效')
  })

  it('maps readonly grace period, cleanup queue period, subscription required, addon gate, file size, E2EE key, device revoked and 409 conflict', () => {
    const readonlyMsg = friendlySyncError('403 SUBSCRIPTION_EXPIRED_READONLY', fallbackT)
    expect(readonlyMsg).toContain('只读宽限期')
    expect(readonlyMsg).toContain('进入自动清理队列')
    expect(readonlyMsg).toContain('最晚于 7 天内清理完毕')
    expect(readonlyMsg).not.toMatch(/在?\s*7\s*天内进入/)
    expect(friendlySyncError('403 SUBSCRIPTION_FROZEN', fallbackT)).toContain('自动清理队列')
    expect(friendlySyncError('403 SUBSCRIPTION_FROZEN', fallbackT)).toContain('7 天内完成清除')
    expect(friendlySyncError('400 BILLING_ADDON_REQUIRES_MEMBERSHIP', fallbackT)).toContain(
      '30 天只读宽限期内方可购买下载流量加油包'
    )
    expect(friendlySyncError('403 SUBSCRIPTION_REQUIRED', fallbackT)).toContain('尚未开通')
    expect(friendlySyncError('403 FILE_TOO_LARGE_FOR_PLAN', fallbackT)).toContain(
      '超出当前会员套餐上限'
    )
    expect(friendlySyncError('403 E2EE_MASTER_KEY_REQUIRED', fallbackT)).toContain(
      '零知识加密主密钥'
    )
    expect(friendlySyncError('401 DEVICE_REVOKED', fallbackT)).toContain('远程移除下线')
    expect(friendlySyncError('403 DEVICE_LIMIT_EXCEEDED', fallbackT)).toContain(
      '设备数已达套餐上限'
    )
    expect(friendlySyncError('401 AUTH_TOKEN_EXPIRED', fallbackT)).toContain('登录状态已过期')
    expect(friendlySyncError('409 SYNC_REVISION_CONFLICT', fallbackT)).toContain('版本冲突')
  })

  it('displays exact oversized file path and MB size when SyncOversizedFilesError crosses Electron IPC', () => {
    const ipcMsg =
      "Error invoking remote method 'incrementalSync:orchestratedSync': SyncOversizedFilesError: [FILE_TOO_LARGE_FOR_PLAN] 其余文件已同步完成；以下文件超出当前套餐单文件上限未上传：Personal/Sessions/01f929d0-demo.json (107.2 MB / 上限 100 MB)，请移除超大文件或升级套餐"
    expect(friendlySyncError(ipcMsg, fallbackT)).toBe(
      '其余文件已同步完成；以下文件超出当前套餐单文件上限未上传：Personal/Sessions/01f929d0-demo.json (107.2 MB / 上限 100 MB)，请移除超大文件或升级套餐'
    )
  })
})
