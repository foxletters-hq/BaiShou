import type { TFunction } from 'i18next'
import { normalizeBaiShouCloudClientErrorMessage } from './baishou-cloud-api.client'
import { resolveBaiShouCloudOversizedFilesError } from './baishou-cloud-oversized.util'

export * from './baishou-cloud-oversized.util'

export interface BaiShouCloudErrorDescriptor {
  readonly codes: readonly string[]
  readonly key: string
  readonly fallback: string
}

const BAISHOU_CLOUD_HTTP_PREFIX_RE =
  /^\[BaiShouCloud\]\s+(?:GET|POST|PUT|PATCH|DELETE)\s+\S+\s+(?:failed\s+)?\((\d+)(?:\s+([A-Z0-9_]+))?\):\s*/i

const BAISHOU_CLOUD_CODE_IN_HTTP_RE =
  /\[BaiShouCloud\]\s+(?:GET|POST|PUT|PATCH|DELETE)\s+\S+\s+(?:failed\s+)?\(\d+\s+([A-Z0-9_]+)\)/i

const BAISHOU_CLOUD_REQ_ID_SUFFIX_RE = /\s*\[reqId=[^\]]+\]\s*$/i

/**
 * 白守官方云已知业务错误码与 i18n 文案映射表。
 * 与增量同步、30 天历史版本时光机及日记历史弹窗共用，避免多处重复维护错误码分支。
 */
export const BAISHOU_CLOUD_ERROR_DESCRIPTORS: readonly BaiShouCloudErrorDescriptor[] = [
  {
    codes: ['SYNC_STORAGE_QUOTA_EXCEEDED', 'STORAGE_QUOTA_EXCEEDED'],
    key: 'data_sync.error_cloud_storage_quota_exceeded',
    fallback: '云端主存储空间已满，请升级更高容量套餐或清理历史数据后再试。'
  },
  {
    codes: ['SYNC_DOWNLOAD_TRAFFIC_EXCEEDED', 'DOWNLOAD_TRAFFIC_EXCEEDED'],
    key: 'data_sync.error_cloud_download_traffic_exceeded',
    fallback:
      '当月云同步下行流量已用尽，暂时无法下载云端文件。可前往会员中心购买 ¥5/10GB 独立流量加油包（账面 30 天有效，不延长订阅或只读宽限期）或升级套餐。'
  },
  {
    codes: ['BILLING_ADDON_REQUIRES_MEMBERSHIP'],
    key: 'data_sync.error_cloud_addon_requires_membership',
    fallback:
      '需先开通或处于 30 天只读宽限期内方可购买下载流量加油包；超过 30 天宽限期或未开通会员请先购买或续费基础套餐。'
  },
  {
    codes: ['SUBSCRIPTION_EXPIRED_READONLY'],
    key: 'data_sync.error_cloud_subscription_readonly',
    fallback:
      '云同步会员已到期，当前处于 30 天只读宽限期（支持拉取、查看历史版本与下载备份，暂停上传修改；可用有效加油包补充流量，逾期后将停止云端访问并进入自动清理队列，最晚于 7 天内清理完毕），续费后即可立即恢复上传。'
  },
  {
    codes: ['SUBSCRIPTION_FROZEN'],
    key: 'data_sync.error_cloud_subscription_frozen',
    fallback:
      '云同步会员已超过 30 天宽限期，当前已停止全部云端访问并进入自动清理队列（7 天内完成清除）；在清除完成前续费即可恢复完整同步。'
  },
  {
    codes: ['SUBSCRIPTION_REQUIRED'],
    key: 'data_sync.error_cloud_subscription_required',
    fallback: '尚未开通有效云同步订阅，或会员已过期。请前往官方云设置开通或续费后再试。'
  },
  {
    codes: ['FILE_TOO_LARGE_FOR_PLAN'],
    key: 'data_sync.error_cloud_file_too_large',
    fallback: '单个文件体积超出当前会员套餐上限，请升级套餐或移除超大附件后再试。'
  },
  {
    codes: ['E2EE_MASTER_KEY_REQUIRED'],
    key: 'data_sync.error_cloud_e2ee_key_required',
    fallback: '当前设备尚未设置或解锁云同步加密密码，请前往官方云设置完成验证。'
  },
  {
    codes: ['DEVICE_REVOKED'],
    key: 'data_sync.error_cloud_device_revoked',
    fallback: '当前设备授权已被远程移除下线，请重新登录官方云账号。'
  },
  {
    codes: ['DEVICE_LIMIT_EXCEEDED'],
    key: 'data_sync.error_cloud_device_limit_exceeded',
    fallback: '当前账号同时在线设备数已达当前套餐上限，请前往设备管理移除闲置设备或升级套餐。'
  },
  {
    codes: ['AUTH_TOKEN_EXPIRED', 'AUTH_REFRESH_TOKEN_INVALID', 'AUTH_UNAUTHORIZED'],
    key: 'data_sync.error_cloud_auth_expired',
    fallback: '云同步登录状态已过期，请重新登录账号后再试。'
  },
  {
    codes: ['SYNC_REVISION_CONFLICT'],
    key: 'data_sync.error_cloud_revision_conflict',
    fallback: '云端同步版本冲突，请稍后重试。'
  },
  {
    codes: ['SYNC_VERSION_NOT_FOUND', 'VERSION_NOT_FOUND'],
    key: 'official_cloud.err_version_not_found',
    fallback: '该云端历史版本快照不存在或已超过 30 天保留期被清理'
  },
  {
    codes: ['SYNC_FILE_NOT_FOUND', 'FILE_NOT_FOUND'],
    key: 'official_cloud.err_cloud_file_not_found',
    fallback: '云端未找到对应文件，可能尚未完成同步或已被清理'
  },
  {
    codes: ['SYNC_UPLOAD_SESSION_EXPIRED'],
    key: 'official_cloud.err_upload_session_expired',
    fallback: '本次上传会话已过期，请重新触发同步'
  },
  {
    codes: ['ACCOUNT_SUSPENDED'],
    key: 'official_cloud.err_account_suspended',
    fallback: '当前账号已被暂停使用，请联系官方客服协助核查'
  },
  {
    codes: ['BILLING_PLAN_DOWNGRADE_FORBIDDEN'],
    key: 'official_cloud.err_plan_downgrade_forbidden',
    fallback: '当前订阅有效期内暂不支持降级套餐，到期后可自由切换更低档位'
  },
  {
    codes: ['BILLING_MONTHLY_REFUND_LIMIT_EXCEEDED'],
    key: 'official_cloud.err_monthly_refund_limit',
    fallback: '本月退款次数已达风控上限，当月暂停创建新订单'
  },
  {
    codes: ['AUTH_EMAIL_ALREADY_REGISTERED'],
    key: 'official_cloud.err_email_already_registered',
    fallback: '该邮箱已注册白守云账号，请直接登录或通过忘记密码重设密码'
  }
]

