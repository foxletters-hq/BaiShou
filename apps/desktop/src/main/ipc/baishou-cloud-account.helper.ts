import * as fs from 'fs'
import * as path from 'path'
import { app } from 'electron'
import * as legalConstants from '@baishou/shared'
import {
  BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN,
  DEFAULT_BAISHOU_CLOUD_USER_AGREEMENT_VERSION,
  evaluateBaiShouCloudWorkspaceSwitch,
  extractCloudUserIdFromStorageId,
  getIncrementalSyncStorageId,
  getLegacyUserlessBaiShouCloudStorageId,
  getRootIncrementalSyncConfigPath,
  logger,
  resetIncrementalSyncMetaAfterFullRestore,
  sanitizeIncrementalSyncConfigForDisk,
  SYNC_STORAGE_ID_FILENAME,
  type BaiShouCloudAccountDeletionStateDto,
  type BaiShouCloudAccountKeepsakesDto,
  type BaiShouCloudEquipTitleResultDto,
  type BaiShouCloudKeepsakesQueryDto,
  type BaiShouCloudLegalAgreementDto,
  type BaiShouCloudSessionStateDto,
  type BaiShouCloudUpdateTicketNoteResultDto,
  type BaiShouCloudWorkspaceSwitchPrompt,
  type S3SyncConfig
} from '@baishou/shared'
import { baishouCloudSessionStore } from '../services/baishou-cloud-session.store'
import { baishouCloudRealtimeService } from '../services/baishou-cloud-realtime.service'
import {
  changeStorageRootDirectory,
  pickStorageDirectory
} from '../services/desktop-storage-directory.service'
import { refreshActiveBaiShouCloudSyncServiceIfNeeded } from './incremental-sync-service.factory'
import { resetSyncService } from './incremental-sync.ipc'
import { pathService } from './vault.ipc'

export function resolveClientOverrideUrl(rawUrl?: string): string | undefined {
  if (app?.isPackaged) return undefined
  return rawUrl
}

function resolveDefaultAgreementVersion(): string {
  const candidate = (legalConstants as { BAISHOU_CLOUD_USER_AGREEMENT_VERSION?: string })
    .BAISHOU_CLOUD_USER_AGREEMENT_VERSION
  return candidate?.trim() || DEFAULT_BAISHOU_CLOUD_USER_AGREEMENT_VERSION
}

export async function reconcileSessionEnvelopeAfterAuth(): Promise<void> {
  if (baishouCloudSessionStore.getDekHex().length === 64) return
  if (Object.keys(baishouCloudSessionStore.getData().dekHexByScope).length === 0) return
  try {
    const authedClient = baishouCloudSessionStore.createApiClient()
    const { envelope } = await authedClient.getKeyEnvelope()
    baishouCloudSessionStore.reconcileDekWithEnvelope(envelope)
  } catch {
    // 网络抖动时保留 saveAuthSession 的本地作用域恢复结果，由后续 getKeyEnvelopeStatus 兜底
  }
}

async function inspectAndGuardWorkspaceBindingAfterAuth(): Promise<void> {
  try {
    const prompt = await inspectDesktopCloudWorkspaceBinding()
    if (prompt?.required) {
      baishouCloudSessionStore.broadcastSessionUpdated()
    }
  } catch (err) {
    logger.warn('[BaiShouCloud] post-auth workspace binding check failed', {
      error: err instanceof Error ? err.message : String(err)
    })
  }
}

