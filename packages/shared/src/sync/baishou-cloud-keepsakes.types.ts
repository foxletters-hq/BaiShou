import type { TFunction } from 'i18next'
import { isBaiShouCloudAddonPlanId, type BaiShouCloudPlanId } from './baishou-cloud-account.types'
import type { KeepsakeVisualConfig } from './keepsake-visual-config'

export * from './baishou-cloud-keepsakes.cache'
export * from './keepsake-visual-config'

export const DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE = 10
export const MAX_KEEPSAKES_TICKETS_PAGE_SIZE = 20

export type BaiShouCloudTitleStylePreset = 'pure' | 'sakura' | 'breeze' | 'amber' | 'serene'

export type BaiShouCloudKeepsakeTicketKind = 'redeem_code' | 'payment_order'

export const BAISHOU_CLOUD_TITLE_STYLE_PRESETS: readonly BaiShouCloudTitleStylePreset[] = [
  'pure',
  'sakura',
  'breeze',
  'amber',
  'serene'
] as const

export interface BaiShouCloudUserTitleDto {
  id: string
  label: string
  stylePreset: BaiShouCloudTitleStylePreset
  description: string | null
  grantedAt: string
  i18nKey?: string | null
  /**
   * 信物视觉模板：仅水晶球信物下发对象，经典信物 / 历史数据为 `null` 或缺省。
   * 渲染前一律经 `resolveUserTitleVisualConfig` 宽松归一化，旧缓存缺字段零报错。
   */
  visualConfig?: KeepsakeVisualConfig | null
}

export interface BaiShouCloudRedeemedTicketDto {
  id: string
  codeMasked: string
  plainCode: string | null
  planId: BaiShouCloudPlanId
  durationDays: number
  adminMessage: string | null
  userNote: string | null
  redeemedAt: string
  ticketKind?: BaiShouCloudKeepsakeTicketKind
}

export interface BaiShouCloudKeepsakesQueryDto {
  page?: number
  pageSize?: number
}

