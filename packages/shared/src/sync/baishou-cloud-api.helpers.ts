import {
  DEFAULT_BAISHOU_CLOUD_API_URL,
  type BaiShouCloudCreateCheckoutInput,
  type BaiShouCloudOrderRecordDto
} from './baishou-cloud-account.types'
import { createBaiShouCloudRequestId } from './baishou-cloud-trace.util'

export interface BaiShouCloudApiEnvelope<T> {
  ok?: boolean
  success?: boolean
  data?: T
  error?: {
    code?: string
    message?: string
    details?: unknown
  }
}

export interface BaiShouCloudRequestErrorInfo {
  method: string
  path: string
  status: number
  code: string
  requestId?: string
  durationMs: number
}

export class BaiShouCloudApiError extends Error {
  public readonly status: number
  public readonly code: string
  public readonly requestId?: string

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message)
    this.name = 'BaiShouCloudApiError'
    this.status = status
    this.code = code
    if (requestId !== undefined) {
      this.requestId = requestId
    }
  }
}

const TERMINAL_AUTH_REVOKED_CODES = new Set([
  'DEVICE_REVOKED',
  'AUTH_REFRESH_TOKEN_INVALID',
  'TOKEN_REVOKED',
  'SESSION_REVOKED',
  'SESSION_EXPIRED'
])

/** 判断错误码是否为不可通过 refresh 恢复的终态鉴权失效码。 */
export function isBaiShouCloudTerminalAuthCode(code?: string | null): boolean {
  const norm = (code ?? '').trim().toUpperCase()
  return TERMINAL_AUTH_REVOKED_CODES.has(norm)
}

/** 严格限定仅 `401` 鉴权错误码返回 `true`，任何 `403`/`429`/`5xx`/`0` 一律不误登出。 */
export function shouldRevokeBaiShouCloudAuth(status: number, code?: string | null): boolean {
  if (status !== 401) return false
  const norm = (code ?? '').trim().toUpperCase()
  if (norm === 'AUTH_INVALID_CREDENTIALS' || norm === 'PAYMENT_SIGNATURE_INVALID') {
    return false
  }
  if (norm === '' || norm === 'HTTP_ERROR' || isBaiShouCloudTerminalAuthCode(norm)) {
    return true
  }
  return norm.startsWith('AUTH_') || norm.startsWith('TOKEN_') || norm.startsWith('SESSION_')
}

/**
 * 判断 `401` 响应是否允许先尝试一次静默刷新 AccessToken。
 */
export function canRetryBaiShouCloudTokenRefresh(status: number, code?: string | null): boolean {
  return (
    status === 401 &&
    !isBaiShouCloudTerminalAuthCode(code) &&
    shouldRevokeBaiShouCloudAuth(status, code)
  )
}

export function normalizeBaiShouCloudApiBaseUrl(rawUrl?: string | null): string {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '')
  return trimmed || DEFAULT_BAISHOU_CLOUD_API_URL
}

function isLoopbackCloudEndpoint(apiBaseUrl: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(apiBaseUrl.trim())
}

export function rewriteLocalhostToIpv4Loopback(url: string): string | null {
  const match = /^http:\/\/localhost((?::\d+)?(?:\/.*)?)$/i.exec(url)
  return match ? `http://127.0.0.1${match[1]}` : null
}

export function formatBaiShouCloudNetworkError(
  err: unknown,
  apiBaseUrl: string,
  requestId?: string
): BaiShouCloudApiError {
  if (err instanceof BaiShouCloudApiError) {
    if (err.requestId === undefined && requestId !== undefined) {
      return new BaiShouCloudApiError(err.status, err.code, err.message, requestId)
    }
    return err
  }
  const rawMsg = err instanceof Error ? err.message : String(err ?? '')
  const isAbort =
    (err instanceof Error && err.name === 'AbortError') || /aborted|timed?\s*out/i.test(rawMsg)
  if (isAbort) {
    return new BaiShouCloudApiError(
      0,
      'NETWORK_TIMEOUT',
      '连接白守云服务超时，请检查当前网络后重试',
      requestId
    )
  }
  const message = isLoopbackCloudEndpoint(apiBaseUrl)
    ? `无法连接本地白守云服务（${apiBaseUrl}），请确认本地 BaiShou-Cloud 服务已启动`
    : '无法连接白守官方云服务，请检查当前网络连接或稍后重试'
  return new BaiShouCloudApiError(0, 'NETWORK_UNREACHABLE', message, requestId)
}

