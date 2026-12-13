/**
 * 官方云多账号本地工作区映射与同级父目录兄弟文件夹推导工具。
 * 跨桌面端（Windows / macOS / Linux）与移动端（file:// / POSIX / Android SAF）复用。
 */

export interface BaiShouCloudUserWorkspaceRecord {
  rootPath: string
  email: string
  updatedAt?: string
}

export interface BaiShouCloudRootOwnerRecord {
  userId: string
  email: string
  updatedAt?: string
}

export interface BaiShouCloudWorkspaceSwitchPrompt {
  required: boolean
  currentRootPath: string
  previousUserId: string
  previousEmail: string
  nextUserId: string
  nextEmail: string
  targetMode: 'existing-history' | 'create-sibling'
  suggestedRootPath: string
}

export interface BaiShouCloudWorkspaceBindingSnapshot {
  workspacesByUserId: Record<string, BaiShouCloudUserWorkspaceRecord>
  rootOwnersByPath: Record<string, BaiShouCloudRootOwnerRecord>
}

export interface BaiShouCloudAccountIdentityHint {
  email?: string | null
  userId?: string | null
}

export interface BuildSiblingStorageRootPathOptions {
  occupiedPaths?: Iterable<string>
  /** 当前目录所属的上一账号信息，用于剥离尾部旧账号后缀防止目录名滚雪球 */
  previousAccount?: BaiShouCloudAccountIdentityHint | null
  /** 已知曾在本机创建过目录的账号集合，用于剥离历史旧后缀或自愈已滚雪球的目录名 */
  knownAccounts?: Iterable<BaiShouCloudAccountIdentityHint>
  /** 额外已知旧账号后缀字符串，兼容未传完整账号信息的调用方 */
  knownOwnerSuffixes?: Iterable<string>
  /** 显式指定干净的基础根目录路径（与当前目录同父目录时直接采用其基础目录名） */
  baseRootPath?: string | null
}

const WORKSPACE_SWITCH_ERROR_I18N_KEY_MAP: Record<string, string> = {
  SAME_PATH: 'official_cloud.workspace_switch_err_same_path',
  INSIDE_SOURCE: 'official_cloud.workspace_switch_err_inside_source',
  NOT_WRITABLE: 'official_cloud.workspace_switch_err_not_writable',
  WORKSPACE_SWITCH_UNAVAILABLE: 'official_cloud.workspace_switch_err_unavailable',
  WORKSPACE_SWITCH_SETUP_FAILED: 'official_cloud.workspace_switch_err_setup_failed'
}

/** 将桌面端 / 移动端切换多账号目录时的已知错误码映射为 i18n 键 */
export function resolveWorkspaceSwitchErrorI18nKey(code: string | null | undefined): string | null {
  const normalized = (code ?? '').trim()
  if (!normalized) return null
  return WORKSPACE_SWITCH_ERROR_I18N_KEY_MAP[normalized] ?? null
}

/** 归一化存储根目录键（消除斜杠与末尾分隔符差异，用于跨会话字典查找） */
export function normalizeWorkspacePathKey(rawPath: string | null | undefined): string {
  const trimmed = (rawPath ?? '').trim()
  if (!trimmed) return ''
  if (/^content:\/\//i.test(trimmed)) {
    return trimmed.replace(/\/+$/, '')
  }
  const unified = trimmed.replace(/\\/g, '/')
  const stripped =
    /^[a-zA-Z]:\/+$/.test(unified) || unified === '/'
      ? unified.replace(/\/+$/, '/')
      : unified.replace(/\/+$/, '')
  return /^[A-Z]:\//.test(stripped) ? `${stripped[0]!.toLowerCase()}${stripped.slice(1)}` : stripped
}

function findRootOwnerByPathKey(
  rootOwnersByPath: Record<string, BaiShouCloudRootOwnerRecord> | null | undefined,
  targetKey: string
): BaiShouCloudRootOwnerRecord | null {
  if (!rootOwnersByPath || !targetKey) return null
  const direct = rootOwnersByPath[targetKey]
  if (direct) return direct
  for (const [rawKey, record] of Object.entries(rootOwnersByPath)) {
    if (normalizeWorkspacePathKey(rawKey) === targetKey) {
      return record
    }
  }
  return null
}

/**
 * 清除 `workspacesByUserId` 中除 `activeUserId` 外仍指向同一 `rootPath` 的过期映射，
 * 避免目录易主后旧账号仍保留悬空历史指针导致后续切换串目录。
 */