export interface BaiShouCloudKeepsakesPaginationDto {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export interface BaiShouCloudAccountKeepsakesDto {
  equippedTitleId: string | null
  titles: BaiShouCloudUserTitleDto[]
  redeemedTickets: BaiShouCloudRedeemedTicketDto[]
  ticketsPagination?: BaiShouCloudKeepsakesPaginationDto
}

export interface BaiShouCloudEquipTitleResultDto {
  equippedTitleId: string | null
  equippedTitle: BaiShouCloudUserTitleDto | null
}

export interface BaiShouCloudUpdateTicketNoteResultDto {
  id: string
  userNote: string | null
}

function isBuiltinInitialPromiseKey(rawKey: string | null | undefined): boolean {
  const clean = (rawKey ?? '').trim()
  return clean === 'pure_white_promise' || clean === 'walking_with_ai'
}

/** 归一化纪念册票根分页请求参数（`page >= 1`，`pageSize` 严格限制在 `1..20`，默认 `10`） */
export function normalizeKeepsakesQuery(query?: BaiShouCloudKeepsakesQueryDto | null): {
  page: number
  pageSize: number
} {
  const rawPage = query?.page
  const rawPageSize = query?.pageSize
  const page =
    typeof rawPage === 'number' && Number.isFinite(rawPage) ? Math.max(1, Math.trunc(rawPage)) : 1
  const pageSize =
    typeof rawPageSize === 'number' && Number.isFinite(rawPageSize)
      ? Math.min(MAX_KEEPSAKES_TICKETS_PAGE_SIZE, Math.max(1, Math.trunc(rawPageSize)))
      : DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE
  return { page, pageSize }
}

/** 归一化纪念册查询参数与可选覆盖 Token，生成请求路径 */
export function resolveKeepsakesRequestInput(
  tokenOrQuery?: string | BaiShouCloudKeepsakesQueryDto,
  maybeQuery?: BaiShouCloudKeepsakesQueryDto
): { path: string; overrideToken?: string } {
  const token = typeof tokenOrQuery === 'string' ? tokenOrQuery.trim() : undefined
  const rawQuery =
    typeof tokenOrQuery === 'object' && tokenOrQuery !== null ? tokenOrQuery : maybeQuery
  let path = '/v1/account/keepsakes'
  if (rawQuery && (rawQuery.page !== undefined || rawQuery.pageSize !== undefined)) {
    const { page, pageSize } = normalizeKeepsakesQuery(rawQuery)
    path = `${path}?${new URLSearchParams({ page: String(page), pageSize: String(pageSize) }).toString()}`
  }
  return { path, ...(token ? { overrideToken: token } : {}) }
}

/** 归一化佩戴/卸下称号重载参数 */
export function resolveEquipTitleRequestInput(
  tokenOrInput: string | undefined | { titleId: string | null },
  maybeInput?: { titleId: string | null }
): { cleanTitleId: string | null; overrideToken?: string } {
  const overrideToken = typeof tokenOrInput === 'string' ? tokenOrInput.trim() : undefined
  const payload =
    typeof tokenOrInput === 'object' && tokenOrInput !== null
      ? tokenOrInput
      : (maybeInput ?? { titleId: null })
  const cleanTitleId = typeof payload.titleId === 'string' ? payload.titleId.trim() || null : null
  return { cleanTitleId, ...(overrideToken ? { overrideToken } : {}) }
}

/** 归一化更新票根备注重载参数 */
export function resolveTicketNoteRequestInput(
  tokenOrTicketId: string | undefined,
  ticketIdOrInput: string | { userNote: string | null },
  maybeInput?: { userNote: string | null }
): { ticketId: string; normalizedNote: string | null; overrideToken?: string } {
  const hasExplicitToken = typeof ticketIdOrInput === 'string'
  const overrideToken = hasExplicitToken ? tokenOrTicketId?.trim() : undefined
  const ticketId = (hasExplicitToken ? ticketIdOrInput : (tokenOrTicketId ?? '')).trim()
  const payload = hasExplicitToken ? (maybeInput ?? { userNote: null }) : ticketIdOrInput
  const normalizedNote =
    typeof payload.userNote === 'string' ? payload.userNote.trim() || null : null
  return { ticketId, normalizedNote, ...(overrideToken ? { overrideToken } : {}) }
}

/** 归一化纪念册票根分页响应元数据 */
export function normalizeKeepsakesPagination(
  raw: Partial<BaiShouCloudKeepsakesPaginationDto> | null | undefined,
  fallbackCount: number,
  requestedPage = 1,
  requestedPageSize = DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE
): BaiShouCloudKeepsakesPaginationDto {
  const normalizedReq = normalizeKeepsakesQuery({
    page: requestedPage,
    pageSize: requestedPageSize
  })
  const page =
    typeof raw?.page === 'number' && Number.isFinite(raw.page) && raw.page >= 1
      ? Math.trunc(raw.page)
      : normalizedReq.page
  const pageSize =
    typeof raw?.pageSize === 'number' && Number.isFinite(raw.pageSize) && raw.pageSize >= 1
      ? Math.min(MAX_KEEPSAKES_TICKETS_PAGE_SIZE, Math.trunc(raw.pageSize))
      : normalizedReq.pageSize
  const total =
    typeof raw?.total === 'number' && Number.isFinite(raw.total) && raw.total >= 0
      ? Math.trunc(raw.total)
      : Math.max(0, fallbackCount)
  const totalPages =
    typeof raw?.totalPages === 'number' && Number.isFinite(raw.totalPages) && raw.totalPages >= 1
      ? Math.trunc(raw.totalPages)
      : Math.max(1, Math.ceil(total / pageSize))
  return { page, pageSize, total, totalPages }
}

/** 判断票根是否为微信/支付宝实付订阅订单（而非兑换码） */
export function isKeepsakePaymentOrderTicket(
  ticket: Pick<BaiShouCloudRedeemedTicketDto, 'id' | 'ticketKind'>
): boolean {
  return ticket.ticketKind === 'payment_order' || ticket.id.startsWith('order:')
}

/** 归一化称号视觉母版枚举，识别 `'pure'` 与四季母版，未知或空值安全回退到 `'amber'`（秋晓鎏金） */
export function normalizeBaiShouCloudTitleStylePreset(raw: unknown): BaiShouCloudTitleStylePreset {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase()
    if (
      clean === 'pure' ||
      clean === 'sakura' ||
      clean === 'breeze' ||
      clean === 'amber' ||
      clean === 'serene'
    ) {
      return clean
    }
  }
  return 'amber'
}

/**
 * 解析云端称号生效的视觉母版：
 * 对旧版缓存的内置初始称号（`i18nKey === 'walking_with_ai'` 且旧母版为 `'sakura'` 或空）平滑升级至 `'pure'`，
 * 对 `'pure_white_promise'` 默认兜底 `'pure'`，其余正常走 `normalizeBaiShouCloudTitleStylePreset`。
 */
export function resolveCloudUserTitlePreset(
  input: { stylePreset?: unknown; i18nKey?: string | null } | null | undefined
): BaiShouCloudTitleStylePreset {
  const key = (input?.i18nKey ?? '').trim()
  const rawPreset =
    typeof input?.stylePreset === 'string' ? input.stylePreset.trim().toLowerCase() : ''
  if (key === 'pure_white_promise' && !rawPreset) {
    return 'pure'
  }
  if (key === 'walking_with_ai' && (!rawPreset || rawPreset === 'sakura')) {
    return 'pure'
  }
  return normalizeBaiShouCloudTitleStylePreset(input?.stylePreset)
}

