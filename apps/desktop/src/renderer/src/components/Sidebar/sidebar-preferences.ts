import {
  ALL_SIDEBAR_NAV_IDS,
  DEFAULT_VISIBLE_NAV_IDS,
  SIDEBAR_NAV_PATHS,
  getDefaultHiddenNavIds,
  reorderSyncNavIdsInOrder,
  type SidebarNavId
} from './sidebar-nav-catalog'

export type { SidebarNavId }

const VISIBILITY_CONFIGURED_KEY = 'desktop_sidebar_visibility_configured'
const HIDDEN_ITEMS_KEY = 'desktop_sidebar_hidden_items'
const NAV_ORDER_KEY = 'desktop_sidebar_nav_order'
const MIGRATION_VERSION_KEY = 'desktop_sidebar_mv'
/** v7：新增「日记编辑器」系统设置页，默认不挤占主侧栏（自动补入隐藏列表） */
const CURRENT_MIGRATION_VERSION = 7

export function migrateSidebarNavIdsToMemory(input: {
  order: readonly string[]
  hidden: readonly string[]
}): { order: string[]; hidden: string[] } {
  const hidden = new Set(input.hidden)
  const graphVisible = input.order.includes('graph') && !hidden.has('graph')
  const ragVisible = input.order.includes('rag') && !hidden.has('rag')
  const memoryAlreadyVisible = input.order.includes('memory') && !hidden.has('memory')
  const memoryVisible = graphVisible || ragVisible || memoryAlreadyVisible

  const order: string[] = []
  let insertedMemory = false
  for (const id of input.order) {
    if (id === 'graph' || id === 'memory') {
      if (!insertedMemory) {
        order.push('memory')
        insertedMemory = true
      }
      continue
    }
    if (id === 'rag') continue
    order.push(id)
  }
  if (!insertedMemory) {
    const summaryIndex = order.indexOf('summary')
    if (summaryIndex >= 0) order.splice(summaryIndex + 1, 0, 'memory')
    else order.push('memory')
  }

  hidden.delete('graph')
  hidden.delete('rag')
  if (memoryVisible) hidden.delete('memory')
  else hidden.add('memory')

  return { order, hidden: [...hidden] }
}

/** 仅从日记区侧边栏移除；仍可通过系统设置访问 */
const REMOVED_SIDEBAR_NAV_IDS = new Set(['legacy-migration', 'workbench'])

const ALL_NAV_ID_SET = new Set<string>(ALL_SIDEBAR_NAV_IDS)
const DEFAULT_VISIBLE_NAV_SET = new Set<string>(DEFAULT_VISIBLE_NAV_IDS)

export function isSidebarVisibilityConfigured(): boolean {
  return localStorage.getItem(VISIBILITY_CONFIGURED_KEY) === '1'
}

export function markSidebarVisibilityConfigured(): void {
  localStorage.setItem(VISIBILITY_CONFIGURED_KEY, '1')
}

function readValidSavedHiddenItems(): string[] {
  const saved = localStorage.getItem(HIDDEN_ITEMS_KEY)
  if (!saved) return [...getDefaultHiddenNavIds()]

  try {
    const parsed = JSON.parse(saved) as unknown
    if (!Array.isArray(parsed)) return [...getDefaultHiddenNavIds()]
    return parsed.filter((id): id is string => typeof id === 'string' && ALL_NAV_ID_SET.has(id))
  } catch {
    return [...getDefaultHiddenNavIds()]
  }
}

/** 未手动配置前：默认显示日记、伙伴、回忆、记忆与增量同步 */
export function loadHiddenNavItems(): string[] {
  ensureSidebarPreferencesMigrated()
  if (!isSidebarVisibilityConfigured()) {
    return [...getDefaultHiddenNavIds()]
  }
  return readValidSavedHiddenItems()
}

export function persistHiddenNavItems(items: string[]): void {
  localStorage.setItem(HIDDEN_ITEMS_KEY, JSON.stringify(items))
}

/** 恢复默认显隐与排序（自定义侧边栏弹窗） */
export function resetSidebarNavToDefaults(): {
  hiddenItems: string[]
  navOrder: string[]
} {
  const hiddenItems = [...getDefaultHiddenNavIds()]
  const navOrder = stripRemovedSidebarNavIds([...ALL_SIDEBAR_NAV_IDS])
  markSidebarVisibilityConfigured()
  persistHiddenNavItems(hiddenItems)
  localStorage.setItem(NAV_ORDER_KEY, JSON.stringify(navOrder))
  localStorage.setItem(MIGRATION_VERSION_KEY, String(CURRENT_MIGRATION_VERSION))
  return { hiddenItems, navOrder }
}

export { SIDEBAR_NAV_PATHS }

function readRawNavList(key: string): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || 'null') as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((id): id is string => typeof id === 'string')
  } catch {
    return []
  }
}