export function clearStaleWorkspaceUserBindings(
  workspacesByUserId: Record<string, BaiShouCloudUserWorkspaceRecord> | null | undefined,
  rootPath: string,
  activeUserId: string
): {
  workspacesByUserId: Record<string, BaiShouCloudUserWorkspaceRecord>
  removedUserIds: string[]
} {
  const source = workspacesByUserId ?? {}
  const targetKey = normalizeWorkspacePathKey(rootPath)
  const keepUid = (activeUserId ?? '').trim()
  if (!targetKey) {
    return { workspacesByUserId: { ...source }, removedUserIds: [] }
  }

  const next: Record<string, BaiShouCloudUserWorkspaceRecord> = {}
  const removedUserIds: string[] = []
  for (const [uid, record] of Object.entries(source)) {
    if (uid !== keepUid && normalizeWorkspacePathKey(record?.rootPath) === targetKey) {
      removedUserIds.push(uid)
      continue
    }
    next[uid] = record
  }
  return { workspacesByUserId: next, removedUserIds }
}

/**
 * 统一更新本地存储根目录与官方云账号的双向归属映射（桌面端与移动端共用）：
 * - 写入 `workspacesByUserId[uid]` 与 `rootOwnersByPath[rootKey]`；
 * - 自动清除 `workspacesByUserId` 中其他账号仍指向同一 `rootKey` 的过期指针；
 * - 同步清理 `rootOwnersByPath` 中与 `rootKey` 等价的未归一化历史键；
 * - 若映射完全无变化且无过期指针需清理，返回 `null` 以便调用方跳过无意义持久化。
 */
export function applyWorkspaceBindingSnapshot(
  snapshot: {
    workspacesByUserId?: Record<string, BaiShouCloudUserWorkspaceRecord> | null
    rootOwnersByPath?: Record<string, BaiShouCloudRootOwnerRecord> | null
  },
  rootPath: string,
  user: { id: string; email: string },
  options?: { nowIso?: string }
): BaiShouCloudWorkspaceBindingSnapshot | null {
  const uid = (user?.id ?? '').trim()
  const email = (user?.email ?? '').trim()
  const rootKey = normalizeWorkspacePathKey(rootPath)
  if (!uid || !rootKey) return null

  const { workspacesByUserId: cleanedWorkspaces, removedUserIds } = clearStaleWorkspaceUserBindings(
    snapshot.workspacesByUserId,
    rootPath,
    uid
  )
  const existingOwners = snapshot.rootOwnersByPath ?? {}
  const duplicateOwnerKeys = Object.keys(existingOwners).filter(
    (rawKey) => rawKey !== rootKey && normalizeWorkspacePathKey(rawKey) === rootKey
  )

  const prevWs = cleanedWorkspaces[uid]
  const prevOwner = existingOwners[rootKey]
  if (
    removedUserIds.length === 0 &&
    duplicateOwnerKeys.length === 0 &&
    prevWs?.rootPath === rootPath &&
    prevWs?.email === email &&
    prevOwner?.userId === uid &&
    prevOwner?.email === email
  ) {
    return null
  }

  const nowIso = options?.nowIso ?? new Date().toISOString()
  const nextRootOwnersByPath: Record<string, BaiShouCloudRootOwnerRecord> = {}
  for (const [rawKey, record] of Object.entries(existingOwners)) {
    if (rawKey !== rootKey && normalizeWorkspacePathKey(rawKey) === rootKey) {
      continue
    }
    nextRootOwnersByPath[rawKey] = record
  }
  nextRootOwnersByPath[rootKey] = { userId: uid, email, updatedAt: nowIso }

  return {
    workspacesByUserId: {
      ...cleanedWorkspaces,
      [uid]: { rootPath, email, updatedAt: nowIso }
    },
    rootOwnersByPath: nextRootOwnersByPath
  }
}

/** 从邮箱前缀或用户 ID 生成适合作为文件夹后缀的安全短标识 */
export function deriveBaiShouCloudAccountFolderSuffix(
  email: string | null | undefined,
  userId: string | null | undefined
): string {
  const rawEmail = (email ?? '').trim().toLowerCase()
  const localPart = rawEmail.includes('@') ? rawEmail.slice(0, rawEmail.indexOf('@')) : rawEmail
  const cleanEmailPrefix = localPart
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 20)

  if (cleanEmailPrefix.length >= 2) {
    return cleanEmailPrefix
  }

  const cleanUid = (userId ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
  if (cleanUid.length > 0) {
    return cleanUid.slice(-8)
  }
  return 'account'
}

