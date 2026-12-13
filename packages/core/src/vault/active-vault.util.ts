function getPersonalTieBreakPriority(name?: string | null): number {
  if (!name || typeof name !== 'string') return 0
  return name.trim().toLowerCase() === 'personal' ? 10 : 0
}

function toValidTimestamp(value: unknown): number {
  if (value instanceof Date) {
    const t = value.getTime()
    return Number.isFinite(t) ? t : 0
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const t = new Date(value).getTime()
    return Number.isFinite(t) ? t : 0
  }
  return 0
}

/**
 * V2-D6：按本机 activeVaultId 解析活跃仓；找不到时按 lastAccessedAt 最大者回退。
 * 不按小窝名称（如 Personal45）降级，避免把用户实际作为主工作空间使用的带尾号小窝踢回空仓；
 * 时间戳相同或缺失时优先回退官方默认主小窝 Personal（避免误选刚扫描到的空目录）。
 * lastAccessedAt 仅作展示排序 / 无偏好时的兜底，不作为跨设备共享的活跃真相。
 */
export function pickActiveVault<T extends { id: string; name?: string; lastAccessedAt: Date }>(
  vaults: readonly T[],
  preferredId: string | null | undefined
): T | null {
  if (vaults.length === 0) return null
  const trimmed = typeof preferredId === 'string' ? preferredId.trim() : ''
  if (trimmed) {
    const hit = vaults.find((v) => v.id === trimmed)
    if (hit) return hit
  }
  return (
    [...vaults].sort((a, b) => {
      const timeDiff = toValidTimestamp(b.lastAccessedAt) - toValidTimestamp(a.lastAccessedAt)
      if (timeDiff !== 0) return timeDiff
      return getPersonalTieBreakPriority(b.name) - getPersonalTieBreakPriority(a.name)
    })[0] || null
  )
}

/** 从注册表 JSON 条目解析活跃名（path service 冷路径用） */
export function pickActiveVaultNameFromRegistryEntries(
  vaults: ReadonlyArray<{ id?: string; name?: string; lastAccessedAt?: string | number | Date }>,
  preferredId: string | null | undefined
): string | null {
  if (!Array.isArray(vaults) || vaults.length === 0) return null
  const trimmed = typeof preferredId === 'string' ? preferredId.trim() : ''
  if (trimmed) {
    const hit = vaults.find((v) => typeof v.id === 'string' && v.id === trimmed && v.name)
    if (hit?.name) return hit.name
  }
  const sorted = [...vaults].sort((a, b) => {
    const timeDiff = toValidTimestamp(b.lastAccessedAt) - toValidTimestamp(a.lastAccessedAt)
    if (timeDiff !== 0) return timeDiff
    return getPersonalTieBreakPriority(b.name) - getPersonalTieBreakPriority(a.name)
  })
  const top = sorted[0]
  return typeof top?.name === 'string' && top.name.trim() ? top.name : null
}
