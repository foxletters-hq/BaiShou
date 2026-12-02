import type { TFunction } from 'i18next'
import type { VaultDiaryHistoryEntry, VaultDiaryHistoryGroup } from '@baishou/shared'

export type VersionsFilterMode = 'all' | 'deleted'

export const VAULT_PICKER_PAGE_SIZE = 6

export interface VersionDetailBadgeThemeColors {
  bgApp: string
  borderMuted: string
  primary: string
  primaryLight: string
  error: string
  errorContainer: string
  onErrorContainer?: string
  textSecondary: string
}

export function resolveMobileVersionDetailStateBadge(params: {
  isDeletedEntry: boolean
  loading: boolean
  versionCount: number
  colors: VersionDetailBadgeThemeColors
  t: TFunction
}): {
  backgroundColor: string
  borderColor?: string
  textColor: string
  label: string
} {
  const { isDeletedEntry, loading, versionCount, colors, t } = params
  if (!isDeletedEntry) {
    return {
      backgroundColor: colors.primaryLight,
      textColor: colors.primary,
      label: t('official_cloud.versions_state_active', '正常存在')
    }
  }
  if (!loading && versionCount === 0) {
    return {
      backgroundColor: colors.bgApp,
      borderColor: colors.borderMuted,
      textColor: colors.textSecondary,
      label: t('official_cloud.versions_state_deleted_empty', '已删除 · 无留存快照')
    }
  }
  return {
    backgroundColor: colors.errorContainer,
    textColor: colors.onErrorContainer ?? colors.error,
    label: t('official_cloud.versions_state_deleted_recoverable', '已删除 · 可找回')
  }
}

export function resolveMobileVersionsBodySections(params: {
  filterMode: VersionsFilterMode
  entries: readonly VaultDiaryHistoryEntry[]
}): {
  showCalendar: boolean
  showEntryList: boolean
  listedEntries: VaultDiaryHistoryEntry[]
} {
  if (params.filterMode === 'deleted') {
    const deletedEntries = params.entries.filter((e) => e.isDeleted)
    return {
      showCalendar: false,
      showEntryList: true,
      listedEntries: deletedEntries
    }
  }
  return {
    showCalendar: true,
    showEntryList: false,
    listedEntries: []
  }
}

export function resolveMobileVersionDetailFooterState(params: {
  isDeletedEntry: boolean
  isSelectedProtected: boolean
  hasPurgeableHistory: boolean
  hasSelectedVersion: boolean
  canRestoreSelected: boolean
  busyAction: 'restore' | 'delete' | 'purge' | null
  loadingPreview: boolean
  t: TFunction
}): {
  protectedHint: string | null
  isPurgeDisabled: boolean
  isDeleteDisabled: boolean
  isRestoreDisabled: boolean
} {
  const {
    isDeletedEntry,
    isSelectedProtected,
    hasPurgeableHistory,
    hasSelectedVersion,
    canRestoreSelected,
    busyAction,
    loadingPreview,
    t
  } = params

  let protectedHint: string | null = null
  if (!isDeletedEntry && isSelectedProtected) {
    protectedHint = hasPurgeableHistory
      ? t(
          'official_cloud.versions_latest_selected_protected_hint',
          '当前选中的是正在使用的最新正文（受保护不可删除）；点选上方旧时间点快照可单独删除或恢复，也可点击「彻底清除历史」清空全部旧快照。'
        )
      : t(
          'official_cloud.versions_latest_only_protected_hint',
          '当前仅存正在使用的最新日记正文（受保护不可在此删除）；修改日记后产生的旧历史快照可在此回退或清理。'
        )
  }

  return {
    protectedHint,
    isPurgeDisabled: !hasPurgeableHistory || busyAction !== null,
    isDeleteDisabled: !hasSelectedVersion || isSelectedProtected || busyAction !== null,
    isRestoreDisabled: !canRestoreSelected || busyAction !== null || loadingPreview
  }
}

export function paginateVaultHistoryGroups(params: {
  groups: readonly VaultDiaryHistoryGroup[]
  query: string
  page: number
  pageSize?: number
}): {
  filteredGroups: VaultDiaryHistoryGroup[]
  pageItems: VaultDiaryHistoryGroup[]
  total: number
  totalPages: number
  currentPage: number
} {
  const normalizedQuery = params.query.trim().toLowerCase()
  const filteredGroups = normalizedQuery
    ? params.groups.filter((g) => g.vaultName.toLowerCase().includes(normalizedQuery))
    : [...params.groups]
  const total = filteredGroups.length
  const size = Math.max(1, params.pageSize ?? VAULT_PICKER_PAGE_SIZE)
  const totalPages = Math.max(1, Math.ceil(total / size))
  const currentPage = Math.min(Math.max(1, Math.trunc(params.page) || 1), totalPages)
  const start = (currentPage - 1) * size
  const pageItems = filteredGroups.slice(start, start + size)

  return {
    filteredGroups,
    pageItems,
    total,
    totalPages,
    currentPage
  }
}
