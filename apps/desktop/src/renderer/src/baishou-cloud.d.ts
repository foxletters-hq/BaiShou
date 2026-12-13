/** 白守官方云（BaiShou Cloud）Preload API 类型声明扩展 */

interface BaiShouCloudAPI {
  getSessionState(): Promise<import('@baishou/shared').BaiShouCloudSessionStateDto>
  setApiBaseUrl(apiBaseUrl: string): Promise<import('@baishou/shared').BaiShouCloudSessionStateDto>
  sendCode(payload: {
    email: string
    purpose?: import('@baishou/shared').BaiShouCloudSendCodePurpose
    apiBaseUrl?: string
  }): Promise<{ cooldownSeconds: number; devCode?: string | null }>
  register(payload: {
    email: string
    code: string
    password?: string
    nickname?: string
    apiBaseUrl?: string
    agreementVersion?: string
  }): Promise<import('@baishou/shared').BaiShouCloudSessionStateDto>
  login(payload: {
    mode: 'password' | 'code'
    email: string
    password?: string
    code?: string
    apiBaseUrl?: string
    agreementVersion?: string
  }): Promise<import('@baishou/shared').BaiShouCloudSessionStateDto>
  logout(): Promise<import('@baishou/shared').BaiShouCloudSessionStateDto>
  resetPassword(payload: {
    email: string
    code: string
    newPassword: string
    apiBaseUrl?: string
  }): Promise<import('@baishou/shared').BaiShouCloudSessionStateDto>
  updateAccountPassword(
    payload: import('@baishou/shared').BaiShouCloudUpdateAccountPasswordInput
  ): Promise<
    import('@baishou/shared').BaiShouCloudUpdateAccountPasswordResultDto & {
      session: import('@baishou/shared').BaiShouCloudSessionStateDto
    }
  >

  getAccountOverview(): Promise<import('@baishou/shared').BaiShouCloudAccountOverviewDto>
  getEquippedTitle(): Promise<import('@baishou/shared').BaiShouCloudEquipTitleResultDto>
  getKeepsakes(
    query?: import('@baishou/shared').BaiShouCloudKeepsakesQueryDto
  ): Promise<import('@baishou/shared').BaiShouCloudAccountKeepsakesDto>
  equipTitle(payload: {
    titleId: string | null
  }): Promise<import('@baishou/shared').BaiShouCloudEquipTitleResultDto>
  updateKeepsakeTicketNote(payload: {
    ticketId: string
    userNote: string | null
  }): Promise<import('@baishou/shared').BaiShouCloudUpdateTicketNoteResultDto>
  updateProfile(payload: { nickname?: string | null; avatarUrl?: string | null }): Promise<{
    nickname: string | null
    avatarUrl: string | null
    session: import('@baishou/shared').BaiShouCloudSessionStateDto
  }>
  recordLastSyncedAt(iso?: string): Promise<import('@baishou/shared').BaiShouCloudSessionStateDto>
  listDevices(): Promise<import('@baishou/shared').BaiShouCloudDeviceItemDto[]>
  revokeDevice(deviceId: string): Promise<{ revokedDeviceId: string }>

  getKeyEnvelopeStatus(): Promise<import('@baishou/shared').BaiShouCloudKeyEnvelopeStatusDto>
  setupMasterPassword(payload: {
    masterPassword: string
  }): Promise<{ recoveryKey: string; keyVersion: number }>
  unlockWithMasterPassword(payload: {
    masterPassword: string
  }): Promise<{ unlocked: boolean; keyVersion: number }>
  unlockWithRecoveryKey(payload: {
    recoveryKey: string
  }): Promise<{ unlocked: boolean; keyVersion: number | null }>
  changeMasterPassword(payload: {
    newMasterPassword: string
    currentMasterPassword?: string
    recoveryKey?: string
  }): Promise<{ keyVersion: number; recoveryKey: string }>
  getRecoveryKey(
    payload: import('@baishou/shared').BaiShouCloudRecoveryKeyVerifyPayload
  ): Promise<{ recoveryKey: string }>

