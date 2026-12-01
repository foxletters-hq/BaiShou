import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import { BaiShouCloudApiError } from '../baishou-cloud-api.client'
import { isBaiShouCloudAddonPlanId } from '../baishou-cloud-account.types'
import {
  extractBaiShouCloudErrorCode,
  formatBaiShouCloudOperationError,
  resolveBaiShouCloudKnownErrorMessage
} from '../baishou-cloud-error.util'

const mockT = ((_key: string, defaultValue?: string) =>
  defaultValue ?? _key) as unknown as TFunction

describe('baishou-cloud-error.util', () => {
  it('extracts and localizes BaiShouCloudApiError codes (without embedding code in message)', () => {
    const subRequired = new BaiShouCloudApiError(
      403,
      'SUBSCRIPTION_REQUIRED',
      '尚未开通白守云同步会员或数据已过期清理'
    )
    expect(extractBaiShouCloudErrorCode(subRequired)).toBe('SUBSCRIPTION_REQUIRED')
    expect(resolveBaiShouCloudKnownErrorMessage(subRequired, mockT)).toContain('尚未开通')
    expect(formatBaiShouCloudOperationError(subRequired, mockT, 'fallback')).toContain('尚未开通')

    const frozen = new BaiShouCloudApiError(
      403,
      'SUBSCRIPTION_FROZEN',
      '已超过 30 天宽限期并进入自动清理队列'
    )
    expect(formatBaiShouCloudOperationError(frozen, mockT, 'fallback')).toContain('自动清理队列')

    const addonGate = new BaiShouCloudApiError(400, 'BILLING_ADDON_REQUIRES_MEMBERSHIP', 'blocked')
    expect(formatBaiShouCloudOperationError(addonGate, mockT, 'fallback')).toContain(
      '30 天只读宽限期内方可购买下载流量加油包'
    )

    const readonly = new BaiShouCloudApiError(403, 'SUBSCRIPTION_EXPIRED_READONLY', 'readonly')
    const readonlyMsg = formatBaiShouCloudOperationError(readonly, mockT, 'fallback')
    expect(readonlyMsg).toContain('只读宽限期')
    expect(readonlyMsg).toContain('进入自动清理队列，最晚于 7 天内清理完毕')
    expect(readonlyMsg).not.toContain('7 天内进入自动清理队列')

    const traffic = new BaiShouCloudApiError(403, 'DOWNLOAD_TRAFFIC_EXCEEDED', 'quota exceeded')
    expect(formatBaiShouCloudOperationError(traffic, mockT, 'fallback')).toContain('下行流量已用尽')

    const versionMissing = new BaiShouCloudApiError(404, 'SYNC_VERSION_NOT_FOUND', 'missing')
    expect(formatBaiShouCloudOperationError(versionMissing, mockT, 'fallback')).toContain(
      '30 天保留期'
    )
  })

  it('extracts and localizes IPC-forwarded IncrementalBaiShouCloudClient HTTP error strings', () => {
    const ipcWrapped = new Error(
      "Error invoking remote method 'baishouCloud:listCloudDiaryCandidates': Error: [BaiShouCloud] GET /v1/sync/files?limit=200 failed (403 SUBSCRIPTION_REQUIRED): 尚未开通白守云同步会员或数据已过期清理"
    )
    expect(extractBaiShouCloudErrorCode(ipcWrapped)).toBe('SUBSCRIPTION_REQUIRED')
    expect(formatBaiShouCloudOperationError(ipcWrapped, mockT, 'fallback')).toContain('尚未开通')

    const authExpired = new Error(
      '[BaiShouCloud] GET /v1/sync/versions?filePath=a.md failed (401 AUTH_TOKEN_EXPIRED): expired'
    )
    expect(formatBaiShouCloudOperationError(authExpired, mockT, 'fallback')).toContain(
      '登录状态已过期'
    )
  })

  it('localizes decryption and network errors and strips raw [BaiShouCloud] HTTP prefix for unknown codes', () => {
    const decryptErr = new Error('Unsupported state or unable to authenticate data')
    expect(formatBaiShouCloudOperationError(decryptErr, mockT, 'fallback')).toContain(
      '历史版本解密失败'
    )

    const fetchErr = new Error('TypeError: fetch failed')
    expect(formatBaiShouCloudOperationError(fetchErr, mockT, 'fallback')).toContain(
      '无法连接白守云服务'
    )

    const unknownApiErr = new Error(
      '[BaiShouCloud] GET /v1/sync/versions?filePath=x failed (400 INVALID_PATH): 路径格式无效'
    )
    expect(formatBaiShouCloudOperationError(unknownApiErr, mockT, 'fallback')).toBe('路径格式无效')

    const mobileSubRequired = new Error(
      '[BaiShouCloud] GET /v1/sync/head (403 SUBSCRIPTION_REQUIRED): 尚未开通白守云同步会员 [reqId=mob_req_123]'
    )
    expect(extractBaiShouCloudErrorCode(mobileSubRequired)).toBe('SUBSCRIPTION_REQUIRED')
    const formattedSub = formatBaiShouCloudOperationError(mobileSubRequired, mockT, 'fallback')
    expect(formattedSub).toContain('尚未开通')
    expect(formattedSub).not.toContain('[BaiShouCloud]')
    expect(formattedSub).not.toContain('[reqId=')

    const mobileUnknownWithReqId = new Error(
      '[BaiShouCloud] POST /v1/sync/commit (400 CUSTOM_ERR): 自定义业务提示 [reqId=mob_req_456]'
    )
    expect(formatBaiShouCloudOperationError(mobileUnknownWithReqId, mockT, 'fallback')).toBe(
      '自定义业务提示'
    )

    expect(formatBaiShouCloudOperationError(new Error('HTTP 500'), mockT, '查询失败')).toBe(
      '查询失败'
    )
    expect(formatBaiShouCloudOperationError('CLOUD_IPC_FAILED', mockT, '操作失败')).toBe('操作失败')
  })

  it('localizes upload session expiry, account suspension, plan downgrade and refund-limit errors and classifies addon plan IDs', () => {
    expect(
      formatBaiShouCloudOperationError(
        new BaiShouCloudApiError(410, 'SYNC_UPLOAD_SESSION_EXPIRED', 'expired'),
        mockT,
        'fallback'
      )
    ).toContain('上传会话已过期')

    expect(
      formatBaiShouCloudOperationError(
        new BaiShouCloudApiError(403, 'ACCOUNT_SUSPENDED', 'suspended'),
        mockT,
        'fallback'
      )
    ).toContain('暂停使用')

    expect(
      formatBaiShouCloudOperationError(
        new BaiShouCloudApiError(400, 'BILLING_PLAN_DOWNGRADE_FORBIDDEN', 'forbidden'),
        mockT,
        'fallback'
      )
    ).toContain('不支持降级')

    expect(
      formatBaiShouCloudOperationError(
        new BaiShouCloudApiError(403, 'BILLING_MONTHLY_REFUND_LIMIT_EXCEEDED', 'limit'),
        mockT,
        'fallback'
      )
    ).toContain('退款次数')

    expect(isBaiShouCloudAddonPlanId('addon_download_10gb')).toBe(true)
    expect(isBaiShouCloudAddonPlanId('addon-gift-10gb')).toBe(true)
    expect(isBaiShouCloudAddonPlanId('breeze_monthly')).toBe(false)
    expect(isBaiShouCloudAddonPlanId(null)).toBe(false)
  })
})
