import type { TFunction } from 'i18next'
import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  DEFAULT_BAISHOU_CLOUD_API_URL,
  DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH,
  formatBaiShouCloudBytes,
  normalizeBaiShouCloudApiBaseUrl,
  normalizeIncrementalSyncPathPrefix,
  normalizeIncrementalSyncRemoteUrl,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudPlanTier,
  type S3SyncConfig
} from '@baishou/shared'

export type SelfHostedSyncTarget = 's3' | 'webdav'

export type PlanCardActionKind = 'subscribe' | 'renew' | 'upgrade' | 'switch'

const SEASONAL_TIER_ORDER: readonly BaiShouCloudPlanTier[] = ['sakura', 'breeze', 'amber', 'serene']

export interface SelfHostedSyncFormState {
  enabled: boolean
  target: SelfHostedSyncTarget
  endpoint: string
  region: string
  bucket: string
  s3AccessKey: string
  s3SecretKey: string
  s3Path: string
  webdavUrl: string
  webdavUsername: string
  webdavPassword: string
  webdavPath: string
  fileConcurrency: number
  chunkConcurrency: number
  maxDivergencePercent: number
  cloudApiBaseUrl: string
}

export function formatCloudBytes(bytes: number): string {
  return formatBaiShouCloudBytes(bytes)
}

export function resolveTierHumanCapacityHint(
  tier: BaiShouCloudPlanTier | null | undefined,
  t: TFunction
): string | null {
  switch (tier) {
    case 'sakura':
      return t(
        'official_cloud.plan_human_sakura',
        '纯文字轻量记录 · 约两千万字文本或 200 张高清压缩图片'
      )
    case 'breeze':
      return t('official_cloud.plan_human_breeze', '日常图文记录 · 约可存 2,000+ 张高清压缩图片')
    case 'amber':
      return t('official_cloud.plan_human_amber', '高频图文记录 · 约可存 6,000+ 张高清压缩图片')
    case 'serene':
      return t('official_cloud.plan_human_serene', '大容量长期归档 · 约可存 20,000+ 张高清压缩图片')
    default:
      return null
  }
}

export function formatPriceYuan(priceCents: number): string {
  return `¥${(priceCents / 100).toFixed(2)}`
}

export function formatCloudDate(iso: string | null | undefined, t: TFunction): string {
  if (!iso) return t('official_cloud.date_unset', '未设置')
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return iso
  return dt.toLocaleString()
}

export function calcUsagePercent(used: number, max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 0
  return Math.min(100, Math.max(0, Math.round((used / max) * 100)))
}

export function resolveTierFromPlanId(
  planId: string | null | undefined,
  plans?: BaiShouCloudPlanSpecDto[]
): BaiShouCloudPlanTier | null {
  if (!planId) return null
  const catalog = plans && plans.length > 0 ? plans : BAISHOU_CLOUD_FALLBACK_PLANS
  const hit = catalog.find((p) => p.planId === planId)
  if (hit) return hit.tier
  for (const tier of SEASONAL_TIER_ORDER) {
    if (planId.startsWith(tier)) return tier
  }
  return null
}

export function resolvePlanCardActionKind(
  itemTier: BaiShouCloudPlanTier,
  activeTier: BaiShouCloudPlanTier | null,
  hasActiveSubscription: boolean
): PlanCardActionKind {
  if (!hasActiveSubscription || !activeTier) return 'subscribe'
  const itemIdx = SEASONAL_TIER_ORDER.indexOf(itemTier)
  const activeIdx = SEASONAL_TIER_ORDER.indexOf(activeTier)
  if (itemIdx < 0 || activeIdx < 0) return 'subscribe'
  if (itemIdx === activeIdx) return 'renew'
  return itemIdx > activeIdx ? 'upgrade' : 'switch'
}