function getRawErrorText(err: unknown): string {
  if (typeof err === 'string') return err
  if (err instanceof Error) return err.message || ''
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message
    return typeof msg === 'string' ? msg : ''
  }
  return ''
}

/**
 * 从错误对象（如 `BaiShouCloudApiError`）或 `[BaiShouCloud] ... (403 SUBSCRIPTION_REQUIRED)` 消息中提取错误码。
 */
export function extractBaiShouCloudErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const rawCode = (err as { code?: unknown }).code
    if (typeof rawCode === 'string' && rawCode.trim().length > 0) {
      return rawCode.trim().toUpperCase()
    }
  }
  const rawMsg = getRawErrorText(err)
  const httpMatch = BAISHOU_CLOUD_CODE_IN_HTTP_RE.exec(rawMsg)
  if (httpMatch?.[1]) {
    return httpMatch[1].toUpperCase()
  }
  for (const descriptor of BAISHOU_CLOUD_ERROR_DESCRIPTORS) {
    for (const code of descriptor.codes) {
      if (rawMsg.includes(code)) {
        return code
      }
    }
  }
  return ''
}

const READONLY_GRACE_TRAFFIC_HINT_RE =
  /只读宽限期|唯讀寬限期|不延长.*宽限期|不延長.*寬限期|read-only grace|does not extend.*grace|読み取り専用猶予期間/i

export interface ResolveDownloadTrafficErrorOptions {
  isReadonlyGrace?: boolean
  readonlyDeadline?: string | null
}

/**
 * 精细化转换 `DOWNLOAD_TRAFFIC_EXCEEDED` / `SYNC_DOWNLOAD_TRAFFIC_EXCEEDED` 友好错误文案：
 * - 若服务端已返回包含只读宽限期截止时间或“不延长只读宽限期”的具体提示，优先保留服务端精细说明，避免生硬覆盖为“30 天有效”；
 * - 若客户端识别当前处于只读宽限期，使用专用只读宽限期加油包边界提示；
 * - 其余场景使用明确标注“账面 30 天有效，不延长订阅或只读宽限期”的通用提示。
 */
