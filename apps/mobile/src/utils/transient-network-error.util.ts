import { BaiShouCloudApiError } from '@baishou/shared'

export function isTransientNetworkError(error: unknown): boolean {
  const message =
    error instanceof Error ? error.message : typeof error === 'string' ? error : String(error)
  return /network request failed|fetch failed|failed to fetch|timed out|timeout|econnreset|econnaborted|enetunreach|enetdown|ehostunreach|epipe|network error|err_network|software caused connection abort|connection reset|broken pipe|unexpected end of stream|stream was reset|socket(?: is)? closed|unable to resolve host|failed to connect to|connection closed by peer|read error:\s*ssl=|network is unreachable/i.test(
    message
  )
}

/** 判断后台自动同步异常是否为离线或瞬时网络不可达，用于降级日志级别与静默跳过 */
export function isExpectedAutoSyncNetworkError(error: unknown): boolean {
  if (
    error instanceof BaiShouCloudApiError &&
    (error.code === 'NETWORK_UNREACHABLE' || error.code === 'NETWORK_TIMEOUT')
  ) {
    return true
  }
  if (isTransientNetworkError(error)) return true
  const rawMessage = error instanceof Error ? error.message : String(error ?? '')
  return /无法连接(?:本地)?白守(?:官方)?云服务|连接白守云服务超时/i.test(rawMessage)
}

export async function withTransientNetworkRetry<T>(
  run: () => Promise<T>,
  options?: {
    retries?: number
    baseDelayMs?: number
    shouldRetry?: (error: unknown) => boolean
  }
): Promise<T> {
  const retries = options?.retries ?? 4
  const baseDelayMs = options?.baseDelayMs ?? 500
  const shouldRetry = options?.shouldRetry ?? isTransientNetworkError

  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await run()
    } catch (error) {
      lastError = error
      if (attempt >= retries || !shouldRetry(error)) throw error
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * 2 ** attempt))
    }
  }
  throw lastError
}
