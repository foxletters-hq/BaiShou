import { AppState, PermissionsAndroid, Platform, type AppStateStatus } from 'react-native'
import i18n from 'i18next'
import { logger } from '@baishou/shared'
import {
  supportsBackgroundOnlyAgentKeepAlive,
  startAgentKeepAlive,
  touchAgentKeepAlive,
  stopAgentKeepAlive,
  isAgentKeepAliveActive,
  getBackgroundKeepAliveStatus,
  requestIgnoreBatteryOptimizations,
  openOemBackgroundSettings,
  openAppNotificationSettings,
  type BackgroundKeepAliveOemKey,
  type BackgroundKeepAliveStatus
} from 'expo-baishou-server'

export type { BackgroundKeepAliveOemKey, BackgroundKeepAliveStatus }

const DEFAULT_SESSION_KEEP_ALIVE_KEY = 'default_session'
const KEEP_ALIVE_HEARTBEAT_INTERVAL_MS = 60_000
const KEEP_ALIVE_NOTIF_PROMPT_KEY = 'baishou_keep_alive_notif_prompted_v1'

interface KeepAliveSessionMeta {
  sessionId?: string
  title: string
  content: string
}

const sessionKeepAliveLeases = new Map<string, number>()
const sessionKeepAliveMeta = new Map<string, KeepAliveSessionMeta>()
const lastHeartbeatAtBySession = new Map<string, number>()
let notifPromptAttemptedInMemory = false
let jsStartedNativeService = false
let appStateSubscription: { remove: () => void } | null = null

function normalizeKeepAliveSessionKey(sessionId?: string): string {
  return sessionId?.trim() || DEFAULT_SESSION_KEEP_ALIVE_KEY
}

function isNativeBackgroundOnlyManaged(): boolean {
  return (
    typeof supportsBackgroundOnlyAgentKeepAlive === 'function' &&
    supportsBackgroundOnlyAgentKeepAlive()
  )
}

function isAppCurrentlyInForeground(): boolean {
  const current = AppState?.currentState
  if (!current) return true
  return current === 'active'
}

function handleKeepAliveAppStateChange(nextState: AppStateStatus): void {
  if (Platform.OS !== 'android') return
  if (isNativeBackgroundOnlyManaged()) return

  if (nextState !== 'active') {
    if (sessionKeepAliveLeases.size === 0) return
    let startedAny = false
    for (const meta of sessionKeepAliveMeta.values()) {
      try {
        startAgentKeepAlive(meta.sessionId, meta.title, meta.content)
        startedAny = true
      } catch (error) {
        logger.warn(
          '[MobileAgentKeepAlive] Failed to promote keep-alive on background:',
          error as Error
        )
      }
    }
    if (startedAny) {
      jsStartedNativeService = true
    }
    return
  }

  if (jsStartedNativeService) {
    jsStartedNativeService = false
    try {
      stopAgentKeepAlive()
    } catch (error) {
      logger.warn(
        '[MobileAgentKeepAlive] Failed to dismiss keep-alive on foreground:',
        error as Error
      )
    }
  }
}

function ensureKeepAliveAppStateListener(): void {
  if (appStateSubscription) return
  if (typeof AppState?.addEventListener !== 'function') return
  appStateSubscription = AppState.addEventListener('change', handleKeepAliveAppStateChange)
}

function getAndroidApiLevel(): number {
  if (Platform.OS !== 'android') return 0
  return typeof Platform.Version === 'number' ? Platform.Version : Number(Platform.Version) || 0
}

async function loadAsyncStorageSafe(): Promise<
  typeof import('@react-native-async-storage/async-storage').default | null
> {
  try {
    return (await import('@react-native-async-storage/async-storage')).default
  } catch {
    return null
  }
}

/**
 * 首次在 Android 13+ 前台发起 AI 保活时，非阻塞申请一次通知权限，
 * 让切后台时的保活通知能正常展示；用户拒绝后不再重复弹窗打扰。
 */