  getPlans(): Promise<import('@baishou/shared').BaiShouCloudPlanSpecDto[]>
  createOrder(
    payload: import('@baishou/shared').BaiShouCloudCreateCheckoutInput
  ): Promise<import('@baishou/shared').BaiShouCloudCheckoutResultDto>
  getOrderStatus(
    outTradeNo: string,
    channel?: import('@baishou/shared').BaiShouCloudPayChannel
  ): Promise<import('@baishou/shared').BaiShouCloudOrderStatusDto>
  listOrders(): Promise<import('@baishou/shared').BaiShouCloudOrderRecordDto[]>
  redeemCode(payload: {
    code: string
  }): Promise<import('@baishou/shared').BaiShouCloudRedeemResultDto>

  listCloudDiaryCandidates(): Promise<string[]>
  listCloudFileVersions(
    relPath: string
  ): Promise<import('@baishou/shared').BaiShouCloudFileVersionItemDto[]>
  restoreCloudFileVersion(payload: {
    relPath: string
    versionId: string
  }): Promise<{ restoredRelPath: string; localFilePath: string; sizeBytes: number }>
  getTimeMachineIndex(): Promise<{
    groups: import('@baishou/shared').VaultDiaryHistoryGroup[]
    cloudAccessible: boolean
    cloudError: string | null
  }>
  listTimeMachineVersions(payload: {
    vaultKey: string
    vaultDirName?: string
    vaultName?: string
    relPath: string
    dateKey?: string | null
  }): Promise<{
    versions: import('@baishou/shared').MergedDiaryHistoryTimelineItem[]
    isDeletedEntry: boolean
    currentDiskContent: string | null
    resolvedLocalVaultKey: string
    cloudError: string | null
  }>
  previewTimeMachineVersion(payload: {
    vaultKey: string
    vaultDirName?: string
    vaultName?: string
    relPath: string
    dateKey?: string | null
    versionId: string
    localVersionId?: string
    cloudVersionId?: string
  }): Promise<{
    id: string
    source: 'local' | 'cloud'
    createdAt: string
    editorContent: string
    charCount: number
    weather?: string
    mood?: string
    isFavorite?: boolean
  } | null>
  restoreTimeMachineVersion(payload: {
    vaultKey: string
    vaultDirName?: string
    vaultName?: string
    relPath: string
    dateKey?: string | null
    versionId: string
    localVersionId?: string
    cloudVersionId?: string
    isDeletedEntry?: boolean
  }): Promise<{ restoredRelPath: string; localFilePath: string; sizeBytes: number }>
  deleteTimeMachineVersion(payload: {
    vaultKey: string
    vaultDirName?: string
    vaultName?: string
    relPath: string
    dateKey?: string | null
    versionId: string
    localVersionId?: string
    cloudVersionId?: string
    isDeletedEntry?: boolean
  }): Promise<{
    deletedLocal: boolean
    deletedCloud: boolean
    prunedCount: number
    freedBytes: number
  }>
  purgeTimeMachineHistory(payload: {
    vaultKey: string
    vaultDirName?: string
    vaultName?: string
    relPath: string
    dateKey?: string | null
    archivedCloudVersionIds?: readonly string[]
  }): Promise<{ prunedCount: number; freedBytes: number; localClearedCount: number }>
  getUserAgreementMarkdown(): Promise<string>
  setRealtimeActive(
    active: boolean,
    options?: { forceRetry?: boolean }
  ): Promise<{
    active: boolean
    status: import('@baishou/shared').BaiShouCloudRealtimeConnectionStatus
  }>
  getRealtimeStatus(): Promise<{
    status: import('@baishou/shared').BaiShouCloudRealtimeConnectionStatus
  }>
  checkRemoteHead(): Promise<{
    headRevision: number
    localHeadRevision: number | null
    hasRemoteChanges: boolean
    subscriptionStatus: import('@baishou/shared').BaiShouCloudSubscriptionStatus
  }>

  onRealtimeStatus(
    callback: (event: {
      status: import('@baishou/shared').BaiShouCloudRealtimeConnectionStatus
      failedAttempts: number
    }) => void
  ): () => void
  onRealtimeHead(
    callback: (event: {
      type: 'connected' | 'head'
      headRevision: number
      sourceDeviceId?: string
      subscriptionStatus?: string
      hasRemoteChanges: boolean
    }) => void
  ): () => void
  onAuthRevoked(callback: (reason: { code: string; message: string }) => void): () => void
  onSessionUpdated(
    callback: (state: import('@baishou/shared').BaiShouCloudSessionStateDto) => void
  ): () => void
}

interface AppAPI {
  baishouCloud: BaiShouCloudAPI
}