/** 根据兑换票根 `planId` 解析四季专属底纹母版（`serene_*` 与 `addon_*` 归入冬晴冰蓝，未知回退秋晓） */
export function resolveBaiShouCloudTicketSeasonPreset(
  planId: string | null | undefined
): BaiShouCloudTitleStylePreset {
  const clean = (planId ?? '').trim().toLowerCase()
  if (clean === 'sakura' || clean.startsWith('sakura_') || clean.startsWith('sakura-')) {
    return 'sakura'
  }
  if (clean === 'breeze' || clean.startsWith('breeze_') || clean.startsWith('breeze-')) {
    return 'breeze'
  }
  if (clean === 'amber' || clean.startsWith('amber_') || clean.startsWith('amber-')) {
    return 'amber'
  }
  if (
    clean === 'serene' ||
    clean.startsWith('serene_') ||
    clean.startsWith('serene-') ||
    clean === 'addon' ||
    clean.startsWith('addon_') ||
    clean.startsWith('addon-')
  ) {
    return 'serene'
  }
  return 'amber'
}

/**
 * 解析云端称号的多语言显示名称：
 * 若 `i18nKey` 命中 `'pure_white_promise'`（或旧缓存兼容键 `'walking_with_ai'`），统一返回「纯白的约定」四语种文案；
 * 若 `i18nKey` 为 `null` 或未收录（管理员后台颁发的自定义称号），直接原样返回 `label`。
 */
export function resolveCloudUserTitleLabel(
  input: { label?: string | null; i18nKey?: string | null } | null | undefined,
  t: TFunction
): string {
  if (!input) return ''
  const rawLabel = (input.label ?? '').trim()
  if (isBuiltinInitialPromiseKey(input.i18nKey)) {
    return t('official_cloud.builtin_title_pure_white_promise_label', '纯白的约定').trim()
  }
  return rawLabel
}

/**
 * 解析云端称号的多语言描述文案：
 * 内置初始称号（含旧缓存 `'walking_with_ai'`）统一映射为「纯白的约定」四语种描述，自定义称号原样返回 `description`。
 */
export function resolveCloudUserTitleDescription(
  input:
    | Pick<BaiShouCloudUserTitleDto, 'description' | 'i18nKey'>
    | { description?: string | null; i18nKey?: string | null }
    | null
    | undefined,
  t: TFunction
): string | null {
  if (!input) return null
  const rawDesc = (input.description ?? '').trim()
  if (isBuiltinInitialPromiseKey(input.i18nKey)) {
    const localized = t(
      'official_cloud.builtin_title_pure_white_promise_desc',
      '守护初见时那份纯白无瑕的约定'
    ).trim()
    return localized || null
  }
  return rawDesc || null
}

/** 将 ISO 日期格式化为藏书票/邮戳点分格式 `YYYY.MM.DD`；无效或空值返回 `null` */
export function formatKeepsakeFirstMetDotDate(iso: string | null | undefined): string | null {
  const clean = (iso ?? '').trim()
  if (!clean) return null
  const dt = new Date(clean)
  if (Number.isNaN(dt.getTime())) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(clean)
    return match ? `${match[1]}.${match[2]}.${match[3]}` : null
  }
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  return `${y}.${m}.${d}`
}

/** 生成纪念册顶部「初见藏书票」单行摘要文案（如 `Alice 的纪念册 · 初见于 2026.10.04`） */
export function formatKeepsakeExLibrisLine(params: {
  nickname?: string | null
  createdAt?: string | null
  t: TFunction
}): string | null {
  const { nickname, createdAt, t } = params
  const cleanName = (nickname ?? '').trim()
  if (!cleanName) return null
  const dotDate = formatKeepsakeFirstMetDotDate(createdAt)
  if (dotDate) {
    return t('official_cloud.keepsake_ex_libris_with_date', '{{name}} 的纪念册 · 初见于 {{date}}', {
      name: cleanName,
      date: dotDate
    })
  }
  return t('official_cloud.keepsake_ex_libris_name_only', '{{name}} 的纪念册', {
    name: cleanName
  })
}

export function resolveKeepsakeSeasonName(
  preset: BaiShouCloudTitleStylePreset,
  t: TFunction
): string {
  switch (preset) {
    case 'pure':
      return t('official_cloud.keepsake_season_pure', '纯白 · 初见')
    case 'sakura':
      return t('official_cloud.keepsake_season_sakura', '春樱')
    case 'breeze':
      return t('official_cloud.keepsake_season_breeze', '夏风')
    case 'serene':
      return t('official_cloud.keepsake_season_serene', '冬晴')
    case 'amber':
    default:
      return t('official_cloud.keepsake_season_amber', '秋晓')
  }
}

export function formatKeepsakeTicketPlanSummary(
  ticket: Pick<BaiShouCloudRedeemedTicketDto, 'planId' | 'durationDays'>,
  t: TFunction
): string {
  if (isBaiShouCloudAddonPlanId(ticket.planId) || ticket.durationDays <= 0) {
    return t('official_cloud.addon_card_title', '下载流量加油包 · 10GB')
  }
  const seasonPreset = resolveBaiShouCloudTicketSeasonPreset(ticket.planId)
  const seasonName = resolveKeepsakeSeasonName(seasonPreset, t)
  return t('official_cloud.keepsake_ticket_plan_days', '{{season}} · {{days}}天', {
    season: seasonName,
    days: ticket.durationDays
  })
}
