import type {
  BaiShouCloudAccountKeepsakesDto,
  BaiShouCloudUserTitleDto
} from './baishou-cloud-keepsakes.types'
import { cloneKeepsakeVisualConfig } from './keepsake-visual-config'

let activeCachedUserId: string | null = null
let keepsakesCacheMutationEpoch = 0
const keepsakesByScopeKey = new Map<string, BaiShouCloudAccountKeepsakesDto>()

/**
 * 读取当前内存纪念册缓存的变更代数（每次局部写入或清空单调递增），
 * 用于防止在途的旧 `GET /v1/account/keepsakes` 回包反向覆盖用户刚保存的票根批注或称号状态。
 */
export function getKeepsakesCacheMutationEpoch(): number {
  return keepsakesCacheMutationEpoch
}

function normalizeCacheUserId(userId: string | null | undefined): string | null {
  const clean = (userId ?? '').trim()
  return clean ? clean : null
}

function normalizeCachePage(page?: number | null): number {
  if (typeof page !== 'number' || !Number.isFinite(page)) return 1
  return Math.max(1, Math.trunc(page))
}

function makeScopeKey(userId: string, page: number): string {
  return `${userId}:p${page}`
}

/** 拷贝单个称号，`visualConfig` 嵌套对象同样深拷贝，避免缓存与 UI 共享可变引用 */
function cloneUserTitle(item: BaiShouCloudUserTitleDto): BaiShouCloudUserTitleDto {
  if (item.visualConfig === undefined) return { ...item }
  return { ...item, visualConfig: cloneKeepsakeVisualConfig(item.visualConfig) ?? null }
}

function cloneKeepsakes(data: BaiShouCloudAccountKeepsakesDto): BaiShouCloudAccountKeepsakesDto {
  return {
    equippedTitleId: data.equippedTitleId ?? null,
    titles: Array.isArray(data.titles) ? data.titles.map(cloneUserTitle) : [],
    redeemedTickets: Array.isArray(data.redeemedTickets)
      ? data.redeemedTickets.map((item) => ({ ...item }))
      : [],
    ...(data.ticketsPagination ? { ticketsPagination: { ...data.ticketsPagination } } : {})
  }
}

/**
 * 读取指定云账号与票根页码的内存纪念册 SWR 缓存（0 延迟秒开渲染）。
 */
export function getCachedKeepsakes(
  userId: string | null | undefined,
  page = 1
): BaiShouCloudAccountKeepsakesDto | null {
  const uid = normalizeCacheUserId(userId)
  if (!uid) return null
  const hit = keepsakesByScopeKey.get(makeScopeKey(uid, normalizeCachePage(page)))
  return hit ? cloneKeepsakes(hit) : null
}

/**
 * 写入指定云账号与页码的内存纪念册缓存。
 * 检测到切换账号时自动清空旧账号全部页缓存，并同步同一账号其他已缓存页的称号状态。
 */
export function setCachedKeepsakes(
  userId: string | null | undefined,
  data: BaiShouCloudAccountKeepsakesDto,
  page = 1
): BaiShouCloudAccountKeepsakesDto {
  const next = cloneKeepsakes(data)
  const uid = normalizeCacheUserId(userId)
  if (!uid) return next
  if (activeCachedUserId && activeCachedUserId !== uid) {
    keepsakesCacheMutationEpoch += 1
    keepsakesByScopeKey.clear()
  }
  activeCachedUserId = uid
  const targetPage = normalizeCachePage(data.ticketsPagination?.page ?? page)
  const targetKey = makeScopeKey(uid, targetPage)
  keepsakesByScopeKey.set(targetKey, next)

  const prefix = `${uid}:p`
  for (const [scopeKey, existing] of keepsakesByScopeKey.entries()) {
    if (scopeKey === targetKey || !scopeKey.startsWith(prefix)) continue
    keepsakesByScopeKey.set(scopeKey, {
      ...existing,
      equippedTitleId: next.equippedTitleId,
      titles: next.titles.map(cloneUserTitle)
    })
  }

  return cloneKeepsakes(next)
}

/**
 * 在当前云账号全部已缓存页上执行局部不可变更新（如切换佩戴称号、保存某页票根备注）。
 */
export function patchCachedKeepsakes(
  userId: string | null | undefined,
  updater: (prev: BaiShouCloudAccountKeepsakesDto) => BaiShouCloudAccountKeepsakesDto,
  page = 1
): BaiShouCloudAccountKeepsakesDto | null {
  const uid = normalizeCacheUserId(userId)
  if (!uid) return null
  keepsakesCacheMutationEpoch += 1
  const prefix = `${uid}:p`
  let matchedAny = false
  for (const [scopeKey, existing] of keepsakesByScopeKey.entries()) {
    if (!scopeKey.startsWith(prefix)) continue
    matchedAny = true
    keepsakesByScopeKey.set(scopeKey, cloneKeepsakes(updater(cloneKeepsakes(existing))))
  }
  if (!matchedAny) return null
  const activeHit = keepsakesByScopeKey.get(makeScopeKey(uid, normalizeCachePage(page)))
  return activeHit ? cloneKeepsakes(activeHit) : null
}

/**
 * 不可变更新单张纪念票根的私人批注（供桌面端、移动端与 SWR 缓存复用）。
 */
export function applyKeepsakeTicketNoteUpdate(
  prev: BaiShouCloudAccountKeepsakesDto,
  ticketId: string,
  userNote: string | null
): BaiShouCloudAccountKeepsakesDto {
  return {
    ...prev,
    redeemedTickets: prev.redeemedTickets.map((item) =>
      item.id === ticketId ? { ...item, userNote } : item
    )
  }
}

/**
 * 不可变更新当前佩戴称号 ID（供桌面端、移动端与 SWR 缓存复用）。
 */
export function applyKeepsakeEquippedTitleUpdate(
  prev: BaiShouCloudAccountKeepsakesDto,
  equippedTitleId: string | null
): BaiShouCloudAccountKeepsakesDto {
  return {
    ...prev,
    equippedTitleId
  }
}

/**
 * 清空纪念册内存缓存（退出云账号、切换账号或单测重置时调用）。
 */
export function clearCachedKeepsakes(userId?: string | null): void {
  keepsakesCacheMutationEpoch += 1
  const uid = normalizeCacheUserId(userId)
  if (!uid) {
    keepsakesByScopeKey.clear()
    activeCachedUserId = null
    return
  }
  const prefix = `${uid}:p`
  for (const scopeKey of Array.from(keepsakesByScopeKey.keys())) {
    if (scopeKey.startsWith(prefix)) {
      keepsakesByScopeKey.delete(scopeKey)
    }
  }
  if (activeCachedUserId === uid) {
    activeCachedUserId = null
  }
}
