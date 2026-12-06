import { Platform } from 'react-native'
import * as Application from 'expo-application'
import type { BaiShouCloudPlatform } from '@baishou/shared'

export interface MobileCloudDeviceNameInput {
  platform?: BaiShouCloudPlatform
  platformConstants?: Record<string, unknown> | null
  deviceNameHint?: string | null
  applicationId?: string | null
  isDev?: boolean
}

function cleanDeviceToken(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim().replace(/\s+/g, ' ')
  if (!trimmed) return ''
  const lower = trimmed.toLowerCase()
  if (lower === 'unknown' || lower === 'generic' || lower === 'none') return ''
  return trimmed
}

function formatBrandName(brand: string): string {
  return brand === brand.toLowerCase() ? brand.charAt(0).toUpperCase() + brand.slice(1) : brand
}

function readRuntimeApplicationId(): string {
  try {
    return cleanDeviceToken(Application.applicationId)
  } catch {
    return ''
  }
}

/**
 * 解析移动端官方云设备可读名称：
 * - Android 优先拼接品牌与型号（如 `Xiaomi 14`），iOS 区分 iPhone / iPad，缺失时回退 `BaiShou Android` / `BaiShou iOS`；
 * - 开发变体（`*.dev` 包名或 `__DEV__`）追加 `(Dev)` 后缀，便于与同机正式版区分；
 * - 长度裁剪至 64 字符以内，满足服务端 `deviceName <= 128` 契约。
 */
export function resolveMobileCloudDeviceName(input: MobileCloudDeviceNameInput = {}): string {
  const platform: BaiShouCloudPlatform =
    input.platform ?? (Platform.OS === 'ios' ? 'ios' : 'android')
  const constants =
    input.platformConstants !== undefined
      ? input.platformConstants
      : ((Platform as { constants?: Record<string, unknown> }).constants ?? null)

  const brand = cleanDeviceToken(
    constants?.Brand ?? constants?.brand ?? constants?.Manufacturer ?? constants?.manufacturer
  )
  const model = cleanDeviceToken(constants?.Model ?? constants?.model ?? input.deviceNameHint ?? '')

  let baseName = ''
  if (brand && model) {
    baseName = model.toLowerCase().startsWith(brand.toLowerCase())
      ? model
      : `${formatBrandName(brand)} ${model}`
  } else if (model) {
    baseName = model
  } else if (platform === 'ios') {
    const idiom = cleanDeviceToken(constants?.interfaceIdiom).toLowerCase()
    if (idiom === 'pad') baseName = 'BaiShou iPad'
    else if (idiom === 'phone') baseName = 'BaiShou iPhone'
    else baseName = 'BaiShou iOS'
  } else {
    baseName = 'BaiShou Android'
  }

  const appId =
    input.applicationId !== undefined
      ? cleanDeviceToken(input.applicationId)
      : readRuntimeApplicationId()
  const isDevVariant =
    appId.toLowerCase().endsWith('.dev') ||
    (input.isDev !== undefined ? input.isDev : typeof __DEV__ === 'boolean' && __DEV__)

  const suffix = isDevVariant ? ' (Dev)' : ''
  const maxBaseLen = Math.max(1, 64 - suffix.length)
  return `${baseName.slice(0, maxBaseLen).trim()}${suffix}`
}
