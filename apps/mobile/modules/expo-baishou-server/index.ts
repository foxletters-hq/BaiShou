import { getNative, requireNative } from './expo-baishou-server.native'
import type { McpHttpResponseEnvelope } from './expo-baishou-server.types'

export type {
  BackgroundKeepAliveOemKey,
  BackgroundKeepAliveStatus,
  ExternalIncrementalSyncScanEntry,
  ExternalPathInfo,
  HistoricalProcessExitReason,
  McpHttpResponseEnvelope,
  MirrorProductionLegacyResult,
  NativeE2eeDownloadDecryptResult,
  NativeE2eeEncryptFileResult,
  NativeSessionJsonStreamBatch,
  NativeSessionJsonStreamHeader,
  NativeZipArchiveExportResult,
  PickDirectoryResult,
  StoragePermissionState
} from './expo-baishou-server.types'

export * from './expo-baishou-server.crypto'
export * from './expo-baishou-server.events'
export * from './expo-baishou-server.fs'
export * from './expo-baishou-server.probes'
export * from './expo-baishou-server.transfer'

/**
 * MCP 启停与 HTTP 流留在入口：调用方仍从 package main 取这些函数。
 * 文件/传输/探测已按能力拆走，避免再把桥接表堆回单文件。
 */
export function startServer(port: number, authToken?: string | null): number {
  const mod = requireNative()
  const token = authToken?.trim()
  // 旧版原生模块只接受 port；勿传 null 作为第二参数，否则会触发 bridge 参数个数错误
  if (token) {
    return mod.startServer(port, token)
  }
  return mod.startServer(port)
}

export function startMcpServer(port: number, authToken?: string | null): number {
  return startServer(port, authToken)
}

/** 独立 LAN server。旧版 APK 没有该原生方法时返回 -1，由调用方回退到共享 server。 */
export function startLanServer(port: number): number {
  const mod = requireNative()
  if (typeof mod.startLanServer !== 'function') return -1
  return mod.startLanServer(port)
}

export function getLanServerPort(): number {
  const mod = getNative()
  if (!mod || typeof mod.getLanServerPort !== 'function') return 0
  try {
    return mod.getLanServerPort()
  } catch {
    return 0
  }
}

export function stopLanServer(): void {
  const mod = getNative()
  if (!mod || typeof mod.stopLanServer !== 'function') return
  mod.stopLanServer()
}

/** 新 APK 支持 MCP / LAN 双原生 HTTP Server；旧 APK 仍走共享 server 兼容逻辑。 */
export function supportsIndependentLanServer(): boolean {
  try {
    const mod = getNative()
    if (!mod || typeof mod.hasIndependentLanServer !== 'function') return false
    return mod.hasIndependentLanServer() === true
  } catch {
    return false
  }
}

export function getServerPort(): number {
  const mod = getNative()
  if (!mod || typeof mod.getServerPort !== 'function') return 0
  try {
    return mod.getServerPort()
  } catch {
    return 0
  }
}

export function stopServer(): void {
  if (!getNative()) return
  requireNative().stopServer()
}

export function resolveMcpHttpResponse(
  requestId: string,
  response: McpHttpResponseEnvelope | string
): boolean {
  const payload =
    typeof response === 'string'
      ? JSON.stringify({
          statusCode: 200,
          headers: { 'content-type': 'application/json' },
          body: response
        })
      : JSON.stringify(response)
  return requireNative().resolveMcpHttpResponse(requestId, payload)
}

export function beginMcpHttpStream(
  requestId: string,
  response: Pick<McpHttpResponseEnvelope, 'statusCode' | 'headers'>
): boolean {
  return requireNative().beginMcpHttpStream(
    requestId,
    JSON.stringify({ statusCode: response.statusCode, headers: response.headers })
  )
}

export function pushMcpHttpStreamChunk(requestId: string, chunk: string): boolean {
  return requireNative().pushMcpHttpStreamChunk(requestId, chunk)
}

export function endMcpHttpStream(requestId: string): boolean {
  return requireNative().endMcpHttpStream(requestId)
}