function ensureKeepAliveNotificationPermissionOnce(): void {
  if (Platform.OS !== 'android') return
  if (notifPromptAttemptedInMemory) return
  if (getAndroidApiLevel() < 33) return
  if (!PermissionsAndroid?.check || !PermissionsAndroid?.request) return
  if (AppState?.currentState && AppState.currentState !== 'active') return

  notifPromptAttemptedInMemory = true
  void (async () => {
    try {
      const postNotif = PermissionsAndroid.PERMISSIONS?.POST_NOTIFICATIONS
      if (!postNotif) return
      const alreadyGranted = await PermissionsAndroid.check(postNotif)
      if (alreadyGranted) return

      const storage = await loadAsyncStorageSafe()
      const promptedBefore = await storage?.getItem(KEEP_ALIVE_NOTIF_PROMPT_KEY).catch(() => null)
      if (promptedBefore === '1') return

      await storage?.setItem(KEEP_ALIVE_NOTIF_PROMPT_KEY, '1').catch(() => undefined)
      await PermissionsAndroid.request(postNotif)
    } catch (error) {
      logger.debug('[MobileAgentKeepAlive] Notification permission pre-check skipped', {
        error: error instanceof Error ? error.message : String(error)
      })
    }
  })()
}

/**
 * 申请 AI 流式请求后台保活（支持同一会话嵌套租约引用计数）。
 * 前台聊天期间仅登记活跃租约、不展示常驻通知；仅在应用切到后台且正在输出时才拉起前台服务与通知，
 * 回到前台或全部输出结束后立即撤下通知。
 */
export function acquireAgentStreamKeepAlive(
  sessionId?: string,
  options?: { title?: string; content?: string }
): void {
  if (Platform.OS !== 'android') {
    return
  }

  ensureKeepAliveNotificationPermissionOnce()

  const key = normalizeKeepAliveSessionKey(sessionId)
  const prevLeases = sessionKeepAliveLeases.get(key) ?? 0
  const title =
    options?.title?.trim() ||
    i18n.t('auto.apps.mobile.src.services.mobile.agent.keep.alive.title', '白守正在生成回复...')
  const content =
    options?.content?.trim() ||
    i18n.t(
      'auto.apps.mobile.src.services.mobile.agent.keep.alive.content',
      '后台运行中，可返回应用查看思考与回复进度'
    )

  sessionKeepAliveLeases.set(key, prevLeases + 1)
  sessionKeepAliveMeta.set(key, { sessionId, title, content })
  lastHeartbeatAtBySession.set(key, Date.now())

  if (isNativeBackgroundOnlyManaged()) {
    try {
      const registered = startAgentKeepAlive(sessionId, title, content)
      if (!registered) {
        logger.debug('[MobileAgentKeepAlive] startAgentKeepAlive returned false or no-op')
      }
    } catch (error) {
      logger.warn('[MobileAgentKeepAlive] Failed to acquire keep-alive:', error as Error)
    }
    return
  }

  ensureKeepAliveAppStateListener()
  if (isAppCurrentlyInForeground()) {
    return
  }

  try {
    const started = startAgentKeepAlive(sessionId, title, content)
    jsStartedNativeService = true
    if (!started) {
      logger.debug('[MobileAgentKeepAlive] startAgentKeepAlive returned false or no-op')
    }
  } catch (error) {
    logger.warn('[MobileAgentKeepAlive] Failed to acquire keep-alive:', error as Error)
  }
}

/**
 * 在持续收到流式分片或执行多步工具调用时做节流续期（默认每 60 秒最多跨桥一次），
 * 防止长耗时推理超过 10 分钟后触发原生服务无活动超时保护。
 */
export function heartbeatAgentStreamKeepAlive(sessionId?: string, nowMs = Date.now()): boolean {
  if (Platform.OS !== 'android') {
    return false
  }

  const key = normalizeKeepAliveSessionKey(sessionId)
  if ((sessionKeepAliveLeases.get(key) ?? 0) <= 0) {
    return false
  }

  if (!isNativeBackgroundOnlyManaged() && isAppCurrentlyInForeground() && !jsStartedNativeService) {
    return false
  }

  const lastAt = lastHeartbeatAtBySession.get(key) ?? 0
  if (nowMs - lastAt < KEEP_ALIVE_HEARTBEAT_INTERVAL_MS) {
    return false
  }
  lastHeartbeatAtBySession.set(key, nowMs)

  try {
    return touchAgentKeepAlive(sessionId)
  } catch (error) {
    logger.debug('[MobileAgentKeepAlive] Failed to heartbeat keep-alive', {
      error: error instanceof Error ? error.message : String(error)
    })
    return false
  }
}

