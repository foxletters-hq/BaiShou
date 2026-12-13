import {
  DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH,
  assertSafeSyncRelPath,
  canRetryBaiShouCloudTokenRefresh,
  createBaiShouCloudRequestId,
  isBaiShouCloudTerminalAuthCode,
  shouldRevokeBaiShouCloudAuth
} from '@baishou/shared'
import {
  API_REQUEST_TIMEOUT_MS,
  type BaiShouFetchWithTimeoutFn
} from './incremental-baishou-cloud-transfer.helper'

interface ApiEnvelope<T> {
  ok?: boolean
  success?: boolean
  data?: T
  error?: {
    code?: string
    message?: string
    currentRevision?: number
    sizeBytes?: number
    maxSingleFileSizeBytes?: number
    details?: {
      currentRevision?: number
      sizeBytes?: number
      maxSingleFileSizeBytes?: number
    }
  }
}

export function normalizeIncrementalCloudBasePath(basePath?: string): string {
  const normalizedBase = (basePath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '')

  if (!normalizedBase || normalizedBase === DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH) {
    return ''
  }
  const safeBase = assertSafeSyncRelPath(normalizedBase)
  return `${safeBase}/`
}

export async function executeIncrementalBaiShouApiRequest<T>(params: {
  apiBaseUrl: string
  method: 'GET' | 'POST'
  endpointPath: string
  body?: unknown
  hasRetriedAfterRefresh?: boolean
  clientPlatform?: string
  clientVersion?: string
  resolveActiveAccessToken: () => Promise<string>
  setActiveAccessToken: (token: string) => void
  hasTokenRefreshHandler: boolean
  refreshAccessTokenOnce: (failedAccessToken?: string) => Promise<string | null | undefined>
  notifyAuthRevoked: (code: string, message: string) => Promise<void>
  fetchWithTimeout: BaiShouFetchWithTimeoutFn
}): Promise<T> {
  const requestId = createBaiShouCloudRequestId()
  const url = `${params.apiBaseUrl}${params.endpointPath}`
  let activeToken: string
  try {
    activeToken = await params.resolveActiveAccessToken()
  } catch (prepErr) {
    const pStatus = (prepErr as { status?: number })?.status
    const pCode = (prepErr as { code?: string })?.code ?? ''
    if (typeof pStatus === 'number' && shouldRevokeBaiShouCloudAuth(pStatus, pCode)) {
      await params.notifyAuthRevoked(
        pCode || 'AUTH_UNAUTHORIZED',
        prepErr instanceof Error ? prepErr.message : 'AUTH_REVOKED'
      )
    }
    throw prepErr
  }

  const headers: Record<string, string> = {
    authorization: `Bearer ${activeToken}`,
    'X-Request-Id': requestId
  }
  if (params.clientPlatform) headers['X-Client-Platform'] = params.clientPlatform
  if (params.clientVersion) headers['X-Client-Version'] = params.clientVersion
  if (params.body !== undefined) headers['content-type'] = 'application/json'

  const res = await params.fetchWithTimeout(
    url,
    {
      method: params.method,
      headers,
      ...(params.body !== undefined ? { body: JSON.stringify(params.body) } : {})
    },
    API_REQUEST_TIMEOUT_MS
  )

  const responseRequestId = res.headers?.get?.('x-request-id')?.trim() || requestId

  if (!res.ok) {
    let errMsg = `HTTP ${res.status}`
    let errCode = ''
    let errCurrentRevision: number | undefined
    let errSizeBytes: number | undefined
    let errMaxSingleFileSizeBytes: number | undefined
    try {
      const errJson = (await res.json()) as ApiEnvelope<{
        currentRevision?: number
        sizeBytes?: number
        maxSingleFileSizeBytes?: number
      }>
      if (errJson?.error?.code) errCode = errJson.error.code
      if (errJson?.error?.message) errMsg = errJson.error.message
      const candidateRev =
        errJson?.error?.currentRevision ??
        errJson?.error?.details?.currentRevision ??
        errJson?.data?.currentRevision
      if (typeof candidateRev === 'number' && Number.isFinite(candidateRev)) {
        errCurrentRevision = Math.trunc(candidateRev)
      }
      const candidateSize =
        errJson?.error?.sizeBytes ?? errJson?.error?.details?.sizeBytes ?? errJson?.data?.sizeBytes
      if (
        typeof candidateSize === 'number' &&
        Number.isFinite(candidateSize) &&
        candidateSize > 0
      ) {
        errSizeBytes = Math.trunc(candidateSize)
      }
      const candidateMaxSize =
        errJson?.error?.maxSingleFileSizeBytes ??
        errJson?.error?.details?.maxSingleFileSizeBytes ??
        errJson?.data?.maxSingleFileSizeBytes
      if (
        typeof candidateMaxSize === 'number' &&
        Number.isFinite(candidateMaxSize) &&
        candidateMaxSize > 0
      ) {
        errMaxSingleFileSizeBytes = Math.trunc(candidateMaxSize)
      }
    } catch {
      // ignore JSON parse error
    }

    if (res.status === 401) {
      if (isBaiShouCloudTerminalAuthCode(errCode)) {
        await params.notifyAuthRevoked(errCode, errMsg)
      } else if (
        !params.hasRetriedAfterRefresh &&
        params.hasTokenRefreshHandler &&
        canRetryBaiShouCloudTokenRefresh(res.status, errCode)
      ) {
        try {
          const nextToken = await params.refreshAccessTokenOnce(activeToken || undefined)
          if (nextToken && nextToken.trim().length > 0) {
            params.setActiveAccessToken(nextToken.trim())
            return await executeIncrementalBaiShouApiRequest<T>({
              ...params,
              hasRetriedAfterRefresh: true
            })
          }
          await params.notifyAuthRevoked(errCode || 'AUTH_UNAUTHORIZED', errMsg)
        } catch (refreshErr) {
          const rStatus = (refreshErr as { status?: number })?.status
          const rCode =
            (refreshErr as { code?: string })?.code || errCode || 'AUTH_REFRESH_TOKEN_INVALID'
          const rMsg = refreshErr instanceof Error ? refreshErr.message : errMsg
          if (
            typeof rStatus !== 'number'
              ? isBaiShouCloudTerminalAuthCode(rCode)
              : shouldRevokeBaiShouCloudAuth(rStatus, rCode)
          ) {
            await params.notifyAuthRevoked(rCode, rMsg)
          }
          throw refreshErr
        }
      } else if (shouldRevokeBaiShouCloudAuth(res.status, errCode)) {
        await params.notifyAuthRevoked(errCode || 'AUTH_UNAUTHORIZED', errMsg)
      }
    }

    const error = new Error(
      `[BaiShouCloud] ${params.method} ${params.endpointPath} failed (${res.status}${errCode ? ` ${errCode}` : ''}): ${errMsg} [reqId=${responseRequestId}]`
    ) as Error & {
      status?: number
      code?: string
      requestId?: string
      currentRevision?: number
      sizeBytes?: number
      maxSingleFileSizeBytes?: number
    }
    error.status = res.status
    if (errCode) error.code = errCode
    error.requestId = responseRequestId
    if (errCurrentRevision !== undefined) error.currentRevision = errCurrentRevision
    if (errSizeBytes !== undefined) error.sizeBytes = errSizeBytes
    if (errMaxSingleFileSizeBytes !== undefined) {
      error.maxSingleFileSizeBytes = errMaxSingleFileSizeBytes
    }
    throw error
  }

  const json = (await res.json()) as ApiEnvelope<T> | T
  if (json && typeof json === 'object' && 'data' in json && json.data !== undefined) {
    return json.data as T
  }
  return json as T
}