export function formatCloudDeviceIpLabel(
  lastIp: string | null | undefined,
  t: TFunction
): string | null {
  const trimmed = lastIp?.trim()
  if (!trimmed) return null
  const lower = trimmed.toLowerCase()
  if (
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '::ffff:127.0.0.1' ||
    lower === 'localhost'
  ) {
    const cleanLoopback = lower === '::ffff:127.0.0.1' ? '127.0.0.1' : trimmed
    return t('official_cloud.device_local_dev_ip', '本机联调环境 ({{ip}})', {
      ip: cleanLoopback
    })
  }
  return t('official_cloud.device_public_ip', 'IP: {{ip}}', { ip: trimmed })
}

export async function compressCloudAvatarFileToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('INVALID_IMAGE_FILE')
  }
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('READ_IMAGE_FAILED'))
    reader.readAsDataURL(file)
  })

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('DECODE_IMAGE_FAILED'))
    el.src = rawDataUrl
  })

  const targetSize = 160
  const canvas = document.createElement('canvas')
  canvas.width = targetSize
  canvas.height = targetSize
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('CANVAS_UNAVAILABLE')
  }

  const side = Math.max(
    1,
    Math.min(img.naturalWidth || targetSize, img.naturalHeight || targetSize)
  )
  const sx = Math.max(0, Math.floor(((img.naturalWidth || side) - side) / 2))
  const sy = Math.max(0, Math.floor(((img.naturalHeight || side) - side) / 2))
  ctx.clearRect(0, 0, targetSize, targetSize)
  ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize)

  const webp = canvas.toDataURL('image/webp', 0.82)
  if (webp.startsWith('data:image/webp') && webp.length <= 78_000) {
    return webp
  }
  const jpeg80 = canvas.toDataURL('image/jpeg', 0.8)
  if (jpeg80.length <= 78_000) {
    return jpeg80
  }
  return canvas.toDataURL('image/jpeg', 0.65)
}

export function formatTierBadgeLabel(
  tier: BaiShouCloudPlanTier | null | undefined,
  t: TFunction
): string {
  switch (tier) {
    case 'sakura':
      return t('official_cloud.tier_sakura', '🌸 春樱 · Sakura')
    case 'breeze':
      return t('official_cloud.tier_breeze', '🎐 夏风 · Breeze')
    case 'amber':
      return t('official_cloud.tier_amber', '🍂 秋晓 · Amber')
    case 'serene':
      return t('official_cloud.tier_serene', '⛄ 冬晴 · Serene')
    case 'addon':
      return t('official_cloud.tier_addon', '下载流量加油包 · 10GB')
    default:
      return t('official_cloud.tier_none', '未开通订阅')
  }
}

export function resolveTierHeroDisplay(
  tier: BaiShouCloudPlanTier | null | undefined,
  t: TFunction
): { emblem: '🌸' | '🎐' | '🍂' | '⛄' | null; name: string } {
  switch (tier) {
    case 'sakura':
      return {
        emblem: '🌸',
        name: t('official_cloud.tier_sakura', '🌸 春樱 · Sakura').replace(/^🌸\s*/, '')
      }
    case 'breeze':
      return {
        emblem: '🎐',
        name: t('official_cloud.tier_breeze', '🎐 夏风 · Breeze').replace(/^🎐\s*/, '')
      }
    case 'amber':
      return {
        emblem: '🍂',
        name: t('official_cloud.tier_amber', '🍂 秋晓 · Amber').replace(/^🍂\s*/, '')
      }
    case 'serene':
      return {
        emblem: '⛄',
        name: t('official_cloud.tier_serene', '⛄ 冬晴 · Serene').replace(/^⛄\s*/, '')
      }
    case 'addon':
      return {
        emblem: null,
        name: t('official_cloud.addon_card_title', '下载流量加油包 · 10GB').replace(/^➕\s*/, '')
      }
    default:
      return {
        emblem: '🌸',
        name: t('official_cloud.tier_sakura', '🌸 春樱 · Sakura').replace(/^🌸\s*/, '')
      }
  }
}