/**
 * 清洗 Electron `ipcRenderer.invoke` 包裹的远程方法前缀与底层 `TypeError: fetch failed` 等原生报错文本，
 * 确保桌面端与移动端统一展示清晰可读的中文提示。
 */
export function normalizeBaiShouCloudClientErrorMessage(err: unknown, fallback = ''): string {
  let msg = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  msg = msg.trim()
  while (/^Error invoking remote method '[^']+':\s*/i.test(msg)) {
    msg = msg.replace(/^Error invoking remote method '[^']+':\s*/i, '').trim()
  }
  msg = msg
    .replace(/^(?:BaiShouCloudApiError|BaiShouCloudE2eeError|TypeError|AbortError|Error):\s*/i, '')
    .trim()
  if (/^(?:fetch failed|failed to fetch|network request failed)$/i.test(msg)) {
    return '无法连接白守云服务，请检查当前网络连接或确认服务端已启动'
  }
  return msg || fallback
}

export function buildBaiShouCloudRequestHeaders(params: {
  requestId: string
  clientPlatform?: string
  clientVersion?: string
  extraHeaders?: Record<string, string>
  token?: string | null
  hasBody: boolean
}): Record<string, string> {
  const headers: Record<string, string> = { 'X-Request-Id': params.requestId }
  if (params.clientPlatform) headers['X-Client-Platform'] = params.clientPlatform
  if (params.clientVersion) headers['X-Client-Version'] = params.clientVersion
  if (params.extraHeaders) {
    for (const [key, val] of Object.entries(params.extraHeaders)) {
      if (val !== undefined && val !== '') headers[key] = val
    }
  }
  if (params.token) headers['Authorization'] = `Bearer ${params.token}`
  if (params.hasBody) headers['Content-Type'] = 'application/json'
  return headers
}

export async function parseBaiShouCloudErrorResponse(
  res: Response
): Promise<{ errCode: string; errMsg: string }> {
  let errCode = 'HTTP_ERROR'
  let errMsg = res.statusText || `请求失败 (${res.status})`
  try {
    const errJson = (await res.json()) as BaiShouCloudApiEnvelope<never>
    if (errJson?.error?.code) errCode = errJson.error.code
    if (errJson?.error?.message) errMsg = errJson.error.message
  } catch {
    // ignore non-JSON body
  }
  return { errCode, errMsg }
}

export function unwrapBaiShouCloudEnvelope<T>(json: BaiShouCloudApiEnvelope<T> | T): T {
  if (json && typeof json === 'object' && 'data' in json && json.data !== undefined) {
    return json.data as T
  }
  return json as T
}

export async function fetchBaiShouCloudWithTimeout(
  fetchFn: typeof fetch,
  targetUrl: string,
  headers: Record<string, string>,
  method: string,
  body: unknown,
  effectiveTimeoutMs: number
): Promise<Response> {
  const controller = new AbortController()
  let timedOut = false
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined
  const requestInit: RequestInit = {
    method,
    headers,
    signal: controller.signal,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  }
  const runFetch = async (): Promise<Response> => {
    try {
      return await fetchFn(targetUrl, requestInit)
    } catch (firstErr) {
      const ipv4FallbackUrl =
        !timedOut && !controller.signal.aborted ? rewriteLocalhostToIpv4Loopback(targetUrl) : null
      if (!ipv4FallbackUrl) throw firstErr
      return fetchFn(ipv4FallbackUrl, requestInit)
    }
  }
  try {
    const fetchPromise = runFetch()
    fetchPromise.catch(() => {})
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutTimer = setTimeout(() => {
        timedOut = true
        controller.abort()
        const abortErr = new Error('The operation was aborted.')
        abortErr.name = 'AbortError'
        reject(abortErr)
      }, effectiveTimeoutMs)
    })
    return await Promise.race([fetchPromise, timeoutPromise])
  } finally {
    if (timeoutTimer !== undefined) clearTimeout(timeoutTimer)
  }
}

