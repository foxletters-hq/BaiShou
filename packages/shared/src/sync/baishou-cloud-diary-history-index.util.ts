import type { BaiShouCloudSyncFileItemDto } from './baishou-cloud-sync.util'
import { isDiaryHistoryEligiblePath } from './incremental-sync-path-classify.util'
import { isRealLocalCalendarDate } from '../utils/date.utils'

export interface ParsedCloudDiaryRelPath {
  relPath: string
  vaultDirName: string
  dateKey: string | null
  displayName: string
}

export interface LocalVaultDescriptorLike {
  id?: string | null
  name: string
  dirName?: string | null
}

export interface LocalDiaryHistoryScanItem {
  /** 本机 diary_history 下的目录段名（通常为 vault.id 或 sanitized vaultName） */
  vaultKey: string
  dateKey: string
  lastModified: string
  snapshotCount: number
}

export interface VaultDiaryHistoryEntry {
  id: string
  vaultName: string
  vaultDirName: string
  vaultKey: string
  relPath: string
  dateKey: string | null
  displayName: string
  isDeleted: boolean
  hasCloud: boolean
  hasLocal: boolean
  lastModified: string
  revision?: number
  sizeBytes?: number
  localSnapshotCount?: number
}

export interface VaultDiaryHistoryGroup {
  vaultName: string
  vaultDirName: string
  vaultKey: string
  totalCount: number
  deletedCount: number
  entries: VaultDiaryHistoryEntry[]
}

export interface MonthCalendarCell {
  key: string
  dateKey: string | null
  dayNumber: number | null
  entry: VaultDiaryHistoryEntry | null
}

const ISO_DATE_FILE_RE = /(?:^|\/)(\d{4}-\d{2}-\d{2})\.md$/i
const SLASH_DATE_FILE_RE = /(?:^|\/)(\d{4})\/(\d{2})-(\d{2})\.md$/i

export function sanitizeDiaryHistoryVaultSegment(raw: string): string {
  const cleaned = (raw || 'default').trim().replace(/[^a-zA-Z0-9._-\u4e00-\u9fa5]/g, '_')
  return cleaned || 'default'
}

/**
 * 判断云端同步文件条目是否属于可在「历史版本时光机」中展示的日记候选：
 * - 路径必须为符合时光机条件的标准日期日记文件（`isDiaryHistoryEligiblePath` 且具备真实日历日期 `YYYY-MM-DD`）；
 * - 若文件已被软删除（`isDeleted === true`）且服务端明确标记已无任何留存历史版本（`hasArchivedVersions === false`），
 *   则该条目仅为多端增量同步用的空删除墓碑，无可恢复快照，不作为云端时光机候选。
 */
export function isRecoverableCloudDiarySyncFile(
  item: Pick<BaiShouCloudSyncFileItemDto, 'filePath' | 'isDeleted' | 'hasArchivedVersions'>
): boolean {
  if (!isDiaryHistoryEligiblePath(item.filePath)) return false
  if (item.isDeleted && item.hasArchivedVersions === false) return false
  const parsed = parseCloudDiaryRelPath(item.filePath)
  return Boolean(parsed?.dateKey && isRealLocalCalendarDate(parsed.dateKey))
}

/**
 * 解析云端同步日记相对路径，提取所属小窝目录名与标准真实日期（YYYY-MM-DD）。
 */
export function parseCloudDiaryRelPath(rawRelPath: string): ParsedCloudDiaryRelPath | null {
  const relPath = rawRelPath
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .trim()
  if (!relPath || !isDiaryHistoryEligiblePath(relPath)) return null

  const segments = relPath.split('/').filter(Boolean)
  const displayName = segments[segments.length - 1] ?? relPath
  const vaultDirName = segments.length >= 2 ? segments[0]! : 'Personal'

  let dateKey: string | null = null
  const isoMatch = ISO_DATE_FILE_RE.exec(relPath)
  if (isoMatch?.[1]) {
    dateKey = isoMatch[1]
  } else {
    const slashMatch = SLASH_DATE_FILE_RE.exec(relPath)
    if (slashMatch?.[1] && slashMatch[2] && slashMatch[3]) {
      dateKey = `${slashMatch[1]}-${slashMatch[2]}-${slashMatch[3]}`
    }
  }
  if (dateKey && !isRealLocalCalendarDate(dateKey)) {
    dateKey = null
  }

  return {
    relPath,
    vaultDirName,
    dateKey,
    displayName
  }
}

