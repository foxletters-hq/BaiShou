import { Platform } from 'react-native'
import { APP_VERSION_NUMBER } from '../app-version'
import {
  BaiShouCloudApiError,
  canRetryBaiShouCloudTokenRefresh,
  createBaiShouCloudRequestId,
  isBaiShouCloudTerminalAuthCode,
  normalizeBaiShouCloudApiBaseUrl,
  shouldRevokeBaiShouCloudAuth
} from '@baishou/shared'
import type { IncrementalCloudOpsHost } from './mobile-incremental-cloud-ops.types'
import { mobileBaiShouCloudSessionStore } from './mobile-baishou-cloud-session.store'
import { emitMobileCloudAuthRevoked } from './mobile-baishou-cloud-session.events'

interface ApiEnvelope<T> {
  ok?: boolean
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

export async function requestBaiShouSyncApi<T>(
  host: Pick<IncrementalCloudOpsHost, 'config' | 'fetchWithAbort'>,
  method: 'GET' | 'POST',
  endpointPath: string,
  body?: unknown,
  retried = false
): Promise<T> {
  await mobileBaiShouCloudSessionStore.ensureLoaded()
  const session = mobileBaiShouCloudSessionStore.peekCached()
  const baseUrl = normalizeBaiShouCloudApiBaseUrl(
    host.config.cloudApiBaseUrl || host.config.endpoint || session.apiBaseUrl
  )
  const canEnsureFresh = typeof mobileBaiShouCloudSessionStore.ensureFreshAccessToken === 'function'
  const hasStoreAuth = Boolean(session.user || session.accessToken || session.refreshToken)
  const ensuredToken =
    !retried && hasStoreAuth && canEnsureFresh
      ? await mobileBaiShouCloudSessionStore.ensureFreshAccessToken(baseUrl, (input, init) =>
          host.fetchWithAbort(String(input), init)
        )
      : session.accessToken
  if (ensuredToken && host.config.cloudAccessToken !== undefined) {
    host.config.cloudAccessToken = ensuredToken
  }
  const accessToken = (
    ensuredToken ||
    (!canEnsureFresh || !hasStoreAuth
      ? host.config.cloudAccessToken || host.config.accessKey || ''
      : '')
  ).trim()

  const requestId = createBaiShouCloudRequestId()
  const headers: Record<string, string> = {
    'X-Request-Id': requestId,
    'X-Client-Platform': Platform.OS,
    'X-Client-Version': APP_VERSION_NUMBER
  }
  if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  const res = await host.fetchWithAbort(`${baseUrl}${endpointPath}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  })

  const responseRequestId = res.headers?.get?.('x-request-id')?.trim() || requestId

  if (!res.ok) {
    let errCode = ''
    let errMsg = res.statusText || `HTTP ${res.status}`
    let errCurrentRevision: number | undefined
    let errSizeBytes: number | undefined
    let errMaxSingleFileSizeBytes: number | undefined
    try {
      const json = (await res.json()) as ApiEnvelope<{
        currentRevision?: number
        sizeBytes?: number
        maxSingleFileSizeBytes?: number
      }>
      if (json?.error?.code) errCode = json.error.code
      if (json?.error?.message) errMsg = json.error.message
      const candidateRev =
        json?.error?.currentRevision ??
        json?.error?.details?.currentRevision ??
        json?.data?.currentRevision
      if (typeof candidateRev === 'number' && Number.isFinite(candidateRev)) {
        errCurrentRevision = Math.trunc(candidateRev)
      }
      const candidateSize =
        json?.error?.sizeBytes ?? json?.error?.details?.sizeBytes ?? json?.data?.sizeBytes
      if (
        typeof candidateSize === 'number' &&
        Number.isFinite(candidateSize) &&
        candidateSize > 0
      ) {
        errSizeBytes = Math.trunc(candidateSize)
      }
      const candidateMaxSize =
        json?.error?.maxSingleFileSizeBytes ??
        json?.error?.details?.maxSingleFileSizeBytes ??
        json?.data?.maxSingleFileSizeBytes
      if (
        typeof candidateMaxSize === 'number' &&
        Number.isFinite(candidateMaxSize) &&
        candidateMaxSize > 0
      ) {
        errMaxSingleFileSizeBytes = Math.trunc(candidateMaxSize)
      }
    } catch {
      // ignore
    }

    if (res.status === 401) {
      const revokeMobileSession = async (code: string, message: string): Promise<void> => {
        const isDeviceRevoked = code.trim().toUpperCase() === 'DEVICE_REVOKED'
        await mobileBaiShouCloudSessionStore.clearAuth({ purgeBoundDek: isDeviceRevoked })
        emitMobileCloudAuthRevoked({ code, message })
      }
      if (isBaiShouCloudTerminalAuthCode(errCode)) {
        await revokeMobileSession(errCode, errMsg)
      } else if (!retried && canRetryBaiShouCloudTokenRefresh(res.status, errCode)) {
        let nextToken: string | null = null
        try {
          nextToken = await mobileBaiShouCloudSessionStore.refreshAccessTokenViaServer(
            baseUrl,
            accessToken
          )
        } catch (refreshErr) {
          if (
            refreshErr instanceof BaiShouCloudApiError &&
            shouldRevokeBaiShouCloudAuth(refreshErr.status, refreshErr.code)
          ) {
            await revokeMobileSession(refreshErr.code, refreshErr.message)
          }
          throw refreshErr
        }
        if (nextToken) {
          host.config.cloudAccessToken = nextToken
          return requestBaiShouSyncApi<T>(host, method, endpointPath, body, true)
        }
        await revokeMobileSession(errCode || 'AUTH_UNAUTHORIZED', errMsg)
      } else if (shouldRevokeBaiShouCloudAuth(res.status, errCode)) {
        await revokeMobileSession(errCode || 'AUTH_UNAUTHORIZED', errMsg)
      }
    }

    const err = new Error(
      `[BaiShouCloud] ${method} ${endpointPath} (${res.status} ${errCode}): ${errMsg} [reqId=${responseRequestId}]`
    ) as Error & {
      status?: number
      code?: string
      requestId?: string
      currentRevision?: number
      sizeBytes?: number
      maxSingleFileSizeBytes?: number
    }
    err.status = res.status
    if (errCode) err.code = errCode
    err.requestId = responseRequestId
    if (errCurrentRevision !== undefined) err.currentRevision = errCurrentRevision
    if (errSizeBytes !== undefined) err.sizeBytes = errSizeBytes
    if (errMaxSingleFileSizeBytes !== undefined) {
      err.maxSingleFileSizeBytes = errMaxSingleFileSizeBytes
    }
    throw err
  }

  const json = (await res.json()) as ApiEnvelope<T> | T
  if (json && typeof json === 'object' && 'data' in json && json.data !== undefined) {
    return json.data as T
  }
  return json as T
}