export function buildSelfHostedSyncConfigPayload(
  form: SelfHostedSyncFormState,
  options?: { preserveOfficialCloudActive?: boolean }
): Partial<S3SyncConfig> {
  const isWebDav = form.target === 'webdav'
  const normalizedS3Path = normalizeIncrementalSyncPathPrefix(form.s3Path)
  const normalizedWebdavPath = normalizeIncrementalSyncPathPrefix(form.webdavPath)
  const basePayload: Partial<S3SyncConfig> = {
    enabled: options?.preserveOfficialCloudActive ? true : form.enabled,
    target: options?.preserveOfficialCloudActive ? 'baishou-cloud' : form.target,
    cloudApiBaseUrl: normalizeBaiShouCloudApiBaseUrl(
      form.cloudApiBaseUrl || DEFAULT_BAISHOU_CLOUD_API_URL
    ),
    endpoint: normalizeIncrementalSyncRemoteUrl(form.endpoint),
    region: form.region.trim(),
    bucket: form.bucket.trim(),
    webdavUrl: normalizeIncrementalSyncRemoteUrl(form.webdavUrl),
    accessKey: isWebDav ? form.webdavUsername.trim() : form.s3AccessKey.trim(),
    secretKey: isWebDav ? form.webdavPassword : form.s3SecretKey,
    path: options?.preserveOfficialCloudActive
      ? ''
      : isWebDav
        ? normalizedWebdavPath
        : normalizedS3Path,
    s3AccessKey: form.s3AccessKey.trim(),
    s3SecretKey: form.s3SecretKey,
    s3Path: normalizedS3Path,
    webdavUsername: form.webdavUsername.trim(),
    webdavPassword: form.webdavPassword,
    webdavPath: normalizedWebdavPath,
    fileConcurrency: form.fileConcurrency || 5,
    chunkConcurrency: form.chunkConcurrency || 5,
    maxDivergencePercent: form.maxDivergencePercent ?? 100
  }
  return basePayload
}

export function buildOfficialCloudSyncConfigPayload(
  existing: Partial<S3SyncConfig> | null | undefined,
  enabled: boolean,
  apiBaseUrl: string,
  cloudUserId?: string | null
): Partial<S3SyncConfig> {
  const prev = existing ?? {}
  const normalizedUrl = normalizeBaiShouCloudApiBaseUrl(
    apiBaseUrl || prev.cloudApiBaseUrl || DEFAULT_BAISHOU_CLOUD_API_URL
  )
  const resolvedUid = (cloudUserId ?? prev.cloudUserId ?? '').trim()
  return {
    ...prev,
    enabled,
    target: 'baishou-cloud',
    cloudApiBaseUrl: normalizedUrl,
    ...(resolvedUid ? { cloudUserId: resolvedUid } : {}),
    path: '',
    endpoint: prev.endpoint ?? '',
    region: prev.region ?? '',
    bucket: prev.bucket ?? '',
    accessKey: prev.accessKey ?? '',
    secretKey: prev.secretKey ?? '',
    s3AccessKey: prev.s3AccessKey ?? (prev.target === 's3' ? (prev.accessKey ?? '') : ''),
    s3SecretKey: prev.s3SecretKey ?? (prev.target === 's3' ? (prev.secretKey ?? '') : ''),
    s3Path:
      prev.s3Path ??
      (prev.target === 's3'
        ? (prev.path ?? DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH)
        : DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH),
    webdavUrl: prev.webdavUrl ?? '',
    webdavUsername: prev.webdavUsername ?? (prev.target === 'webdav' ? (prev.accessKey ?? '') : ''),
    webdavPassword: prev.webdavPassword ?? (prev.target === 'webdav' ? (prev.secretKey ?? '') : ''),
    webdavPath:
      prev.webdavPath ??
      (prev.target === 'webdav'
        ? (prev.path ?? DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH)
        : DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH),
    fileConcurrency: prev.fileConcurrency ?? 5,
    chunkConcurrency: prev.chunkConcurrency ?? 5,
    maxDivergencePercent: prev.maxDivergencePercent ?? 100
  }
}
