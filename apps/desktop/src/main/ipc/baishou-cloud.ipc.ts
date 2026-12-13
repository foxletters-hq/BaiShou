import i18n from 'i18next'
import { app, ipcMain } from 'electron'
import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  createMasterKeyEnvelope,
  resolveEffectiveBaiShouCloudSubscriptionStatus,
  unlockEnvelopeWithMasterPassword,
  unlockEnvelopeWithRecoveryKey,
  type BaiShouCloudCreateCheckoutInput,
  type BaiShouCloudKeepsakesQueryDto,
  type BaiShouCloudKeyEnvelopeStatusDto,
  type BaiShouCloudOrderRecordDto,
  type BaiShouCloudRecoveryKeyVerifyPayload,
  type BaiShouCloudSendCodePurpose,
  type BaiShouCloudUpdateAccountPasswordInput
} from '@baishou/shared'
import { baishouCloudSessionStore } from '../services/baishou-cloud-session.store'
import { refreshActiveBaiShouCloudSyncServiceIfNeeded } from './incremental-sync-service.factory'
import {
  cancelDesktopCloudAccountDeletion,
  equipDesktopCloudTitle,
  getDesktopCloudEquippedTitle,
  getDesktopCloudKeepsakes,
  getDesktopCloudLegalAgreement,
  handleDesktopCloudLogin,
  handleDesktopCloudRegister,
  handleDesktopCloudResetPassword,
  inspectDesktopCloudWorkspaceBinding,
  requestDesktopCloudAccountDeletion,
  resolveDesktopCloudWorkspaceSwitch,
  updateDesktopCloudKeepsakeTicketNote
} from './baishou-cloud-account.helper'
import {
  createDesktopCloudCheckout,
  getDesktopCloudOrderStatus,
  listDesktopCloudOrders,
  redeemDesktopCloudCode,
  rotateDesktopMasterPassword,
  updateDesktopAccountPassword,
  verifyAndGetDesktopRecoveryKey
} from './baishou-cloud-billing.helper'
import {
  listCloudDiaryCandidatePaths,
  listCloudFileVersionsByRelPath,
  restoreCloudFileVersionToLocal
} from './baishou-cloud-versions.helper'
import {
  deleteDesktopTimeMachineVersion,
  listDesktopTimeMachineEntryVersions,
  loadDesktopTimeMachineIndex,
  previewDesktopTimeMachineVersion,
  purgeDesktopTimeMachineHistory,
  restoreDesktopTimeMachineVersion,
  type BaiShouCloudTimeMachineEntryQuery,
  type BaiShouCloudTimeMachinePurgeInput,
  type BaiShouCloudTimeMachineVersionTargetInput
} from './baishou-cloud-time-machine.helper'
import {
  baishouCloudRealtimeService,
  checkDesktopOfficialCloudRemoteHead
} from '../services/baishou-cloud-realtime.service'

let registered = false

function resolveClientOverrideUrl(rawUrl?: string): string | undefined {
  if (app?.isPackaged) return undefined
  return rawUrl
}