export function resolveRefreshFailureErrorInfo(params: {
  refreshErr: unknown
  method: string
  path: string
  fallbackStatus: number
  fallbackCode: string
  fallbackRequestId: string
  startedAt: number
}): BaiShouCloudRequestErrorInfo {
  const { refreshErr } = params
  const isApiErr = refreshErr instanceof BaiShouCloudApiError
  return {
    method: params.method,
    path: params.path,
    status: isApiErr ? refreshErr.status : params.fallbackStatus,
    code: isApiErr ? refreshErr.code : params.fallbackCode,
    requestId: isApiErr
      ? (refreshErr.requestId ?? params.fallbackRequestId)
      : params.fallbackRequestId,
    durationMs: Math.max(0, Date.now() - params.startedAt)
  }
}

export function buildBaiShouCloudCheckoutPayload(input: BaiShouCloudCreateCheckoutInput): {
  body: Record<string, unknown>
  headers?: Record<string, string>
} {
  const body: Record<string, unknown> = { planId: input.planId }
  if (input.channel) body.channel = input.channel
  if (input.outTradeNo) body.outTradeNo = input.outTradeNo
  const idempotencyKey = input.idempotencyKey?.trim()
  if (idempotencyKey) body.idempotencyKey = idempotencyKey
  return {
    body,
    ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {})
  }
}

export function mergeCloudOrderRecord(
  remote: BaiShouCloudOrderRecordDto,
  local?: BaiShouCloudOrderRecordDto
): BaiShouCloudOrderRecordDto {
  const keepLocalPaid = local?.status === 'paid' && remote.status === 'pending'
  const status = keepLocalPaid ? 'paid' : remote.status
  return {
    ...local,
    ...remote,
    planName: remote.planName ?? local?.planName,
    channel: remote.channel ?? local?.channel ?? null,
    requestedChannel: remote.requestedChannel ?? local?.requestedChannel ?? null,
    status,
    paidAt: remote.paidAt ?? local?.paidAt ?? null,
    createdAt: remote.createdAt || local?.createdAt || new Date().toISOString()
  }
}

export async function handleUnauthorizedBaiShouCloudResponse(params: {
  errCode: string
  errMsg: string
  retried?: boolean
  token?: string | null
  method: string
  endpointPath: string
  responseRequestId: string
  startedAt: number
  onTokenRefresh?: (failedAccessToken?: string) => Promise<string | null | undefined>
  refreshOnce: (failedAccessToken?: string) => Promise<string | null | undefined>
  onAuthRevoked?: (reason: { code: string; message: string }) => void | Promise<void>
  emitRequestError: (info: BaiShouCloudRequestErrorInfo) => void
}): Promise<string | null> {
  const { errCode, errMsg } = params
  if (isBaiShouCloudTerminalAuthCode(errCode)) {
    await params.onAuthRevoked?.({ code: errCode, message: errMsg })
    return null
  }
  if (!params.retried && params.onTokenRefresh && canRetryBaiShouCloudTokenRefresh(401, errCode)) {
    let refreshed: string | null | undefined
    try {
      refreshed = await params.refreshOnce(params.token ?? undefined)
    } catch (refreshErr) {
      if (
        refreshErr instanceof BaiShouCloudApiError &&
        shouldRevokeBaiShouCloudAuth(refreshErr.status, refreshErr.code)
      ) {
        await params.onAuthRevoked?.({ code: refreshErr.code, message: refreshErr.message })
      }
      params.emitRequestError(
        resolveRefreshFailureErrorInfo({
          refreshErr,
          method: params.method,
          path: params.endpointPath,
          fallbackStatus: 401,
          fallbackCode: errCode,
          fallbackRequestId: params.responseRequestId,
          startedAt: params.startedAt
        })
      )
      throw refreshErr
    }
    if (refreshed && refreshed.trim()) {
      return refreshed.trim()
    }
    await params.onAuthRevoked?.({ code: errCode, message: errMsg })
    return null
  }
  if (shouldRevokeBaiShouCloudAuth(401, errCode)) {
    await params.onAuthRevoked?.({ code: errCode, message: errMsg })
  }
  return null
}