/** 新 APK 原生支持「前台静默登记、切后台再同步拉起前台服务通知」；旧 APK 由 JS AppState 兜底。 */
export function supportsBackgroundOnlyAgentKeepAlive(): boolean {
  try {
    const mod = getNative()
    if (!mod || typeof mod.supportsBackgroundOnlyAgentKeepAlive !== 'function') return false
    return mod.supportsBackgroundOnlyAgentKeepAlive() === true
  } catch {
    return false
  }
}

export function startAgentKeepAlive(sessionId?: string, title?: string, content?: string): boolean {
  const mod = getNative()
  if (!mod || typeof mod.startAgentKeepAlive !== 'function') return false
  try {
    return Boolean(mod.startAgentKeepAlive(sessionId, title, content))
  } catch {
    return false
  }
}

export function touchAgentKeepAlive(sessionId?: string): boolean {
  const mod = getNative()
  if (!mod || typeof mod.touchAgentKeepAlive !== 'function') return false
  try {
    return Boolean(mod.touchAgentKeepAlive(sessionId))
  } catch {
    return false
  }
}

export function stopAgentKeepAlive(sessionId?: string): boolean {
  const mod = getNative()
  if (!mod || typeof mod.stopAgentKeepAlive !== 'function') return false
  try {
    return Boolean(mod.stopAgentKeepAlive(sessionId))
  } catch {
    return false
  }
}

export function isAgentKeepAliveActive(): boolean {
  const mod = getNative()
  if (!mod || typeof mod.isAgentKeepAliveActive !== 'function') return false
  try {
    return Boolean(mod.isAgentKeepAliveActive())
  } catch {
    return false
  }
}

const VALID_KEEP_ALIVE_OEM_KEYS = new Set([
  'honor',
  'huawei',
  'xiaomi',
  'oppo',
  'vivo',
  'samsung',
  'generic'
])

export function getBackgroundKeepAliveStatus(): import('./expo-baishou-server.types').BackgroundKeepAliveStatus {
  const fallback: import('./expo-baishou-server.types').BackgroundKeepAliveStatus = {
    ignoringBatteryOptimizations: false,
    notificationsEnabled: true,
    keepAliveActive: isAgentKeepAliveActive(),
    oemKey: 'generic',
    sdkInt: 0
  }
  const mod = getNative()
  if (!mod || typeof mod.getBackgroundKeepAliveStatus !== 'function') return fallback
  try {
    const raw = mod.getBackgroundKeepAliveStatus() ?? {}
    const rawOem = typeof raw.oemKey === 'string' ? raw.oemKey.toLowerCase() : 'generic'
    const oemKey = (
      VALID_KEEP_ALIVE_OEM_KEYS.has(rawOem) ? rawOem : 'generic'
    ) as import('./expo-baishou-server.types').BackgroundKeepAliveOemKey
    return {
      ignoringBatteryOptimizations: Boolean(raw.ignoringBatteryOptimizations),
      notificationsEnabled: raw.notificationsEnabled !== false,
      keepAliveActive: Boolean(raw.keepAliveActive),
      oemKey,
      sdkInt: typeof raw.sdkInt === 'number' ? raw.sdkInt : 0
    }
  } catch {
    return fallback
  }
}

export function requestIgnoreBatteryOptimizations(): boolean {
  const mod = getNative()
  if (!mod || typeof mod.requestIgnoreBatteryOptimizations !== 'function') return false
  try {
    return Boolean(mod.requestIgnoreBatteryOptimizations())
  } catch {
    return false
  }
}

export function openOemBackgroundSettings(): boolean {
  const mod = getNative()
  if (!mod || typeof mod.openOemBackgroundSettings !== 'function') return false
  try {
    return Boolean(mod.openOemBackgroundSettings())
  } catch {
    return false
  }
}

export function openAppNotificationSettings(): boolean {
  const mod = getNative()
  if (!mod || typeof mod.openAppNotificationSettings !== 'function') return false
  try {
    return Boolean(mod.openAppNotificationSettings())
  } catch {
    return false
  }
}

export function launchAppPackage(packageName: string): boolean {
  const trimmed = packageName.trim()
  if (!trimmed) return false
  const mod = getNative()
  if (!mod || typeof mod.launchAppPackage !== 'function') return false
  try {
    return Boolean(mod.launchAppPackage(trimmed))
  } catch {
    return false
  }
}
