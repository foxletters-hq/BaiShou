const SEMVER_CORE_RE = /(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/

/**
 * 从任意版本串提取 semver 数字段（供 electron-updater / package.json 使用）。
 * 兼容历史 `Next-1.0.0` 与纯数字 `2.0.0`。
 */
export function toElectronSemver(raw: string | undefined | null): string {
  const cleaned = (raw ?? '').trim().replace(/^v+/i, '')
  if (!cleaned) return '0.0.0'

  const withoutLinePrefix = cleaned.replace(/^next[-.\s]*/i, '').trim()
  const candidate = withoutLinePrefix || cleaned
  const match = candidate.match(SEMVER_CORE_RE)
  return match?.[1] ?? '0.0.0'
}

/** 规范化应用版本号（仅 semver 数字段） */
export function normalizeAppVersionNumber(raw: string | undefined | null): string {
  return toElectronSemver(raw)
}

/** 组装展示版本：`v2.0.0`（保留旧函数名兼容调用方） */
export function buildNextMarketingVersion(versionNumber: string): string {
  const num = normalizeAppVersionNumber(versionNumber)
  if (!num || num === '0.0.0') return 'v0.0.0'
  return `v${num}`
}

/** About / 设置页展示：`v2.0.0` */
export function formatAppVersion(raw: string | undefined | null): string {
  const cleaned = (raw ?? '').trim().replace(/^v+/i, '')
  if (!cleaned) return ''

  const semver = toElectronSemver(cleaned)
  if (semver !== '0.0.0') {
    return `v${semver}`
  }

  return `v${cleaned}`
}