function applySidebarMemoryNavMigration(mv: number): void {
  if (mv >= 5) return
  if (!isSidebarVisibilityConfigured()) return
  const rawOrder = readRawNavList(NAV_ORDER_KEY)
  const rawHidden = readRawNavList(HIDDEN_ITEMS_KEY)
  if (rawOrder.length === 0 && rawHidden.length === 0) return
  const migrated = migrateSidebarNavIdsToMemory({
    order: rawOrder.length > 0 ? rawOrder : [...ALL_SIDEBAR_NAV_IDS],
    hidden: rawHidden
  })
  localStorage.setItem(NAV_ORDER_KEY, JSON.stringify(migrated.order))
  persistHiddenNavItems(migrated.hidden.filter((id) => ALL_NAV_ID_SET.has(id)))
}

/** 日记区首页：固定为日记列表，不受侧边栏排序影响 */
export const DIARY_HOME_PATH = '/diary'

export function resolveDiaryHomePath(): string {
  return DIARY_HOME_PATH
}

function stripRemovedSidebarNavIds(order: string[]): string[] {
  return order.filter((id) => !REMOVED_SIDEBAR_NAV_IDS.has(id))
}

function ensureCompanionAfterDiary(order: string[]): string[] {
  if (order.includes('companion')) return order
  const diaryIndex = order.indexOf('diary')
  if (diaryIndex >= 0) {
    const next = [...order]
    next.splice(diaryIndex + 1, 0, 'companion')
    return next
  }
  return ['companion', ...order]
}

function readSavedNavOrderOrDefaults(): string[] {
  const defaults = [...ALL_SIDEBAR_NAV_IDS]
  const saved = localStorage.getItem(NAV_ORDER_KEY)
  if (!saved) return defaults
  try {
    const parsed = JSON.parse(saved) as unknown
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((id): id is string => typeof id === 'string' && ALL_NAV_ID_SET.has(id))
    }
  } catch {
    // fallback to defaults
  }
  return defaults
}

function ensureSidebarPreferencesMigrated(): void {
  const mv = parseInt(localStorage.getItem(MIGRATION_VERSION_KEY) || '0', 10)
  if (mv >= CURRENT_MIGRATION_VERSION) return

  applySidebarMemoryNavMigration(mv)

  const defaults = [...ALL_SIDEBAR_NAV_IDS]
  let order = readSavedNavOrderOrDefaults()

  if (!isSidebarVisibilityConfigured()) {
    persistHiddenNavItems([...getDefaultHiddenNavIds()])
  } else {
    const hidden = new Set(readValidSavedHiddenItems())
    for (const id of defaults) {
      if (!order.includes(id)) {
        order.push(id)
        hidden.add(id)
      }
    }

    // v4：已配置用户也强制露出伙伴
    if (mv < 4) {
      hidden.delete('companion')
    }

    // v6：官方云同步不默认挤占主侧栏，升级老用户自动补入 hidden（包括此前在 v5 被追加进 order 的情况）
    if (mv < 6) {
      hidden.add('official-cloud')
    }

    // v7：日记编辑器默认隐藏于主侧栏，升级老用户自动补入 hidden
    if (mv < 7) {
      hidden.add('diary-editor')
    }

    persistHiddenNavItems(
      [...hidden].filter((id) => ALL_NAV_ID_SET.has(id) && !REMOVED_SIDEBAR_NAV_IDS.has(id))
    )
  }

  for (const id of defaults) {
    if (!order.includes(id)) order.push(id)
  }

  order = ensureCompanionAfterDiary(order)
  order = reorderSyncNavIdsInOrder(stripRemovedSidebarNavIds(order))

  localStorage.setItem(MIGRATION_VERSION_KEY, String(CURRENT_MIGRATION_VERSION))
  localStorage.setItem(NAV_ORDER_KEY, JSON.stringify(order))
}

/** 合并迁移：补全新导航项、应用默认隐藏策略 */
export function loadSidebarNavOrder(): string[] {
  ensureSidebarPreferencesMigrated()
  const defaults = [...ALL_SIDEBAR_NAV_IDS]
  let order = readSavedNavOrderOrDefaults()

  let changed = false
  let hiddenSet: Set<string> | null = null
  for (const id of defaults) {
    if (!order.includes(id)) {
      order.push(id)
      changed = true
      if (isSidebarVisibilityConfigured() && !DEFAULT_VISIBLE_NAV_SET.has(id)) {
        if (!hiddenSet) hiddenSet = new Set(readValidSavedHiddenItems())
        hiddenSet.add(id)
      }
    }
  }
  if (hiddenSet) {
    persistHiddenNavItems(
      [...hiddenSet].filter((id) => ALL_NAV_ID_SET.has(id) && !REMOVED_SIDEBAR_NAV_IDS.has(id))
    )
  }

  const beforeStripLength = order.length
  order = stripRemovedSidebarNavIds(order)
  if (changed || order.length !== beforeStripLength) {
    localStorage.setItem(NAV_ORDER_KEY, JSON.stringify(order))
  }

  return order
}