function buildStandardDiaryRelPath(vaultDirName: string, dateKey: string): string {
  const year = dateKey.slice(0, 4)
  const month = dateKey.slice(5, 7)
  return `${vaultDirName}/Journals/${year}/${month}/${dateKey}.md`
}

function compareIsoDesc(a: string, b: string): number {
  const ta = Date.parse(a)
  const tb = Date.parse(b)
  const va = Number.isFinite(ta) ? ta : 0
  const vb = Number.isFinite(tb) ? tb : 0
  return vb - va
}

function compareEntriesDesc(a: VaultDiaryHistoryEntry, b: VaultDiaryHistoryEntry): number {
  if (a.dateKey && b.dateKey && a.dateKey !== b.dateKey) {
    return b.dateKey.localeCompare(a.dateKey)
  }
  if (a.dateKey && !b.dateKey) return -1
  if (!a.dateKey && b.dateKey) return 1
  const tsCmp = compareIsoDesc(a.lastModified, b.lastModified)
  if (tsCmp !== 0) return tsCmp
  return b.relPath.localeCompare(a.relPath)
}

/**
 * 合并云端日记文件列表（含 `isDeleted: true` 已删日记）与本机历史快照索引，
 * 按小窝分组并按日期倒序排列，供移动端/桌面端「历史版本时光机」页面直接渲染。
 */