/**
 * 释放 AI 流式请求后台保活。
 * 默认按嵌套租约递减，仅在外层与单轮租约全部释放后停止前台服务；
 * 用户主动点击停止时可传 `{ force: true }` 立即清空该会话租约并停止前台服务。
 */
export function releaseAgentStreamKeepAlive(
  sessionId?: string,
  options?: { force?: boolean }
): void {
  if (Platform.OS !== 'android') {
    return
  }

  const key = normalizeKeepAliveSessionKey(sessionId)
  const currentLeases = sessionKeepAliveLeases.get(key) ?? 0
  if (!options?.force && currentLeases > 1) {
    sessionKeepAliveLeases.set(key, currentLeases - 1)
    return
  }
  sessionKeepAliveLeases.delete(key)
  sessionKeepAliveMeta.delete(key)
  lastHeartbeatAtBySession.delete(key)

  const nativeManaged = isNativeBackgroundOnlyManaged()
  if (!nativeManaged && !jsStartedNativeService) {
    return
  }
  if (!nativeManaged && sessionKeepAliveLeases.size === 0) {
    jsStartedNativeService = false
  }

  try {
    stopAgentKeepAlive(sessionId)
  } catch (error) {
    logger.warn('[MobileAgentKeepAlive] Failed to release keep-alive:', error as Error)
  }
}

export function checkAgentStreamKeepAliveActive(): boolean {
  if (Platform.OS !== 'android') {
    return false
  }

  try {
    return isAgentKeepAliveActive()
  } catch {
    return false
  }
}

export function getMobileBackgroundKeepAliveStatus(): BackgroundKeepAliveStatus {
  if (Platform.OS !== 'android') {
    return {
      ignoringBatteryOptimizations: true,
      notificationsEnabled: true,
      keepAliveActive: false,
      oemKey: 'generic',
      sdkInt: 0
    }
  }
  return getBackgroundKeepAliveStatus()
}

export function isAggressiveBackgroundOem(oemKey: BackgroundKeepAliveOemKey): boolean {
  return (
    oemKey === 'honor' ||
    oemKey === 'huawei' ||
    oemKey === 'xiaomi' ||
    oemKey === 'oppo' ||
    oemKey === 'vivo' ||
    oemKey === 'samsung'
  )
}

export function requestMobileIgnoreBatteryOptimizations(): boolean {
  if (Platform.OS !== 'android') return true
  return requestIgnoreBatteryOptimizations()
}

export function openMobileOemBackgroundSettings(): boolean {
  if (Platform.OS !== 'android') return false
  return openOemBackgroundSettings()
}

export function openMobileNotificationSettings(): boolean {
  if (Platform.OS !== 'android') return false
  return openAppNotificationSettings()
}

/**
 * 在设置页主动请求通知权限；Android 13+ 优先弹系统授权框，
 * 若已被永久拒绝或低版本系统关闭了通知开关则跳转应用通知设置页。
 */
export async function requestMobileKeepAliveNotificationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true

  const postNotif = PermissionsAndroid?.PERMISSIONS?.POST_NOTIFICATIONS
  if (getAndroidApiLevel() >= 33 && postNotif && PermissionsAndroid?.request) {
    try {
      const grantedBefore = PermissionsAndroid.check
        ? await PermissionsAndroid.check(postNotif)
        : false
      if (grantedBefore) {
        return getMobileBackgroundKeepAliveStatus().notificationsEnabled
      }
      const result = await PermissionsAndroid.request(postNotif)
      if (result === PermissionsAndroid.RESULTS?.GRANTED) {
        return true
      }
    } catch (error) {
      logger.warn('[MobileAgentKeepAlive] Request notification permission failed:', error as Error)
    }
  }

  openAppNotificationSettings()
  return getMobileBackgroundKeepAliveStatus().notificationsEnabled
}

export function resetAgentStreamKeepAliveForTests(): void {
  sessionKeepAliveLeases.clear()
  sessionKeepAliveMeta.clear()
  lastHeartbeatAtBySession.clear()
  notifPromptAttemptedInMemory = false
  jsStartedNativeService = false
  appStateSubscription?.remove()
  appStateSubscription = null
}