export async function executeBaiShouCloudApiRequest<T>(params: {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  endpointPath: string
  defaultBaseUrl: string
  getBaseUrl?: () => string | null | undefined | Promise<string | null | undefined>
  getAccessToken?: () => string | null | undefined | Promise<string | null | undefined>
  onTokenRefresh?: (failedAccessToken?: string) => Promise<string | null | undefined>
  refreshOnce: (failedAccessToken?: string) => Promise<string | null | undefined>
  onAuthRevoked?: (reason: { code: string; message: string }) => void | Promise<void>
  emitRequestError: (info: BaiShouCloudRequestErrorInfo) => void
  fetchFn: typeof fetch
  clientPlatform?: string
  clientVersion?: string
  effectiveTimeoutMs: number
  body?: unknown
  auth?: boolean
  overrideToken?: string
  retried?: boolean
  headers?: Record<string, string>
}): Promise<T> {
  const startedAt = Date.now()
  const requestId = createBaiShouCloudRequestId()
  const requireAuth = params.auth ?? true
  let activeBaseUrl = params.defaultBaseUrl
  let token: string | null | undefined = params.overrideToken
  try {
    const dynamicBase = (await params.getBaseUrl?.())?.trim()
    if (dynamicBase) activeBaseUrl = normalizeBaiShouCloudApiBaseUrl(dynamicBase)
    if (token === undefined && requireAuth) {
      token = await params.getAccessToken?.()
    }
  } catch (prepErr) {
    const apiErr = formatBaiShouCloudNetworkError(prepErr, activeBaseUrl, requestId)
    if (shouldRevokeBaiShouCloudAuth(apiErr.status, apiErr.code)) {
      await params.onAuthRevoked?.({ code: apiErr.code, message: apiErr.message })
    }
    params.emitRequestError({
      method: params.method,
      path: params.endpointPath,
      status: apiErr.status,
      code: apiErr.code,
      requestId: apiErr.requestId ?? requestId,
      durationMs: Math.max(0, Date.now() - startedAt)
    })
    throw apiErr
  }

  const headers = buildBaiShouCloudRequestHeaders({
    requestId,
    clientPlatform: params.clientPlatform,
    clientVersion: params.clientVersion,
    extraHeaders: params.headers,
    token,
    hasBody: params.body !== undefined
  })

  let res: Response
  try {
    res = await fetchBaiShouCloudWithTimeout(
      params.fetchFn,
      `${activeBaseUrl}${params.endpointPath}`,
      headers,
      params.method,
      params.body,
      params.effectiveTimeoutMs
    )
  } catch (netErr) {
    const apiErr = formatBaiShouCloudNetworkError(netErr, activeBaseUrl, requestId)
    params.emitRequestError({
      method: params.method,
      path: params.endpointPath,
      status: apiErr.status,
      code: apiErr.code,
      requestId: apiErr.requestId ?? requestId,
      durationMs: Math.max(0, Date.now() - startedAt)
    })
    throw apiErr
  }

  const responseRequestId = res.headers?.get?.('x-request-id')?.trim() || requestId

  if (!res.ok) {
    const { errCode, errMsg } = await parseBaiShouCloudErrorResponse(res)

    if (res.status === 401 && requireAuth) {
      const refreshedToken = await handleUnauthorizedBaiShouCloudResponse({
        errCode,
        errMsg,
        retried: params.retried,
        token,
        method: params.method,
        endpointPath: params.endpointPath,
        responseRequestId,
        startedAt,
        onTokenRefresh: params.onTokenRefresh,
        refreshOnce: params.refreshOnce,
        onAuthRevoked: params.onAuthRevoked,
        emitRequestError: params.emitRequestError
      })
      if (refreshedToken) {
        return await executeBaiShouCloudApiRequest<T>({
          ...params,
          overrideToken: refreshedToken,
          retried: true
        })
      }
    }

    params.emitRequestError({
      method: params.method,
      path: params.endpointPath,
      status: res.status,
      code: errCode,
      requestId: responseRequestId,
      durationMs: Math.max(0, Date.now() - startedAt)
    })
    throw new BaiShouCloudApiError(res.status, errCode, errMsg, responseRequestId)
  }

  const json = (await res.json()) as BaiShouCloudApiEnvelope<T> | T
  return unwrapBaiShouCloudEnvelope(json)
}
