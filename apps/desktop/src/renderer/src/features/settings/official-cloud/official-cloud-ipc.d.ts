/** 官方云账户资料、协议版本、15天冷静期注销与跨账号目录切换 Preload API 类型合并声明 */

interface BaiShouCloudAPI {
  sendCode(payload: {
    email: string
    purpose?: import('@baishou/shared').BaiShouCloudSendCodePurpose
    apiBaseUrl?: string
  }): Promise<{ cooldownSeconds: number; devCode?: string | null }>
  register(payload: {
    email: string
    code: string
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
  logout(options?: {
    purgeBoundDek?: boolean
  }): Promise<import('@baishou/shared').BaiShouCloudSessionStateDto>
  updateProfile(
    payload: import('@baishou/shared').BaiShouCloudUpdateProfileInput
  ): Promise<import('@baishou/shared').BaiShouCloudUpdateProfileResultDto>
  requestAccountDeletion(payload: {
    code: string
  }): Promise<import('@baishou/shared').BaiShouCloudAccountDeletionStateDto>
  cancelAccountDeletion(): Promise<{ cancelled: boolean }>
  inspectWorkspaceBinding(): Promise<
    import('@baishou/shared').BaiShouCloudWorkspaceSwitchPrompt | null
  >
  resolveWorkspaceSwitch(payload: {
    mode: 'switch-directory' | 'keep-and-reset-baseline'
  }): Promise<{ switched: boolean; rootPath: string }>
  getLegalAgreement(
    apiBaseUrl?: string
  ): Promise<import('@baishou/shared').BaiShouCloudLegalAgreementDto>
  setUserExplicitlyDisabledSync(
    disabled: boolean
  ): Promise<import('@baishou/shared').BaiShouCloudSessionStateDto>
  recordLastSyncedAt(iso?: string): Promise<import('@baishou/shared').BaiShouCloudSessionStateDto>
}