export function buildVaultDiaryHistoryIndex(params: {
  cloudFiles: readonly BaiShouCloudSyncFileItemDto[]
  localHistoryItems?: readonly LocalDiaryHistoryScanItem[]
  localVaults?: readonly LocalVaultDescriptorLike[]
  activeVaultName?: string | null
  /** 已确认磁盘上存在正文文件的 `${vaultKey}::${dateKey}` 集合（用于识别仅本机删除且未同步的日记） */
  existingLocalDiaryKeys?: ReadonlySet<string>
  /**
   * 仅纳入属于当前工作区（localVaults）或当前云端账号（cloudFiles）的小窝本机快照，
   * 防止多账号 / 多存储根目录切换后将其他工作区遗留在全局 diary_history 目录的快照泄露到当前时光机。
   */
  restrictLocalHistoryToKnownVaults?: boolean
}): VaultDiaryHistoryGroup[] {
  const vaultByDirLower = new Map<string, { name: string; dirName: string; vaultKey: string }>()
  const vaultByKeyLower = new Map<string, { name: string; dirName: string; vaultKey: string }>()
  const cloudVaultKeysLower = new Set<string>()

  for (const v of params.localVaults ?? []) {
    const cleanName = v.name.trim()
    if (!cleanName) continue
    const dirName = (v.dirName || cleanName).trim()
    const vaultKey = sanitizeDiaryHistoryVaultSegment(v.id?.trim() || dirName || cleanName)
    const info = { name: cleanName, dirName, vaultKey }
    vaultByDirLower.set(dirName.toLowerCase(), info)
    vaultByDirLower.set(cleanName.toLowerCase(), info)
    vaultByKeyLower.set(vaultKey.toLowerCase(), info)
    vaultByKeyLower.set(sanitizeDiaryHistoryVaultSegment(dirName).toLowerCase(), info)
    vaultByKeyLower.set(sanitizeDiaryHistoryVaultSegment(cleanName).toLowerCase(), info)
  }

  const resolveByDir = (dirName: string) => {
    const found =
      vaultByDirLower.get(dirName.toLowerCase()) ??
      vaultByKeyLower.get(sanitizeDiaryHistoryVaultSegment(dirName).toLowerCase())
    if (found) return found
    return {
      name: dirName,
      dirName,
      vaultKey: sanitizeDiaryHistoryVaultSegment(dirName)
    }
  }

  const resolveByKey = (rawVaultKey: string) => {
    const norm = sanitizeDiaryHistoryVaultSegment(rawVaultKey)
    const found = vaultByKeyLower.get(norm.toLowerCase()) ?? vaultByDirLower.get(norm.toLowerCase())
    if (found) return found
    return {
      name: rawVaultKey,
      dirName: rawVaultKey,
      vaultKey: norm
    }
  }

  const entryMap = new Map<string, VaultDiaryHistoryEntry>()
  const cloudDeletedEmptyKeys = new Set<string>()

  for (const item of params.cloudFiles) {
    const parsed = parseCloudDiaryRelPath(item.filePath)
    if (!parsed?.dateKey || !isRealLocalCalendarDate(parsed.dateKey)) continue
    const vault = resolveByDir(parsed.vaultDirName)
    cloudVaultKeysLower.add(vault.vaultKey.toLowerCase())
    cloudVaultKeysLower.add(sanitizeDiaryHistoryVaultSegment(parsed.vaultDirName).toLowerCase())
    const mapKey = `${vault.vaultKey}::${parsed.dateKey}`
    if (!isRecoverableCloudDiarySyncFile(item)) {
      if (item.isDeleted) {
        cloudDeletedEmptyKeys.add(mapKey)
      }
      continue
    }
    const lastModified =
      typeof item.clientMtimeMs === 'number' && Number.isFinite(item.clientMtimeMs)
        ? new Date(item.clientMtimeMs).toISOString()
        : item.lastModified

    const existing = entryMap.get(mapKey)
    if (!existing) {
      entryMap.set(mapKey, {
        id: mapKey,
        vaultName: vault.name,
        vaultDirName: parsed.vaultDirName,
        vaultKey: vault.vaultKey,
        relPath: parsed.relPath,
        dateKey: parsed.dateKey,
        displayName: parsed.dateKey ?? parsed.displayName,
        isDeleted: Boolean(item.isDeleted),
        hasCloud: true,
        hasLocal: false,
        lastModified,
        revision: item.revision,
        sizeBytes: item.size
      })
      continue
    }

    // 同小窝同日期存在多条记录（如迁移路径）时，优先保留活跃文件或较新修订
    const incomingPreferred =
      (existing.isDeleted && !item.isDeleted) ||
      (existing.isDeleted === Boolean(item.isDeleted) &&
        (item.revision > (existing.revision ?? 0) ||
          compareIsoDesc(lastModified, existing.lastModified) < 0))
    if (incomingPreferred) {
      entryMap.set(mapKey, {
        ...existing,
        relPath: parsed.relPath,
        vaultDirName: parsed.vaultDirName,
        isDeleted: Boolean(item.isDeleted),
        hasCloud: true,
        lastModified,
        revision: item.revision,
        sizeBytes: item.size
      })
    }
  }

  for (const localItem of params.localHistoryItems ?? []) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(localItem.dateKey) ||
      !isRealLocalCalendarDate(localItem.dateKey)
    ) {
      continue
    }
    if (localItem.snapshotCount <= 0) continue
    if (params.restrictLocalHistoryToKnownVaults) {
      const normLower = sanitizeDiaryHistoryVaultSegment(localItem.vaultKey).toLowerCase()
      const belongsToCurrentWorkspaceOrCloud =
        vaultByKeyLower.has(normLower) ||
        vaultByDirLower.has(normLower) ||
        cloudVaultKeysLower.has(normLower)
      if (!belongsToCurrentWorkspaceOrCloud) continue
    }
    const vault = resolveByKey(localItem.vaultKey)
    const mapKey = `${vault.vaultKey}::${localItem.dateKey}`
    const rawLocalKey = `${sanitizeDiaryHistoryVaultSegment(localItem.vaultKey)}::${localItem.dateKey}`
    const existing = entryMap.get(mapKey)
    const localDiskExists = params.existingLocalDiaryKeys
      ? params.existingLocalDiaryKeys.has(mapKey) || params.existingLocalDiaryKeys.has(rawLocalKey)
      : undefined

    if (existing) {
      const mergedLastModified =
        compareIsoDesc(localItem.lastModified, existing.lastModified) < 0
          ? localItem.lastModified
          : existing.lastModified
      entryMap.set(mapKey, {
        ...existing,
        hasLocal: true,
        localSnapshotCount: localItem.snapshotCount,
        lastModified: mergedLastModified,
        // 若磁盘已知已删除（刚删除尚未同步上云），也立即标为已删除
        isDeleted: localDiskExists === false ? true : existing.isDeleted
      })
    } else {
      entryMap.set(mapKey, {
        id: mapKey,
        vaultName: vault.name,
        vaultDirName: vault.dirName,
        vaultKey: vault.vaultKey,
        relPath: buildStandardDiaryRelPath(vault.dirName, localItem.dateKey),
        dateKey: localItem.dateKey,
        displayName: localItem.dateKey,
        isDeleted:
          localDiskExists !== undefined ? !localDiskExists : cloudDeletedEmptyKeys.has(mapKey),
        hasCloud: false,
        hasLocal: true,
        lastModified: localItem.lastModified,
        localSnapshotCount: localItem.snapshotCount
      })
    }
  }

  const groupMap = new Map<string, VaultDiaryHistoryGroup>()
  for (const entry of entryMap.values()) {
    let group = groupMap.get(entry.vaultKey)
    if (!group) {
      group = {
        vaultName: entry.vaultName,
        vaultDirName: entry.vaultDirName,
        vaultKey: entry.vaultKey,
        totalCount: 0,
        deletedCount: 0,
        entries: []
      }
      groupMap.set(entry.vaultKey, group)
    }
    group.entries.push(entry)
    group.totalCount += 1
    if (entry.isDeleted) group.deletedCount += 1
  }

  const activeNameLower = params.activeVaultName?.trim().toLowerCase() ?? ''
  const groups = Array.from(groupMap.values())
  for (const g of groups) {
    g.entries.sort(compareEntriesDesc)
  }

  return groups.sort((a, b) => {
    const aActive = activeNameLower && a.vaultName.toLowerCase() === activeNameLower ? 1 : 0
    const bActive = activeNameLower && b.vaultName.toLowerCase() === activeNameLower ? 1 : 0
    if (aActive !== bActive) return bActive - aActive
    if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount
    return a.vaultName.localeCompare(b.vaultName)
  })
}