export function registerBaiShouCloudIPC(): void {
  if (registered) return
  registered = true

  ipcMain.handle('baishouCloud:getSessionState', async () => {
    return baishouCloudSessionStore.getSessionState()
  })

  ipcMain.handle('baishouCloud:setApiBaseUrl', async (_, apiBaseUrl: string) => {
    baishouCloudSessionStore.setApiBaseUrl(apiBaseUrl)
    await refreshActiveBaiShouCloudSyncServiceIfNeeded()
    baishouCloudRealtimeService.refreshConnection()
    return baishouCloudSessionStore.getSessionState()
  })

  ipcMain.handle(
    'baishouCloud:sendCode',
    async (
      _,
      payload: {
        email: string
        purpose?: BaiShouCloudSendCodePurpose
        apiBaseUrl?: string
      }
    ) => {
      const targetUrl = resolveClientOverrideUrl(payload.apiBaseUrl)
      if (targetUrl) {
        baishouCloudSessionStore.setApiBaseUrl(targetUrl)
      }
      const client = baishouCloudSessionStore.createApiClient(targetUrl)
      return client.sendCode(payload.email, payload.purpose ?? 'login_or_register')
    }
  )

  ipcMain.handle(
    'baishouCloud:register',
    async (
      _,
      payload: {
        email: string
        code: string
        password?: string
        nickname?: string
        apiBaseUrl?: string
        agreementVersion?: string
      }
    ) => handleDesktopCloudRegister(payload)
  )

  ipcMain.handle(
    'baishouCloud:login',
    async (
      _,
      payload: {
        mode: 'password' | 'code'
        email: string
        password?: string
        code?: string
        apiBaseUrl?: string
        agreementVersion?: string
      }
    ) => handleDesktopCloudLogin(payload)
  )

  ipcMain.handle('baishouCloud:logout', async (_, options?: { purgeBoundDek?: boolean }) => {
    // 先快照独立登出客户端，再立即清除本地凭据与已解锁 DEK，避免离线或弱网时阻塞 10s 超时
    const detachedClient = baishouCloudSessionStore.createDetachedLogoutClient()
    baishouCloudRealtimeService.stop()
    baishouCloudSessionStore.clearAuth({
      keepDek: false,
      purgeBoundDek: options?.purgeBoundDek ?? true
    })
    await refreshActiveBaiShouCloudSyncServiceIfNeeded()
    if (detachedClient) {
      void detachedClient.logout().catch(() => {})
    }
    return baishouCloudSessionStore.getSessionState()
  })

  ipcMain.handle(
    'baishouCloud:resetPassword',
    async (_, payload: { email: string; code: string; newPassword: string; apiBaseUrl?: string }) =>
      handleDesktopCloudResetPassword(payload)
  )

  ipcMain.handle(
    'baishouCloud:updateAccountPassword',
    async (_, payload: BaiShouCloudUpdateAccountPasswordInput) =>
      updateDesktopAccountPassword(payload)
  )

  ipcMain.handle('baishouCloud:getAccountOverview', async () => {
    const snapshotUserId = baishouCloudSessionStore.getData().user?.id ?? null
    const client = baishouCloudSessionStore.createApiClient()
    const overview = await client.getAccountOverview()
    const curUser = baishouCloudSessionStore.getData().user
    if (!snapshotUserId || curUser?.id === snapshotUserId) {
      const normalizedUser = {
        ...overview.user,
        equippedTitle: overview.user.equippedTitle ?? null
      }
      if (JSON.stringify(curUser) !== JSON.stringify(normalizedUser)) {
        baishouCloudSessionStore.updateUser(normalizedUser)
      }
      baishouCloudSessionStore.setSubscriptionStatus(
        resolveEffectiveBaiShouCloudSubscriptionStatus(overview.subscription)
      )
    }
    baishouCloudRealtimeService.notifyServerReachable()
    return overview
  })

  ipcMain.handle('baishouCloud:getEquippedTitle', async () => getDesktopCloudEquippedTitle())

  ipcMain.handle('baishouCloud:getKeepsakes', async (_, query?: BaiShouCloudKeepsakesQueryDto) =>
    getDesktopCloudKeepsakes(query)
  )

  ipcMain.handle('baishouCloud:equipTitle', async (_, payload: { titleId: string | null }) =>
    equipDesktopCloudTitle(payload?.titleId ?? null)
  )

  ipcMain.handle(
    'baishouCloud:updateKeepsakeTicketNote',
    async (_, payload: { ticketId: string; userNote: string | null }) =>
      updateDesktopCloudKeepsakeTicketNote(payload)
  )

  ipcMain.handle(
    'baishouCloud:updateProfile',
    async (_, payload: { nickname?: string | null; avatarUrl?: string | null }) => {
      const snapshotUserId = baishouCloudSessionStore.getData().user?.id ?? null
      const client = baishouCloudSessionStore.createApiClient()
      const res = await client.updateProfile(payload)
      const curUser = baishouCloudSessionStore.getData().user
      const resolvedNickname =
        res.user?.nickname !== undefined
          ? res.user.nickname
          : res.nickname !== undefined
            ? res.nickname
            : (curUser?.nickname ?? null)
      const resolvedAvatarUrl =
        res.user?.avatarUrl !== undefined
          ? res.user.avatarUrl
          : res.avatarUrl !== undefined
            ? res.avatarUrl
            : (curUser?.avatarUrl ?? null)
      const resolvedEquippedTitle =
        res.user?.equippedTitle !== undefined
          ? res.user.equippedTitle
          : res.equippedTitle !== undefined
            ? res.equippedTitle
            : curUser?.equippedTitle
      if (curUser && (!snapshotUserId || curUser.id === snapshotUserId)) {
        baishouCloudSessionStore.updateUser({
          ...curUser,
          ...(res.user ? res.user : {}),
          nickname: resolvedNickname,
          avatarUrl: resolvedAvatarUrl,
          ...(resolvedEquippedTitle !== undefined ? { equippedTitle: resolvedEquippedTitle } : {})
        })
      }
      return {
        nickname: resolvedNickname,
        avatarUrl: resolvedAvatarUrl,
        ...(resolvedEquippedTitle !== undefined ? { equippedTitle: resolvedEquippedTitle } : {}),
        ...(res.user ? { user: res.user } : {}),
        session: baishouCloudSessionStore.getSessionState()
      }
    }
  )

  ipcMain.handle('baishouCloud:requestAccountDeletion', async (_, payload: { code: string }) =>
    requestDesktopCloudAccountDeletion(payload.code)
  )

  ipcMain.handle('baishouCloud:cancelAccountDeletion', async () =>
    cancelDesktopCloudAccountDeletion()
  )

  ipcMain.handle('baishouCloud:inspectWorkspaceBinding', async () =>
    inspectDesktopCloudWorkspaceBinding()
  )

  ipcMain.handle(
    'baishouCloud:resolveWorkspaceSwitch',
    async (_, payload: { mode: 'switch-directory' | 'keep-and-reset-baseline' }) =>
      resolveDesktopCloudWorkspaceSwitch(payload)
  )

  ipcMain.handle('baishouCloud:setUserExplicitlyDisabledSync', async (_, disabled: boolean) => {
    baishouCloudSessionStore.setUserExplicitlyDisabledSync(Boolean(disabled))
    return baishouCloudSessionStore.getSessionState()
  })

  ipcMain.handle('baishouCloud:recordLastSyncedAt', async (_, iso?: string) => {
    baishouCloudSessionStore.setLastSyncedAt(iso || new Date().toISOString())
    baishouCloudRealtimeService.notifyServerReachable()
    return baishouCloudSessionStore.getSessionState()
  })

  ipcMain.handle('baishouCloud:listDevices', async () => {
    const client = baishouCloudSessionStore.createApiClient()
    const res = await client.listDevices()
    return res.devices
  })

  ipcMain.handle('baishouCloud:revokeDevice', async (_, deviceId: string) => {
    const client = baishouCloudSessionStore.createApiClient()
    const res = await client.revokeDevice(deviceId)
    if (deviceId === baishouCloudSessionStore.getData().deviceId) {
      baishouCloudSessionStore.clearAuth({ keepDek: false, purgeBoundDek: true })
      await refreshActiveBaiShouCloudSyncServiceIfNeeded()
    }
    return res
  })

  ipcMain.handle(
    'baishouCloud:getKeyEnvelopeStatus',
    async (): Promise<BaiShouCloudKeyEnvelopeStatusDto> => {
      const client = baishouCloudSessionStore.createApiClient()
      const { envelope } = await client.getKeyEnvelope()
      baishouCloudSessionStore.setCachedKeyEnvelope(envelope)
      const { dekHex, changed } = baishouCloudSessionStore.reconcileDekWithEnvelope(envelope)
      if (changed) {
        await refreshActiveBaiShouCloudSyncServiceIfNeeded()
      }
      return {
        hasRemoteEnvelope: envelope !== null,
        unlocked: dekHex.length === 64,
        keyVersion: envelope?.keyVersion ?? null,
        kdfAlgorithm: envelope?.kdfAlgorithm ?? null,
        updatedAt: envelope?.updatedAt ?? null
      }
    }
  )

  ipcMain.handle(
    'baishouCloud:setupMasterPassword',
    async (_, payload: { masterPassword: string }) => {
      const client = baishouCloudSessionStore.createApiClient()
      const existing = await client.getKeyEnvelope()
      const created = await createMasterKeyEnvelope({
        masterPassword: payload.masterPassword,
        ...(existing.envelope ? { expectedKeyVersion: existing.envelope.keyVersion } : {})
      })
      const saved = await client.upsertKeyEnvelope(created.request)
      baishouCloudSessionStore.setDekHex(created.dekHex)
      baishouCloudSessionStore.setCachedKeyEnvelope(saved.envelope)
      await refreshActiveBaiShouCloudSyncServiceIfNeeded()
      baishouCloudRealtimeService.refreshConnection()
      return { recoveryKey: created.recoveryKey, keyVersion: saved.envelope.keyVersion }
    }
  )

  ipcMain.handle(
    'baishouCloud:unlockWithMasterPassword',
    async (_, payload: { masterPassword: string }) => {
      const client = baishouCloudSessionStore.createApiClient()
      const { envelope } = await client.getKeyEnvelope()
      if (!envelope) {
        throw new Error(
          i18n.t(
            'official_cloud.err_no_remote_envelope',
            '当前账户尚未设置云同步加密密码，请先完成设置'
          )
        )
      }
      const unlocked = await unlockEnvelopeWithMasterPassword(envelope, payload.masterPassword)
      baishouCloudSessionStore.setDekHex(unlocked.dekHex)
      baishouCloudSessionStore.setCachedKeyEnvelope(envelope)
      await refreshActiveBaiShouCloudSyncServiceIfNeeded()
      baishouCloudRealtimeService.refreshConnection()
      return { unlocked: true, keyVersion: envelope.keyVersion }
    }
  )

  ipcMain.handle(
    'baishouCloud:unlockWithRecoveryKey',
    async (_, payload: { recoveryKey: string }) => {
      const client = baishouCloudSessionStore.createApiClient()
      const { envelope } = await client.getKeyEnvelope()
      const unlocked = unlockEnvelopeWithRecoveryKey(envelope, payload.recoveryKey)
      baishouCloudSessionStore.setDekHex(unlocked.dekHex)
      if (envelope) {
        baishouCloudSessionStore.setCachedKeyEnvelope(envelope)
      }
      await refreshActiveBaiShouCloudSyncServiceIfNeeded()
      baishouCloudRealtimeService.refreshConnection()
      return { unlocked: true, keyVersion: envelope?.keyVersion ?? null }
    }
  )

  ipcMain.handle(
    'baishouCloud:changeMasterPassword',
    async (
      _,
      payload: {
        newMasterPassword: string
        currentMasterPassword?: string
        recoveryKey?: string
      }
    ) => rotateDesktopMasterPassword(payload)
  )

  ipcMain.handle(
    'baishouCloud:getRecoveryKey',
    async (_, payload: BaiShouCloudRecoveryKeyVerifyPayload) =>
      verifyAndGetDesktopRecoveryKey(payload)
  )

  ipcMain.handle('baishouCloud:getPlans', async () => {
    const client = baishouCloudSessionStore.createApiClient()
    try {
      const res = await client.getPlans()
      return res.plans.length > 0 ? res.plans : BAISHOU_CLOUD_FALLBACK_PLANS
    } catch {
      return BAISHOU_CLOUD_FALLBACK_PLANS
    }
  })

  ipcMain.handle('baishouCloud:createOrder', async (_, payload: BaiShouCloudCreateCheckoutInput) =>
    createDesktopCloudCheckout(payload)
  )

  ipcMain.handle(
    'baishouCloud:getOrderStatus',
    async (_, outTradeNo: string, channel?: 'wechat' | 'alipay') =>
      getDesktopCloudOrderStatus(outTradeNo, channel)
  )

  ipcMain.handle(
    'baishouCloud:listOrders',
    async (): Promise<BaiShouCloudOrderRecordDto[]> => listDesktopCloudOrders()
  )

  ipcMain.handle('baishouCloud:redeemCode', async (_, payload: { code: string }) =>
    redeemDesktopCloudCode(payload.code)
  )

  ipcMain.handle('baishouCloud:listCloudDiaryCandidates', async () =>
    listCloudDiaryCandidatePaths()
  )

  ipcMain.handle('baishouCloud:listCloudFileVersions', async (_, relPath: string) =>
    listCloudFileVersionsByRelPath(relPath)
  )

  ipcMain.handle(
    'baishouCloud:restoreCloudFileVersion',
    async (_, payload: { relPath: string; versionId: string }) =>
      restoreCloudFileVersionToLocal(payload)
  )

  ipcMain.handle('baishouCloud:getTimeMachineIndex', async () => loadDesktopTimeMachineIndex())

  ipcMain.handle(
    'baishouCloud:listTimeMachineVersions',
    async (_, query: BaiShouCloudTimeMachineEntryQuery) =>
      listDesktopTimeMachineEntryVersions(query)
  )

  ipcMain.handle(
    'baishouCloud:previewTimeMachineVersion',
    async (_, payload: BaiShouCloudTimeMachineVersionTargetInput) =>
      previewDesktopTimeMachineVersion(payload)
  )

  ipcMain.handle(
    'baishouCloud:restoreTimeMachineVersion',
    async (event, payload: BaiShouCloudTimeMachineVersionTargetInput) =>
      restoreDesktopTimeMachineVersion(payload, event.sender)
  )

  ipcMain.handle(
    'baishouCloud:deleteTimeMachineVersion',
    async (_, payload: BaiShouCloudTimeMachineVersionTargetInput) =>
      deleteDesktopTimeMachineVersion(payload)
  )

  ipcMain.handle(
    'baishouCloud:purgeTimeMachineHistory',
    async (_, payload: BaiShouCloudTimeMachinePurgeInput) => purgeDesktopTimeMachineHistory(payload)
  )

  ipcMain.handle('baishouCloud:getLegalAgreement', async (_, apiBaseUrl?: string) =>
    getDesktopCloudLegalAgreement(apiBaseUrl)
  )

  ipcMain.handle('baishouCloud:getUserAgreementMarkdown', async (_, apiBaseUrl?: string) => {
    const doc = await getDesktopCloudLegalAgreement(apiBaseUrl)
    return doc.markdown
  })

  ipcMain.handle(
    'baishouCloud:setRealtimeActive',
    async (_, active: boolean, options?: { forceRetry?: boolean }) => {
      baishouCloudRealtimeService.setForegroundActive(Boolean(active), options)
      return {
        active: Boolean(active),
        status: baishouCloudRealtimeService.getConnectionStatus()
      }
    }
  )

  ipcMain.handle('baishouCloud:getRealtimeStatus', async () => {
    return { status: baishouCloudRealtimeService.getConnectionStatus() }
  })

  ipcMain.handle('baishouCloud:checkRemoteHead', async () => {
    return checkDesktopOfficialCloudRemoteHead()
  })
}
