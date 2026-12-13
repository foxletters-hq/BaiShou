import { electronAPI } from '@electron-toolkit/preload'
import { normalizeBaiShouCloudClientErrorMessage } from '@baishou/shared'

// Strips Electron's "Error invoking remote method '<channel>': " prefix before surfacing to renderer
function cleanIpcInvokeError(err: unknown): Error {
  return new Error(normalizeBaiShouCloudClientErrorMessage(err, 'CLOUD_IPC_FAILED'))
}

async function invokeCloud<T>(channel: string, ...args: unknown[]): Promise<T> {
  try {
    return (await electronAPI.ipcRenderer.invoke(channel, ...args)) as T
  } catch (err) {
    throw cleanIpcInvokeError(err)
  }
}

export const baishouCloudApi = {
  getSessionState: () => invokeCloud('baishouCloud:getSessionState'),
  setApiBaseUrl: (apiBaseUrl: string) => invokeCloud('baishouCloud:setApiBaseUrl', apiBaseUrl),
  sendCode: (payload: {
    email: string
    purpose?: import('@baishou/shared').BaiShouCloudSendCodePurpose
    apiBaseUrl?: string
  }) => invokeCloud('baishouCloud:sendCode', payload),
  register: (payload: {
    email: string
    code: string
    password?: string
    nickname?: string
    apiBaseUrl?: string
    agreementVersion?: string
  }) => invokeCloud('baishouCloud:register', payload),
  login: (payload: {
    mode: 'password' | 'code'
    email: string
    password?: string
    code?: string
    apiBaseUrl?: string
    agreementVersion?: string
  }) => invokeCloud('baishouCloud:login', payload),
  logout: (options?: { purgeBoundDek?: boolean }) => invokeCloud('baishouCloud:logout', options),
  resetPassword: (payload: {
    email: string
    code: string
    newPassword: string
    apiBaseUrl?: string
  }) => invokeCloud('baishouCloud:resetPassword', payload),
  updateAccountPassword: (
    payload: import('@baishou/shared').BaiShouCloudUpdateAccountPasswordInput
  ) =>
    invokeCloud<
      import('@baishou/shared').BaiShouCloudUpdateAccountPasswordResultDto & {
        session: import('@baishou/shared').BaiShouCloudSessionStateDto
      }
    >('baishouCloud:updateAccountPassword', payload),

  getAccountOverview: () => invokeCloud('baishouCloud:getAccountOverview'),
  getEquippedTitle: () =>
    invokeCloud<import('@baishou/shared').BaiShouCloudEquipTitleResultDto>(
      'baishouCloud:getEquippedTitle'
    ),
  getKeepsakes: (query?: import('@baishou/shared').BaiShouCloudKeepsakesQueryDto) =>
    invokeCloud<import('@baishou/shared').BaiShouCloudAccountKeepsakesDto>(
      'baishouCloud:getKeepsakes',
      query
    ),
  equipTitle: (payload: { titleId: string | null }) =>
    invokeCloud<import('@baishou/shared').BaiShouCloudEquipTitleResultDto>(
      'baishouCloud:equipTitle',
      payload
    ),
  updateKeepsakeTicketNote: (payload: { ticketId: string; userNote: string | null }) =>
    invokeCloud<import('@baishou/shared').BaiShouCloudUpdateTicketNoteResultDto>(
      'baishouCloud:updateKeepsakeTicketNote',
      payload
    ),
  updateProfile: (payload: { nickname?: string | null; avatarUrl?: string | null }) =>
    invokeCloud('baishouCloud:updateProfile', payload),
  requestAccountDeletion: (payload: { code: string }) =>
    invokeCloud<import('@baishou/shared').BaiShouCloudAccountDeletionStateDto>(
      'baishouCloud:requestAccountDeletion',
      payload
    ),
  cancelAccountDeletion: () =>
    invokeCloud<{ cancelled: boolean }>('baishouCloud:cancelAccountDeletion'),
  inspectWorkspaceBinding: () =>
    invokeCloud<import('@baishou/shared').BaiShouCloudWorkspaceSwitchPrompt | null>(
      'baishouCloud:inspectWorkspaceBinding'
    ),
  resolveWorkspaceSwitch: (payload: { mode: 'switch-directory' | 'keep-and-reset-baseline' }) =>
    invokeCloud<{ switched: boolean; rootPath: string }>(
      'baishouCloud:resolveWorkspaceSwitch',
      payload
    ),
  setUserExplicitlyDisabledSync: (disabled: boolean) =>
    invokeCloud('baishouCloud:setUserExplicitlyDisabledSync', disabled),
  recordLastSyncedAt: (iso?: string) => invokeCloud('baishouCloud:recordLastSyncedAt', iso),
  listDevices: () => invokeCloud('baishouCloud:listDevices'),
  revokeDevice: (deviceId: string) => invokeCloud('baishouCloud:revokeDevice', deviceId),

  getKeyEnvelopeStatus: () => invokeCloud('baishouCloud:getKeyEnvelopeStatus'),
  setupMasterPassword: (payload: { masterPassword: string }) =>
    invokeCloud('baishouCloud:setupMasterPassword', payload),
  unlockWithMasterPassword: (payload: { masterPassword: string }) =>
    invokeCloud('baishouCloud:unlockWithMasterPassword', payload),
  unlockWithRecoveryKey: (payload: { recoveryKey: string }) =>
    invokeCloud('baishouCloud:unlockWithRecoveryKey', payload),
  changeMasterPassword: (payload: {
    newMasterPassword: string
    currentMasterPassword?: string
    recoveryKey?: string
  }) => invokeCloud('baishouCloud:changeMasterPassword', payload),
  getRecoveryKey: (payload: import('@baishou/shared').BaiShouCloudRecoveryKeyVerifyPayload) =>
    invokeCloud<{ recoveryKey: string }>('baishouCloud:getRecoveryKey', payload),

  getPlans: () => invokeCloud('baishouCloud:getPlans'),
  createOrder: (payload: {
    planId: string
    channel?: 'wechat' | 'alipay'
    outTradeNo?: string
    idempotencyKey?: string
  }) => invokeCloud('baishouCloud:createOrder', payload),
  getOrderStatus: (outTradeNo: string, channel?: 'wechat' | 'alipay') =>
    invokeCloud('baishouCloud:getOrderStatus', outTradeNo, channel),
  listOrders: () => invokeCloud('baishouCloud:listOrders'),
  redeemCode: (payload: { code: string }) => invokeCloud('baishouCloud:redeemCode', payload),

  listCloudDiaryCandidates: () => invokeCloud('baishouCloud:listCloudDiaryCandidates'),
  listCloudFileVersions: (relPath: string) =>
    invokeCloud('baishouCloud:listCloudFileVersions', relPath),
  restoreCloudFileVersion: (payload: { relPath: string; versionId: string }) =>
    invokeCloud('baishouCloud:restoreCloudFileVersion', payload),
  getTimeMachineIndex: () => invokeCloud('baishouCloud:getTimeMachineIndex'),
  listTimeMachineVersions: (payload: {
    vaultKey: string
    vaultDirName?: string
    vaultName?: string
    relPath: string
    dateKey?: string | null
  }) => invokeCloud('baishouCloud:listTimeMachineVersions', payload),
  previewTimeMachineVersion: (payload: {
    vaultKey: string
    vaultDirName?: string
    vaultName?: string
    relPath: string
    dateKey?: string | null
    versionId: string
    localVersionId?: string
    cloudVersionId?: string
  }) => invokeCloud('baishouCloud:previewTimeMachineVersion', payload),
  restoreTimeMachineVersion: (payload: {
    vaultKey: string
    vaultDirName?: string
    vaultName?: string
    relPath: string
    dateKey?: string | null
    versionId: string
    localVersionId?: string
    cloudVersionId?: string
    isDeletedEntry?: boolean
  }) => invokeCloud('baishouCloud:restoreTimeMachineVersion', payload),
  deleteTimeMachineVersion: (payload: {
    vaultKey: string
    vaultDirName?: string
    vaultName?: string
    relPath: string
    dateKey?: string | null
    versionId: string
    localVersionId?: string
    cloudVersionId?: string
    isDeletedEntry?: boolean
  }) => invokeCloud('baishouCloud:deleteTimeMachineVersion', payload),
  purgeTimeMachineHistory: (payload: {
    vaultKey: string
    vaultDirName?: string
    vaultName?: string
    relPath: string
    dateKey?: string | null
    archivedCloudVersionIds?: readonly string[]
  }) => invokeCloud('baishouCloud:purgeTimeMachineHistory', payload),
  getLegalAgreement: (apiBaseUrl?: string) =>
    invokeCloud<import('@baishou/shared').BaiShouCloudLegalAgreementDto>(
      'baishouCloud:getLegalAgreement',
      apiBaseUrl
    ),
  getUserAgreementMarkdown: (apiBaseUrl?: string) =>
    invokeCloud('baishouCloud:getUserAgreementMarkdown', apiBaseUrl),
  setRealtimeActive: (active: boolean, options?: { forceRetry?: boolean }) =>
    invokeCloud<{
      active: boolean
      status: import('@baishou/shared').BaiShouCloudRealtimeConnectionStatus
    }>('baishouCloud:setRealtimeActive', active, options),
  getRealtimeStatus: () =>
    invokeCloud<{ status: import('@baishou/shared').BaiShouCloudRealtimeConnectionStatus }>(
      'baishouCloud:getRealtimeStatus'
    ),
  checkRemoteHead: () => invokeCloud('baishouCloud:checkRemoteHead'),

  onRealtimeStatus: (
    callback: (event: {
      status: import('@baishou/shared').BaiShouCloudRealtimeConnectionStatus
      failedAttempts: number
    }) => void
  ) => {
    const handler = (
      _event: unknown,
      payload: {
        status: import('@baishou/shared').BaiShouCloudRealtimeConnectionStatus
        failedAttempts: number
      }
    ) => callback(payload)
    return electronAPI.ipcRenderer.on('baishouCloud:realtime-status', handler)
  },

  onRealtimeHead: (
    callback: (event: {
      type: 'connected' | 'head'
      headRevision: number
      sourceDeviceId?: string
      subscriptionStatus?: string
      hasRemoteChanges: boolean
    }) => void
  ) => {
    const handler = (
      _event: unknown,
      payload: {
        type: 'connected' | 'head'
        headRevision: number
        sourceDeviceId?: string
        subscriptionStatus?: string
        hasRemoteChanges: boolean
      }
    ) => callback(payload)
    return electronAPI.ipcRenderer.on('baishouCloud:realtime-head', handler)
  },

  onAuthRevoked: (callback: (reason: { code: string; message: string }) => void) => {
    const handler = (_event: unknown, reason: { code: string; message: string }) => callback(reason)
    return electronAPI.ipcRenderer.on('baishouCloud:auth-revoked', handler)
  },
  onSessionUpdated: (
    callback: (state: import('@baishou/shared').BaiShouCloudSessionStateDto) => void
  ) => {
    const handler = (
      _event: unknown,
      state: import('@baishou/shared').BaiShouCloudSessionStateDto
    ) => callback(state)
    return electronAPI.ipcRenderer.on('baishouCloud:session-updated', handler)
  }
}