async function ensureWorkspaceTargetWritable(targetDir: string): Promise<void> {
  const existedBefore = fs.existsSync(targetDir)
  await fs.promises.mkdir(targetDir, { recursive: true })
  const probeFile = path.join(
    targetDir,
    `.baishou-write-probe-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
  )
  try {
    await fs.promises.writeFile(probeFile, 'ok', 'utf8')
    await fs.promises.unlink(probeFile).catch(() => {})
  } catch (err) {
    await fs.promises.unlink(probeFile).catch(() => {})
    if (!existedBefore) {
      await fs.promises.rmdir(targetDir).catch(() => {})
    }
    throw err
  }
}

export async function handleDesktopCloudRegister(payload: {
  email: string
  code: string
  password?: string
  nickname?: string
  apiBaseUrl?: string
  agreementVersion?: string
}): Promise<BaiShouCloudSessionStateDto> {
  const targetUrl = resolveClientOverrideUrl(payload.apiBaseUrl)
  if (targetUrl) {
    baishouCloudSessionStore.setApiBaseUrl(targetUrl)
  }
  const client = baishouCloudSessionStore.createApiClient(targetUrl)
  const device = baishouCloudSessionStore.getDeviceMetadata()
  const agreementVersion = payload.agreementVersion?.trim() || resolveDefaultAgreementVersion()
  const trimmedNickname = payload.nickname?.trim()
  const auth =
    typeof payload.password === 'string' && payload.password.length > 0
      ? await client.registerWithPassword(payload.email, payload.code, payload.password, device, {
          ...(trimmedNickname ? { nickname: trimmedNickname } : {}),
          agreementVersion
        })
      : await client.loginWithCode(payload.email, payload.code, device, { agreementVersion })
  const state = baishouCloudSessionStore.saveAuthSession({
    apiBaseUrl: targetUrl,
    accessToken: auth.accessToken,
    refreshToken: auth.refreshToken,
    expiresInSeconds: auth.expiresInSeconds,
    user: auth.user
  })
  await reconcileSessionEnvelopeAfterAuth()
  if (trimmedNickname && !payload.password) {
    try {
      const authedClient = baishouCloudSessionStore.createApiClient()
      const updated = await authedClient.updateProfile({ nickname: trimmedNickname })
      const latestUser = baishouCloudSessionStore.getData().user ?? auth.user
      const nextEquipped =
        updated.user?.equippedTitle !== undefined
          ? updated.user.equippedTitle
          : updated.equippedTitle !== undefined
            ? updated.equippedTitle
            : latestUser.equippedTitle
      baishouCloudSessionStore.updateUser({
        ...latestUser,
        nickname: updated.user?.nickname !== undefined ? updated.user.nickname : updated.nickname,
        ...(nextEquipped !== undefined ? { equippedTitle: nextEquipped } : {})
      })
    } catch {
      // ignore optional nickname update failure
    }
  }
  if (baishouCloudSessionStore.getData().user?.equippedTitle === undefined) {
    await getDesktopCloudEquippedTitle().catch(() => {})
  }
  await inspectAndGuardWorkspaceBindingAfterAuth()
  await refreshActiveBaiShouCloudSyncServiceIfNeeded()
  baishouCloudRealtimeService.refreshConnection()
  return baishouCloudSessionStore.getSessionState() ?? state
}

export async function handleDesktopCloudLogin(payload: {
  mode: 'password' | 'code'
  email: string
  password?: string
  code?: string
  apiBaseUrl?: string
  agreementVersion?: string
}): Promise<BaiShouCloudSessionStateDto> {
  const targetUrl = resolveClientOverrideUrl(payload.apiBaseUrl)
  if (targetUrl) {
    baishouCloudSessionStore.setApiBaseUrl(targetUrl)
  }
  const client = baishouCloudSessionStore.createApiClient(targetUrl)
  const device = baishouCloudSessionStore.getDeviceMetadata()
  const agreementVersion = payload.agreementVersion?.trim() || resolveDefaultAgreementVersion()
  const auth =
    payload.mode === 'code'
      ? await client.loginWithCode(payload.email, payload.code || '', device, { agreementVersion })
      : await client.loginWithPassword(payload.email, payload.password || '', device, {
          agreementVersion
        })

  baishouCloudSessionStore.saveAuthSession({
    apiBaseUrl: targetUrl,
    accessToken: auth.accessToken,
    refreshToken: auth.refreshToken,
    expiresInSeconds: auth.expiresInSeconds,
    user: auth.user
  })
  await reconcileSessionEnvelopeAfterAuth()
  if (baishouCloudSessionStore.getData().user?.equippedTitle === undefined) {
    await getDesktopCloudEquippedTitle().catch(() => {})
  }
  await inspectAndGuardWorkspaceBindingAfterAuth()
  await refreshActiveBaiShouCloudSyncServiceIfNeeded()
  baishouCloudRealtimeService.refreshConnection()
  return baishouCloudSessionStore.getSessionState()
}

export async function handleDesktopCloudResetPassword(payload: {
  email: string
  code: string
  newPassword: string
  apiBaseUrl?: string
}): Promise<BaiShouCloudSessionStateDto> {
  const targetUrl = resolveClientOverrideUrl(payload.apiBaseUrl)
  if (targetUrl) {
    baishouCloudSessionStore.setApiBaseUrl(targetUrl)
  }
  const client = baishouCloudSessionStore.createApiClient(targetUrl)
  await client.resetPassword(payload.email, payload.code, payload.newPassword)
  const device = baishouCloudSessionStore.getDeviceMetadata()
  const auth = await client.loginWithPassword(payload.email, payload.newPassword, device, {
    agreementVersion: resolveDefaultAgreementVersion()
  })
  baishouCloudSessionStore.saveAuthSession({
    apiBaseUrl: targetUrl,
    accessToken: auth.accessToken,
    refreshToken: auth.refreshToken,
    expiresInSeconds: auth.expiresInSeconds,
    user: auth.user
  })
  await reconcileSessionEnvelopeAfterAuth()
  if (baishouCloudSessionStore.getData().user?.equippedTitle === undefined) {
    await getDesktopCloudEquippedTitle().catch(() => {})
  }
  await inspectAndGuardWorkspaceBindingAfterAuth()
  await refreshActiveBaiShouCloudSyncServiceIfNeeded()
  baishouCloudRealtimeService.refreshConnection()
  return baishouCloudSessionStore.getSessionState()
}

export async function getDesktopCloudLegalAgreement(
  apiBaseUrl?: string
): Promise<BaiShouCloudLegalAgreementDto> {
  const targetUrl = resolveClientOverrideUrl(apiBaseUrl)
  const client = baishouCloudSessionStore.createApiClient(targetUrl)
  try {
    const remote = await client.getLegalAgreement()
    if (remote?.markdown?.trim()) {
      return {
        version: remote.version?.trim() || resolveDefaultAgreementVersion(),
        updatedAt: remote.updatedAt,
        title: remote.title,
        markdown: remote.markdown
      }
    }
  } catch {
    // 网络不可达或旧版服务端无此接口时平滑回退本地内置协议文本
  }
  return {
    version: resolveDefaultAgreementVersion(),
    markdown: BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN
  }
}

export async function requestDesktopCloudAccountDeletion(
  code: string
): Promise<BaiShouCloudAccountDeletionStateDto> {
  const client = baishouCloudSessionStore.createApiClient()
  const res = await client.requestAccountDeletion(code)
  const curUser = baishouCloudSessionStore.getData().user
  if (curUser) {
    baishouCloudSessionStore.updateUser({
      ...curUser,
      deletionRequestedAt: res.deletionRequestedAt,
      deletionScheduledAt: res.deletionScheduledAt
    })
  }
  return res
}

export async function cancelDesktopCloudAccountDeletion(): Promise<{ cancelled: boolean }> {
  const client = baishouCloudSessionStore.createApiClient()
  const res = await client.cancelAccountDeletion()
  const curUser = baishouCloudSessionStore.getData().user
  if (curUser) {
    baishouCloudSessionStore.updateUser({
      ...curUser,
      deletionRequestedAt: null,
      deletionScheduledAt: null
    })
  }
  return { cancelled: Boolean(res.cancelled ?? true) }
}

function syncSessionEquippedTitleForUser(
  snapshotUserId: string | null,
  nextEquipped: BaiShouCloudEquipTitleResultDto['equippedTitle']
): void {
  const curUser = baishouCloudSessionStore.getData().user
  if (!snapshotUserId || curUser?.id !== snapshotUserId) return
  const normalized = nextEquipped ?? null
  if (
    curUser.equippedTitle === undefined ||
    JSON.stringify(curUser.equippedTitle) !== JSON.stringify(normalized)
  ) {
    baishouCloudSessionStore.updateUser({ ...curUser, equippedTitle: normalized })
  }
}

export async function getDesktopCloudEquippedTitle(): Promise<BaiShouCloudEquipTitleResultDto> {
  const snapshotUserId = baishouCloudSessionStore.getData().user?.id ?? null
  const res = await baishouCloudSessionStore.createApiClient().getEquippedTitle()
  const nextEquipped = res.equippedTitle ?? null
  syncSessionEquippedTitleForUser(snapshotUserId, nextEquipped)
  return {
    equippedTitleId: res.equippedTitleId ?? nextEquipped?.id ?? null,
    equippedTitle: nextEquipped
  }
}

export async function getDesktopCloudKeepsakes(
  query?: BaiShouCloudKeepsakesQueryDto
): Promise<BaiShouCloudAccountKeepsakesDto> {
  const snapshotUserId = baishouCloudSessionStore.getData().user?.id ?? null
  const res = await baishouCloudSessionStore.createApiClient().getKeepsakes(query)
  const resolvedEquipped = res.equippedTitleId
    ? (res.titles.find((item) => item.id === res.equippedTitleId) ?? null)
    : null
  syncSessionEquippedTitleForUser(snapshotUserId, resolvedEquipped)
  return res
}

export async function equipDesktopCloudTitle(
  titleId: string | null
): Promise<BaiShouCloudEquipTitleResultDto> {
  const snapshotUserId = baishouCloudSessionStore.getData().user?.id ?? null
  const res = await baishouCloudSessionStore.createApiClient().equipTitle({ titleId })
  syncSessionEquippedTitleForUser(snapshotUserId, res.equippedTitle ?? null)
  return res
}

export async function updateDesktopCloudKeepsakeTicketNote(payload: {
  ticketId: string
  userNote: string | null
}): Promise<BaiShouCloudUpdateTicketNoteResultDto> {
  const client = baishouCloudSessionStore.createApiClient()
  return client.updateKeepsakeTicketNote(payload.ticketId, {
    userNote: payload.userNote
  })
}

async function readDiskSyncConfig(rootPath: string): Promise<Partial<S3SyncConfig> | null> {
  const cfgPath = getRootIncrementalSyncConfigPath(rootPath)
  if (!fs.existsSync(cfgPath)) return null
  try {
    return JSON.parse(await fs.promises.readFile(cfgPath, 'utf8')) as Partial<S3SyncConfig>
  } catch {
    return null
  }
}

async function writeDiskSyncConfig(rootPath: string, next: Partial<S3SyncConfig>): Promise<void> {
  const cfgPath = getRootIncrementalSyncConfigPath(rootPath)
  const safe = sanitizeIncrementalSyncConfigForDisk(next)
  await fs.promises.writeFile(cfgPath, JSON.stringify(safe, null, 2), 'utf8')
}

async function upgradeSameOwnerDiskCloudUserId(
  rootPath: string,
  apiBaseUrl: string,
  userId: string
): Promise<void> {
  const diskCfg = await readDiskSyncConfig(rootPath)
  if (diskCfg?.target === 'baishou-cloud' && diskCfg.cloudUserId !== userId) {
    await writeDiskSyncConfig(rootPath, { ...diskCfg, cloudUserId: userId }).catch(() => {})
  }
  const storageIdPath = path.join(rootPath, '.baishou', SYNC_STORAGE_ID_FILENAME)
  if (!fs.existsSync(storageIdPath)) return
  try {
    const savedId = (await fs.promises.readFile(storageIdPath, 'utf8')).trim()
    const fullCfg = {
      target: 'baishou-cloud',
      cloudApiBaseUrl: diskCfg?.cloudApiBaseUrl || apiBaseUrl,
      cloudUserId: userId,
      path: ''
    } as S3SyncConfig
    const legacyId = getLegacyUserlessBaiShouCloudStorageId(fullCfg)
    if (legacyId && savedId === legacyId) {
      await fs.promises.writeFile(storageIdPath, getIncrementalSyncStorageId(fullCfg), 'utf8')
    }
  } catch {
    // ignore storage-id upgrade error
  }
}

export async function inspectDesktopCloudWorkspaceBinding(): Promise<BaiShouCloudWorkspaceSwitchPrompt | null> {
  const cur = baishouCloudSessionStore.getData()
  if (!cur.accessToken || !cur.user?.id) return null
  let currentRootPath = ''
  try {
    currentRootPath = await pathService.getRootDirectory()
  } catch {
    return null
  }
  if (!currentRootPath) return null

  const diskCfg = await readDiskSyncConfig(currentRootPath)
  const storageIdPath = path.join(currentRootPath, '.baishou', SYNC_STORAGE_ID_FILENAME)
  let savedStorageId = ''
  if (fs.existsSync(storageIdPath)) {
    try {
      savedStorageId = (await fs.promises.readFile(storageIdPath, 'utf8')).trim()
    } catch {
      savedStorageId = ''
    }
  }
  const fallbackOwnerUserId =
    diskCfg?.cloudUserId?.trim() ||
    extractCloudUserIdFromStorageId(savedStorageId, diskCfg?.cloudApiBaseUrl || cur.apiBaseUrl) ||
    null

  const historyPath = cur.workspacesByUserId[cur.user.id]?.rootPath
  const historicalRootExists = Boolean(historyPath && fs.existsSync(historyPath))

  const prompt = evaluateBaiShouCloudWorkspaceSwitch({
    currentRootPath,
    currentUser: { id: cur.user.id, email: cur.user.email },
    rootOwnersByPath: cur.rootOwnersByPath,
    workspacesByUserId: cur.workspacesByUserId,
    fallbackOwnerUserId,
    historicalRootExists
  })

  if (!prompt) {
    baishouCloudSessionStore.recordWorkspaceBinding(currentRootPath, cur.user)
    await upgradeSameOwnerDiskCloudUserId(currentRootPath, cur.apiBaseUrl, cur.user.id)
    return null
  }

  // 检测到跨账号冲突时立即暂停原目录的官方云自动同步开关，严防后台将旧目录数据误传至新账号
  if (diskCfg?.target === 'baishou-cloud' && diskCfg.enabled) {
    await writeDiskSyncConfig(currentRootPath, { ...diskCfg, enabled: false }).catch(() => {})
    await refreshActiveBaiShouCloudSyncServiceIfNeeded().catch(() => {})
  }
  return prompt
}

export async function resolveDesktopCloudWorkspaceSwitch(payload: {
  mode: 'switch-directory' | 'keep-and-reset-baseline'
}): Promise<{ switched: boolean; rootPath: string }> {
  const cur = baishouCloudSessionStore.getData()
  const user = cur.user
  const currentRootPath = await pathService.getRootDirectory()
  if (!cur.accessToken || !user?.id) {
    return { switched: false, rootPath: currentRootPath }
  }

  if (payload.mode === 'keep-and-reset-baseline') {
    const metaDir = path.join(currentRootPath, '.baishou')
    await resetIncrementalSyncMetaAfterFullRestore(metaDir, {
      exists: (p) => fs.existsSync(p),
      read: (p) => fs.promises.readFile(p, 'utf8'),
      write: (p, c) => fs.promises.writeFile(p, c, 'utf8'),
      unlink: (p) => fs.promises.unlink(p)
    })
    const diskCfg = await readDiskSyncConfig(currentRootPath)
    if (diskCfg?.target === 'baishou-cloud') {
      await writeDiskSyncConfig(currentRootPath, { ...diskCfg, cloudUserId: user.id })
    }
    baishouCloudSessionStore.recordWorkspaceBinding(currentRootPath, user)
    resetSyncService()
    await refreshActiveBaiShouCloudSyncServiceIfNeeded()
    return { switched: false, rootPath: currentRootPath }
  }

  const prompt = await inspectDesktopCloudWorkspaceBinding()
  let targetRootPath = prompt?.suggestedRootPath?.trim() || ''
  let needsManualPick = !targetRootPath

  if (targetRootPath) {
    try {
      await ensureWorkspaceTargetWritable(targetRootPath)
    } catch (err) {
      logger.warn(
        '[BaiShouCloud] failed to create or write target workspace directory, falling back to directory picker',
        {
          error: err instanceof Error ? err.message : String(err)
        }
      )
      needsManualPick = true
    }
  }

  if (needsManualPick) {
    const picked = await pickStorageDirectory()
    if (!picked) {
      throw new Error('WORKSPACE_SWITCH_CANCELLED')
    }
    targetRootPath = picked
  }

  await changeStorageRootDirectory(targetRootPath)
  baishouCloudSessionStore.recordWorkspaceBinding(targetRootPath, user)
  const targetCfg = await readDiskSyncConfig(targetRootPath)
  if (targetCfg?.target === 'baishou-cloud') {
    await writeDiskSyncConfig(targetRootPath, { ...targetCfg, cloudUserId: user.id })
  }
  await refreshActiveBaiShouCloudSyncServiceIfNeeded()
  return { switched: true, rootPath: targetRootPath }
}
