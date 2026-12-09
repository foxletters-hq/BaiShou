import {
  DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE,
  getCachedKeepsakes,
  getKeepsakesCacheMutationEpoch,
  normalizeKeepsakesPagination,
  normalizeKeepsakesQuery,
  normalizeKeepsakeVisualConfig,
  patchCachedKeepsakes,
  setCachedKeepsakes,
  type BaiShouCloudAccountKeepsakesDto,
  type BaiShouCloudEquipTitleResultDto,
  type BaiShouCloudKeepsakesQueryDto,
  type BaiShouCloudUpdateTicketNoteResultDto,
  type BaiShouCloudUserTitleDto
} from '@baishou/shared'
import { mobileBaiShouCloudSessionStore } from './mobile-baishou-cloud-session.store'

/**
 * 透传并宽松归一化称号的 `visualConfig`：
 * - 旧数据缺省 `visualConfig` 时原样返回，避免破坏存量字段结构；
 * - 存在 `visualConfig` 时经共享宽松归一化兜底，未来未知枚举或非法色值零报错。
 */
function normalizeMobileCloudUserTitle(
  title: BaiShouCloudUserTitleDto | null | undefined
): BaiShouCloudUserTitleDto | null {
  if (!title) return null
  if (title.visualConfig === undefined) return title
  return {
    ...title,
    visualConfig: normalizeKeepsakeVisualConfig(title.visualConfig)
  }
}

export async function fetchMobileCloudEquippedTitle(
  apiBaseUrl?: string
): Promise<BaiShouCloudEquipTitleResultDto> {
  const before = await mobileBaiShouCloudSessionStore.getSessionState()
  const snapshotUid = before.user?.id ?? null
  const startMutationEpoch = getKeepsakesCacheMutationEpoch()
  const client = mobileBaiShouCloudSessionStore.createApiClient(apiBaseUrl || before.apiBaseUrl)
  const res = await client.getEquippedTitle()
  const nextEquipped = normalizeMobileCloudUserTitle(res.equippedTitle)
  const nextEquippedId = res.equippedTitleId ?? nextEquipped?.id ?? null

  const after = await mobileBaiShouCloudSessionStore.getSessionState()
  if (
    snapshotUid &&
    after.loggedIn &&
    after.user?.id === snapshotUid &&
    getKeepsakesCacheMutationEpoch() === startMutationEpoch
  ) {
    const cachedPage1 = getCachedKeepsakes(snapshotUid, 1)
    if (cachedPage1 && cachedPage1.equippedTitleId !== nextEquippedId) {
      patchCachedKeepsakes(snapshotUid, (prev) => ({
        ...prev,
        equippedTitleId: nextEquippedId
      }))
    }
    if (
      after.user.equippedTitle === undefined ||
      JSON.stringify(after.user.equippedTitle) !== JSON.stringify(nextEquipped)
    ) {
      await mobileBaiShouCloudSessionStore.updateCachedUser({
        equippedTitle: nextEquipped
      })
    }
  }

  return {
    equippedTitleId: nextEquippedId,
    equippedTitle: nextEquipped
  }
}

export async function fetchMobileCloudKeepsakes(
  apiBaseUrl?: string,
  query?: BaiShouCloudKeepsakesQueryDto
): Promise<BaiShouCloudAccountKeepsakesDto> {
  const before = await mobileBaiShouCloudSessionStore.getSessionState()
  const snapshotUid = before.user?.id ?? null
  const startMutationEpoch = getKeepsakesCacheMutationEpoch()
  const normalizedQuery = normalizeKeepsakesQuery(query)
  const client = mobileBaiShouCloudSessionStore.createApiClient(apiBaseUrl || before.apiBaseUrl)
  const data = await client.getKeepsakes(normalizedQuery)
  const ticketsList = Array.isArray(data?.redeemedTickets) ? data.redeemedTickets : []
  const normalized: BaiShouCloudAccountKeepsakesDto = {
    equippedTitleId: data?.equippedTitleId ?? null,
    titles: Array.isArray(data?.titles)
      ? data.titles.map((item) => normalizeMobileCloudUserTitle(item) ?? item)
      : [],
    redeemedTickets: ticketsList,
    ticketsPagination: normalizeKeepsakesPagination(
      data?.ticketsPagination,
      ticketsList.length,
      normalizedQuery.page,
      normalizedQuery.pageSize || DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE
    )
  }

  if (getKeepsakesCacheMutationEpoch() !== startMutationEpoch) {
    return getCachedKeepsakes(snapshotUid, normalizedQuery.page) ?? normalized
  }

  const after = await mobileBaiShouCloudSessionStore.getSessionState()
  if (
    snapshotUid &&
    after.loggedIn &&
    after.user?.id === snapshotUid &&
    getKeepsakesCacheMutationEpoch() === startMutationEpoch
  ) {
    setCachedKeepsakes(snapshotUid, normalized, normalizedQuery.page)
    const resolvedEquipped = normalized.equippedTitleId
      ? (normalized.titles.find((item) => item.id === normalized.equippedTitleId) ?? null)
      : null
    if (
      after.user.equippedTitle === undefined ||
      JSON.stringify(after.user.equippedTitle) !== JSON.stringify(resolvedEquipped)
    ) {
      await mobileBaiShouCloudSessionStore.updateCachedUser({
        equippedTitle: resolvedEquipped
      })
    }
  }

  return normalized
}

export async function equipMobileCloudTitle(
  titleId: string | null,
  apiBaseUrl?: string
): Promise<BaiShouCloudEquipTitleResultDto> {
  const before = await mobileBaiShouCloudSessionStore.getSessionState()
  const snapshotUid = before.user?.id ?? null
  const client = mobileBaiShouCloudSessionStore.createApiClient(apiBaseUrl || before.apiBaseUrl)
  const res = await client.equipTitle({ titleId })
  const nextEquipped = normalizeMobileCloudUserTitle(res.equippedTitle)

  const after = await mobileBaiShouCloudSessionStore.getSessionState()
  if (snapshotUid && after.loggedIn && after.user?.id === snapshotUid) {
    patchCachedKeepsakes(snapshotUid, (prev) => ({
      ...prev,
      equippedTitleId: res.equippedTitleId ?? null
    }))
    await mobileBaiShouCloudSessionStore.updateCachedUser({
      equippedTitle: nextEquipped
    })
  }

  return {
    equippedTitleId: res.equippedTitleId ?? null,
    equippedTitle: nextEquipped
  }
}

export async function updateMobileCloudTicketNote(
  ticketId: string,
  userNote: string | null,
  apiBaseUrl?: string,
  page = 1
): Promise<BaiShouCloudUpdateTicketNoteResultDto> {
  const before = await mobileBaiShouCloudSessionStore.getSessionState()
  const snapshotUid = before.user?.id ?? null
  const client = mobileBaiShouCloudSessionStore.createApiClient(apiBaseUrl || before.apiBaseUrl)
  const res = await client.updateKeepsakeTicketNote(ticketId, { userNote })
  if (snapshotUid) {
    patchCachedKeepsakes(
      snapshotUid,
      (prev) => ({
        ...prev,
        redeemedTickets: prev.redeemedTickets.map((item) =>
          item.id === ticketId ? { ...item, userNote: res.userNote ?? null } : item
        )
      }),
      page
    )
  }
  return res
}