function extractShortUserIdToken(userId: string | null | undefined): string {
  const clean = (userId ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
  return clean.slice(-6) || 'u2'
}

interface ParsedSiblingPath {
  parentPrefix: string
  parentKey: string
  dirName: string
}

function parseSiblingPathParts(rawPath: string | null | undefined): ParsedSiblingPath | null {
  const raw = (rawPath ?? '').trim()
  if (!raw || /^content:\/\//i.test(raw)) return null

  const useBackslash = raw.includes('\\') && !raw.startsWith('file://')
  const sep = useBackslash ? '\\' : '/'
  const trimmed = raw.replace(/[\\/]+$/, '')
  if (!trimmed || /^[a-zA-Z]:$/.test(trimmed) || /^file:\/\/\/?$/i.test(trimmed)) {
    return null
  }

  const lastSlash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (lastSlash < 0) return null

  const parentRaw = trimmed.slice(0, lastSlash)
  const dirName = trimmed.slice(lastSlash + 1)
  if (!dirName) return null
  if (/^file:\/\/$/i.test(parentRaw)) return null

  const parentPrefix = parentRaw === '' ? '/' : `${parentRaw}${sep}`
  const parentForKey =
    parentRaw === '' ? '/' : /^[a-zA-Z]:$/.test(parentRaw) ? `${parentRaw}/` : parentRaw
  const parentKey = normalizeWorkspacePathKey(parentForKey)
  if (!parentKey) return null

  return { parentPrefix, parentKey, dirName }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface AccountSuffixCandidate {
  suffix: string
  shortUid?: string
}

/** 匹配由 `buildSiblingStorageRootPath` 自动生成的小写账号后缀（含可选短 ID 或数字序号） */
const GENERATED_ACCOUNT_SUFFIX_TAIL_RE = /^[a-z0-9][a-z0-9_-]{0,19}(?:-(?:[a-z0-9]{1,6}|\d{1,2}))?$/

function collectAccountSuffixCandidates(
  options?: BuildSiblingStorageRootPathOptions
): AccountSuffixCandidate[] {
  const dedup = new Map<string, AccountSuffixCandidate>()
  const addAccountHint = (hint: BaiShouCloudAccountIdentityHint | null | undefined) => {
    const email = (hint?.email ?? '').trim()
    const userId = (hint?.userId ?? '').trim()
    if (!email && !userId) return
    const suffix = deriveBaiShouCloudAccountFolderSuffix(email, userId)
    const shortUid = userId ? extractShortUserIdToken(userId) : undefined
    const key = `${suffix}::${shortUid ?? ''}`
    if (!dedup.has(key)) {
      dedup.set(key, { suffix, shortUid })
    }
  }

  if (options?.previousAccount) {
    addAccountHint(options.previousAccount)
  }
  if (options?.knownAccounts) {
    for (const account of options.knownAccounts) {
      addAccountHint(account)
    }
  }
  if (options?.knownOwnerSuffixes) {
    for (const rawSuffix of options.knownOwnerSuffixes) {
      const clean = (rawSuffix ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^[-_]+|[-_]+$/g, '')
        .slice(0, 20)
      if (!clean) continue
      const key = `${clean}::`
      if (!dedup.has(key)) {
        dedup.set(key, { suffix: clean })
      }
    }
  }

  return [...dedup.values()].sort((a, b) => b.suffix.length - a.suffix.length)
}

function resolveCleanSiblingBaseDirName(
  parsed: ParsedSiblingPath,
  options?: BuildSiblingStorageRootPathOptions
): string {
  if (options?.baseRootPath) {
    const baseParsed = parseSiblingPathParts(options.baseRootPath)
    if (baseParsed && baseParsed.parentKey === parsed.parentKey && baseParsed.dirName) {
      return baseParsed.dirName
    }
  }

  let working = parsed.dirName
  const candidates = collectAccountSuffixCandidates(options)
  if (candidates.length > 0) {
    for (let pass = 0; pass < 12; pass++) {
      let longestTailLen = 0
      for (const candidate of candidates) {
        if (candidate.shortUid) {
          const uidTail = `-${candidate.suffix}-${candidate.shortUid}`
          if (
            working.length > uidTail.length &&
            working.endsWith(uidTail) &&
            uidTail.length > longestTailLen
          ) {
            longestTailLen = uidTail.length
          }
        }
        const numberedRe = new RegExp(`-${escapeRegExp(candidate.suffix)}-\\d{1,3}$`)
        const numberedMatch = numberedRe.exec(working)
        if (
          numberedMatch &&
          working.length > numberedMatch[0].length &&
          numberedMatch[0].length > longestTailLen
        ) {
          longestTailLen = numberedMatch[0].length
        }
        const plainTail = `-${candidate.suffix}`
        if (
          working.length > plainTail.length &&
          working.endsWith(plainTail) &&
          plainTail.length > longestTailLen
        ) {
          longestTailLen = plainTail.length
        }
      }
      if (longestTailLen === 0) break
      working = working.slice(0, working.length - longestTailLen)
    }
  }

  // 若旧目录曾被其他账号接管（导致原后缀所属账号已不在已知账号列表中），
  // 结合同父目录下已知占用的更短基础目录名还原干净前缀（如 BaiShouData-bob -> BaiShouData）
  if (options?.occupiedPaths) {
    let shortestAncestorBase: string | null = null
    for (const occ of options.occupiedPaths) {
      const occParsed = parseSiblingPathParts(occ)
      if (
        !occParsed ||
        occParsed.parentKey !== parsed.parentKey ||
        occParsed.dirName.length === 0 ||
        occParsed.dirName.length >= working.length
      ) {
        continue
      }
      if (!working.startsWith(`${occParsed.dirName}-`)) continue
      const remainder = working.slice(occParsed.dirName.length + 1)
      if (!GENERATED_ACCOUNT_SUFFIX_TAIL_RE.test(remainder)) continue
      if (shortestAncestorBase === null || occParsed.dirName.length < shortestAncestorBase.length) {
        shortestAncestorBase = occParsed.dirName
      }
    }
    if (shortestAncestorBase) {
      working = shortestAncestorBase
    }
  }

  return working
}

/**
 * 在当前存储根目录的**同级父目录**下推导新账号兄弟文件夹路径：
 * `<父目录>/<干净基础目录名>-<邮箱前缀或短ID>`。
 * 当传入 `previousAccount` / `knownAccounts` / `knownOwnerSuffixes` / `baseRootPath` 或同父目录已有基础路径时，
 * 自动剥离当前目录名尾部属于旧账号的后缀，避免连续多账号切换时目录名无限滚雪球。
 * 若为磁盘根或无法直接拼接的 Android `content://` SAF URI，返回 `null` 由平台层回退。
 */
export function buildSiblingStorageRootPath(
  currentRootPath: string | null | undefined,
  email: string | null | undefined,
  userId: string | null | undefined,
  options?: BuildSiblingStorageRootPathOptions
): string | null {
  const parsed = parseSiblingPathParts(currentRootPath)
  if (!parsed) return null

  const suffix = deriveBaiShouCloudAccountFolderSuffix(email, userId)
  const occupiedKeys = new Set<string>()
  if (options?.occupiedPaths) {
    for (const p of options.occupiedPaths) {
      const k = normalizeWorkspacePathKey(p)
      if (k) occupiedKeys.add(k)
    }
  }
  const currentKey = normalizeWorkspacePathKey(currentRootPath)
  if (currentKey) occupiedKeys.add(currentKey)

  const baseDirName = resolveCleanSiblingBaseDirName(parsed, options)

  const primaryCandidate = `${parsed.parentPrefix}${baseDirName}-${suffix}`
  if (!occupiedKeys.has(normalizeWorkspacePathKey(primaryCandidate))) {
    return primaryCandidate
  }

  const shortUid = extractShortUserIdToken(userId)
  const uidCandidate = `${parsed.parentPrefix}${baseDirName}-${suffix}-${shortUid}`
  if (!occupiedKeys.has(normalizeWorkspacePathKey(uidCandidate))) {
    return uidCandidate
  }

  for (let idx = 2; idx <= 50; idx++) {
    const numbered = `${parsed.parentPrefix}${baseDirName}-${suffix}-${idx}`
    if (!occupiedKeys.has(normalizeWorkspacePathKey(numbered))) {
      return numbered
    }
  }
  return uidCandidate
}

function resolveUnoccupiedFallbackSiblingPath(
  fallbackPath: string | null | undefined,
  email: string,
  userId: string,
  occupiedPaths: readonly string[]
): string {
  const raw = (fallbackPath ?? '').trim()
  if (!raw) return ''
  const occupiedKeys = new Set(
    occupiedPaths.map((p) => normalizeWorkspacePathKey(p)).filter(Boolean)
  )
  if (!occupiedKeys.has(normalizeWorkspacePathKey(raw))) {
    return raw
  }
  return (
    buildSiblingStorageRootPath(raw, email, userId, {
      occupiedPaths,
      previousAccount: { email, userId }
    }) ?? raw
  )
}

/**
 * 评估当前目录与当前登录官方云账号的绑定关系：
 * - 若当前目录尚未绑定任何官方云账号，或已绑定同一 `userId`，返回 `null`（无需弹窗切换）；
 * - 若当前目录绑定了旧账号 A 而当前登录账号为 B，返回引导弹窗所需信息：
 *   - 仅当账号 B 的历史目录存在且当前仍归属 B（或无其他账号接管记录）时，才返回 `existing-history` 复用；
 *   - 若该历史目录已被其他账号接管，则忽略过期指针并创建不冲突、不滚雪球的同级兄弟目录。
 */
export function evaluateBaiShouCloudWorkspaceSwitch(options: {
  currentRootPath: string
  currentUser: { id: string; email: string }
  rootOwnersByPath: Record<string, BaiShouCloudRootOwnerRecord>
  workspacesByUserId: Record<string, BaiShouCloudUserWorkspaceRecord>
  fallbackOwnerUserId?: string | null
  historicalRootExists?: boolean
  fallbackSiblingRootPath?: string | null
}): BaiShouCloudWorkspaceSwitchPrompt | null {
  const nextUserId = (options.currentUser?.id ?? '').trim()
  const nextEmail = (options.currentUser?.email ?? '').trim()
  const currentKey = normalizeWorkspacePathKey(options.currentRootPath)
  if (!nextUserId || !currentKey) return null

  const recordedOwner = findRootOwnerByPathKey(options.rootOwnersByPath, currentKey)
  const fallbackUid = (options.fallbackOwnerUserId ?? '').trim()
  const previousUserId = recordedOwner?.userId?.trim() || fallbackUid
  if (!previousUserId || previousUserId === nextUserId) {
    return null
  }

  const previousEmail = recordedOwner?.email?.trim() || ''
  const historyRecord = options.workspacesByUserId[nextUserId] ?? null
  const historyKey = normalizeWorkspacePathKey(historyRecord?.rootPath)
  const historyOwner = historyKey
    ? findRootOwnerByPathKey(options.rootOwnersByPath, historyKey)
    : null
  const historyOwnerUserId = historyOwner?.userId?.trim() || ''
  const isHistoryStillOwnedByNextUser = !historyOwnerUserId || historyOwnerUserId === nextUserId

  if (
    historyRecord?.rootPath &&
    historyKey &&
    historyKey !== currentKey &&
    options.historicalRootExists === true &&
    isHistoryStillOwnedByNextUser
  ) {
    return {
      required: true,
      currentRootPath: options.currentRootPath,
      previousUserId,
      previousEmail,
      nextUserId,
      nextEmail,
      targetMode: 'existing-history',
      suggestedRootPath: historyRecord.rootPath
    }
  }

  const occupiedPaths = [
    ...Object.values(options.workspacesByUserId).map((item) => item.rootPath),
    ...Object.keys(options.rootOwnersByPath),
    options.currentRootPath
  ]
  const knownAccounts: BaiShouCloudAccountIdentityHint[] = [
    { userId: previousUserId, email: previousEmail },
    { userId: nextUserId, email: nextEmail },
    ...Object.values(options.rootOwnersByPath).map((owner) => ({
      userId: owner.userId,
      email: owner.email
    })),
    ...Object.entries(options.workspacesByUserId).map(([userId, ws]) => ({
      userId,
      email: ws.email
    }))
  ]

  const siblingPath =
    buildSiblingStorageRootPath(options.currentRootPath, nextEmail, nextUserId, {
      occupiedPaths,
      previousAccount: { userId: previousUserId, email: previousEmail },
      knownAccounts
    }) ??
    resolveUnoccupiedFallbackSiblingPath(
      options.fallbackSiblingRootPath,
      nextEmail,
      nextUserId,
      occupiedPaths
    )

  return {
    required: true,
    currentRootPath: options.currentRootPath,
    previousUserId,
    previousEmail,
    nextUserId,
    nextEmail,
    targetMode: 'create-sibling',
    suggestedRootPath: siblingPath
  }
}