export function resolveBaiShouCloudDownloadTrafficError(
  rawOrErr: unknown,
  t: TFunction,
  options?: ResolveDownloadTrafficErrorOptions
): string {
  const rawMsg = getRawErrorText(rawOrErr)
  const normalized = normalizeBaiShouCloudClientErrorMessage(rawOrErr, rawMsg).trim()
  const serverDetail = normalized.replace(BAISHOU_CLOUD_HTTP_PREFIX_RE, '').trim()

  if (serverDetail && READONLY_GRACE_TRAFFIC_HINT_RE.test(serverDetail)) {
    return serverDetail
  }

  const deadline = options?.readonlyDeadline?.trim()
  if (options?.isReadonlyGrace) {
    if (deadline) {
      return t(
        'data_sync.error_cloud_download_traffic_exceeded_readonly_until',
        '云同步下行流量已用尽，暂时无法下载云端文件。当前处于只读宽限期（至 {{deadline}} 截止），可购买 ¥5/10GB 独立流量加油包补充下载额度（不延长只读宽限期与数据清理时间，请在截止前完成下载备份），或直接续费会员。',
        { deadline }
      )
    }
    return t(
      'data_sync.error_cloud_download_traffic_exceeded_readonly',
      '云同步下行流量已用尽，暂时无法下载云端文件。当前处于只读宽限期，可购买 ¥5/10GB 独立流量加油包紧急补充下载额度（加油包不延长只读宽限期与数据清理时间，请在宽限期截止前完成下载备份），或直接续费会员恢复完整权益。'
    )
  }

  return t(
    'data_sync.error_cloud_download_traffic_exceeded',
    '当月云同步下行流量已用尽，暂时无法下载云端文件。可前往会员中心购买 ¥5/10GB 独立流量加油包（账面 30 天有效，不延长订阅或只读宽限期）或升级套餐。'
  )
}

/**
 * 将白守官方云已知业务错误码、超时或加密解密错误映射为友好的多语言提示；
 * 若未命中任何已知分类则返回 `null`，由调用方决定是否使用原始消息或外层上下文兜底。
 */
export function resolveBaiShouCloudKnownErrorMessage(
  err: unknown,
  t: TFunction,
  options?: ResolveDownloadTrafficErrorOptions
): string | null {
  const code = extractBaiShouCloudErrorCode(err)
  if (code === 'DOWNLOAD_TRAFFIC_EXCEEDED' || code === 'SYNC_DOWNLOAD_TRAFFIC_EXCEEDED') {
    return resolveBaiShouCloudDownloadTrafficError(err, t, options)
  }
  if (code === 'FILE_TOO_LARGE_FOR_PLAN') {
    return resolveBaiShouCloudOversizedFilesError(
      err,
      t,
      '单个文件体积超出当前会员套餐上限，请升级套餐或移除超大附件后再试。'
    )
  }
  if (code) {
    for (const descriptor of BAISHOU_CLOUD_ERROR_DESCRIPTORS) {
      if (descriptor.codes.includes(code)) {
        return t(descriptor.key, descriptor.fallback)
      }
    }
  }

  const rawMsg = getRawErrorText(err)
  if (
    rawMsg.includes('Unsupported state or unable to authenticate data') ||
    rawMsg.toLowerCase().includes('unable to authenticate data')
  ) {
    return t(
      'official_cloud.err_version_decrypt_failed',
      '历史版本解密失败，请确认本机已验证正确的云同步加密密码'
    )
  }

  if (
    code === 'NETWORK_UNREACHABLE' ||
    /TypeError:\s*fetch failed|Network request failed|Failed to fetch/i.test(rawMsg)
  ) {
    return t(
      'official_cloud.err_cloud_network_unreachable',
      '无法连接白守云服务，请检查当前网络连接或确认服务端已启动'
    )
  }

  if (/\bAbortError\b|timed out|The operation was aborted/i.test(rawMsg)) {
    return t('official_cloud.err_cloud_request_timeout', '请求白守云服务超时，请检查网络连接后重试')
  }

  return null
}

/**
 * 为白守云历史版本时光机、日记历史弹窗等官方云交互操作生成可读错误提示：
 * 1. 优先命中 `resolveBaiShouCloudKnownErrorMessage`（支持 `BaiShouCloudApiError.code` 与 IPC 透传错误码）；
 * 2. 剥离 Electron IPC 前缀与 `[BaiShouCloud] METHOD /path failed (status CODE): ` 技术调试前缀；
 * 3. 过滤空串、`HTTP 500`、`CLOUD_IPC_FAILED` 等无意义占位符并回落到上下文友好兜底文案。
 */
export function formatBaiShouCloudOperationError(
  err: unknown,
  t: TFunction,
  fallbackMsg: string,
  options?: ResolveDownloadTrafficErrorOptions
): string {
  const known = resolveBaiShouCloudKnownErrorMessage(err, t, options)
  if (known) return known

  const normalized = normalizeBaiShouCloudClientErrorMessage(err, '').trim()
  const cleaned = normalized
    .replace(BAISHOU_CLOUD_HTTP_PREFIX_RE, '')
    .replace(BAISHOU_CLOUD_REQ_ID_SUFFIX_RE, '')
    .trim()
  if (!cleaned || cleaned === 'CLOUD_IPC_FAILED' || /^HTTP\s+\d{3}$/i.test(cleaned)) {
    return fallbackMsg
  }
  return cleaned
}