/**
 * 提取某小窝下全部存在历史记录的年月列表（格式 `YYYY-MM`，倒序排列）。
 */
export function collectAvailableHistoryMonths(
  entries: readonly VaultDiaryHistoryEntry[]
): string[] {
  const set = new Set<string>()
  for (const entry of entries) {
    if (entry.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(entry.dateKey)) {
      set.add(entry.dateKey.slice(0, 7))
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a))
}

/**
 * 生成指定年月的 7 列日历网格（周日为首列），并关联当日历史记录。
 */
export function buildHistoryMonthCalendarCells(
  year: number,
  monthOneBased: number,
  entries: readonly VaultDiaryHistoryEntry[]
): MonthCalendarCell[] {
  const ymPrefix = `${year}-${String(monthOneBased).padStart(2, '0')}-`
  const byDate = new Map<string, VaultDiaryHistoryEntry>()
  for (const entry of entries) {
    if (entry.dateKey?.startsWith(ymPrefix)) {
      byDate.set(entry.dateKey, entry)
    }
  }

  const firstWeekday = new Date(year, monthOneBased - 1, 1).getDay()
  const daysInMonth = new Date(year, monthOneBased, 0).getDate()
  const cells: MonthCalendarCell[] = []

  for (let i = 0; i < firstWeekday; i += 1) {
    cells.push({
      key: `lead-${year}-${monthOneBased}-${i}`,
      dateKey: null,
      dayNumber: null,
      entry: null
    })
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateKey = `${ymPrefix}${String(day).padStart(2, '0')}`
    cells.push({
      key: dateKey,
      dateKey,
      dayNumber: day,
      entry: byDate.get(dateKey) ?? null
    })
  }

  const remainder = cells.length % 7
  if (remainder !== 0) {
    const trailingCount = 7 - remainder
    for (let i = 0; i < trailingCount; i += 1) {
      cells.push({
        key: `trail-${year}-${monthOneBased}-${i}`,
        dateKey: null,
        dayNumber: null,
        entry: null
      })
    }
  }

  return cells
}
