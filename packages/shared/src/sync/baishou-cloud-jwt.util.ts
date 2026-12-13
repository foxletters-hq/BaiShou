import { base64ToBytes } from './baishou-cloud-aes-gcm.util'

/** 默认提前预刷新窗口：距离 AccessToken 过期不足 5 分钟（300,000ms）时静默换新 */
export const BAISHOU_CLOUD_PROACTIVE_REFRESH_THRESHOLD_MS = 5 * 60_000

/** 正常客户端与服务端时钟容许偏差上限（10 分钟）：超出此范围时以相对 `expiresInSeconds` 为准，防止本机时钟大幅快移引发死循环预刷新 */
const CLOCK_SKEW_CLAMP_WINDOW_MS = 10 * 60_000

/** Node / React Native `setTimeout` 安全最大延迟（24 小时，远低于 32 位有符号整数溢出上限） */
export const MAX_PROACTIVE_REFRESH_TIMER_DELAY_MS = 24 * 60 * 60_000

function decodeBase64UrlUtf8(segment: string): string | null {
  const trimmed = segment.trim()
  if (!trimmed) return null
  const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/')
  const padLen = (4 - (normalized.length % 4)) % 4
  const padded = normalized + '='.repeat(padLen)
  if (!/^[A-Za-z0-9+/]+=*$/.test(padded)) return null
  try {
    const bytes = base64ToBytes(padded)
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  } catch {
    return null
  }
}

/**
 * 零外部依赖解析 JWT Payload 中的 `exp` 声明（返回毫秒级 Unix 时间戳；非标准三段式 JWT 或无有效 `exp` 时返回 `null`）。
 */
export function parseBaiShouCloudJwtExpMs(accessToken: string | null | undefined): number | null {
  if (typeof accessToken !== 'string') return null
  const raw = accessToken.trim()
  if (!raw) return null
  const parts = raw.split('.')
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null
  const decodedJson = decodeBase64UrlUtf8(parts[1])
  if (!decodedJson) return null
  try {
    const payload = JSON.parse(decodedJson) as { exp?: unknown }
    if (typeof payload?.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0) {
      return Math.trunc(payload.exp * 1000)
    }
    return null
  } catch {
    return null
  }
}

/**
 * 计算新签发/刷新后的 AccessToken 绝对到期毫秒时间戳：
 * - 同时具备服务端相对秒数 `expiresInSeconds` 与 JWT `exp` 时：若本机与服务端时钟差在 10 分钟以内取更早值，否则采用本机相对时间防止时钟偏移导致每次请求重复预刷新；
 * - 仅具备其一时自动回退；若为单测使用的非 JWT 占位令牌且未传 `expiresInSeconds`，返回 `null`。
 */
export function resolveAccessTokenExpiresAtMs(
  accessToken: string | null | undefined,
  expiresInSeconds?: number | null,
  nowMs: number = Date.now()
): number | null {
  const jwtExpMs = parseBaiShouCloudJwtExpMs(accessToken)
  const relativeExpMs =
    typeof expiresInSeconds === 'number' &&
    Number.isFinite(expiresInSeconds) &&
    expiresInSeconds > 0
      ? Math.trunc(nowMs + expiresInSeconds * 1000)
      : null

  if (jwtExpMs !== null && relativeExpMs !== null) {
    if (Math.abs(jwtExpMs - relativeExpMs) <= CLOCK_SKEW_CLAMP_WINDOW_MS) {
      return Math.min(jwtExpMs, relativeExpMs)
    }
    return relativeExpMs
  }
  return relativeExpMs ?? jwtExpMs ?? null
}

/**
 * 提取当前会话令牌的有效到期时间戳（优先读取已持久化的 `persistedExpiresAtMs`，旧版升级未存该字段时自动回退解析 JWT `exp`）。
 */
export function resolveEffectiveAccessTokenExpiresAtMs(
  accessToken: string | null | undefined,
  persistedExpiresAtMs?: number | null
): number | null {
  if (typeof accessToken !== 'string' || !accessToken.trim()) return null
  if (
    typeof persistedExpiresAtMs === 'number' &&
    Number.isFinite(persistedExpiresAtMs) &&
    persistedExpiresAtMs > 0
  ) {
    return Math.trunc(persistedExpiresAtMs)
  }
  return parseBaiShouCloudJwtExpMs(accessToken)
}

/**
 * 判断 AccessToken 是否已过期或剩余有效时间不足 `thresholdMs`（默认 5 分钟）。
 * 若令牌为无过期元数据的非 JWT 测试桩字符串，返回 `false` 以保持被动 401 单测语义不变。
 */
export function isAccessTokenExpiringSoon(
  accessToken: string | null | undefined,
  persistedExpiresAtMs?: number | null,
  thresholdMs: number = BAISHOU_CLOUD_PROACTIVE_REFRESH_THRESHOLD_MS,
  nowMs: number = Date.now()
): boolean {
  const expiresAtMs = resolveEffectiveAccessTokenExpiresAtMs(accessToken, persistedExpiresAtMs)
  if (expiresAtMs === null) return false
  const safeThreshold = Number.isFinite(thresholdMs) ? Math.max(0, Math.trunc(thresholdMs)) : 0
  return nowMs + safeThreshold >= expiresAtMs
}

/**
 * 判断 AccessToken 当前时刻是否已真正过期（弱网预刷新失败时，若尚未真正过期仍可放行使用旧令牌尝试请求）。
 */
export function isAccessTokenExpired(
  accessToken: string | null | undefined,
  persistedExpiresAtMs?: number | null,
  nowMs: number = Date.now()
): boolean {
  return isAccessTokenExpiringSoon(accessToken, persistedExpiresAtMs, 0, nowMs)
}

/**
 * 计算距离触发主动预刷新（`exp - thresholdMs`）还需等待的毫秒数，供 SSE 长连接挂机平滑轮换定时器使用。
 */
export function computeProactiveRefreshDelayMs(
  accessToken: string | null | undefined,
  persistedExpiresAtMs?: number | null,
  thresholdMs: number = BAISHOU_CLOUD_PROACTIVE_REFRESH_THRESHOLD_MS,
  nowMs: number = Date.now()
): number | null {
  const expiresAtMs = resolveEffectiveAccessTokenExpiresAtMs(accessToken, persistedExpiresAtMs)
  if (expiresAtMs === null) return null
  const safeThreshold = Number.isFinite(thresholdMs) ? Math.max(0, Math.trunc(thresholdMs)) : 0
  const rawDelay = expiresAtMs - safeThreshold - nowMs
  return Math.min(MAX_PROACTIVE_REFRESH_TIMER_DELAY_MS, Math.max(0, Math.trunc(rawDelay)))
}
