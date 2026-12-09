import {
  resolveEquipTitleRequestInput,
  resolveKeepsakesRequestInput,
  resolveTicketNoteRequestInput,
  type BaiShouCloudAccountDeletionStateDto,
  type BaiShouCloudAccountKeepsakesDto,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudAuthTokenDto,
  type BaiShouCloudCheckoutResultDto,
  type BaiShouCloudCreateCheckoutInput,
  type BaiShouCloudDeviceItemDto,
  type BaiShouCloudDeviceMetadata,
  type BaiShouCloudEquipTitleResultDto,
  type BaiShouCloudKeepsakesQueryDto,
  type BaiShouCloudKeyEnvelopeDto,
  type BaiShouCloudLegalAgreementDto,
  type BaiShouCloudOrderRecordDto,
  type BaiShouCloudOrderStatusDto,
  type BaiShouCloudPayChannel,
  type BaiShouCloudPlanId,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudRedeemResultDto,
  type BaiShouCloudSendCodePurpose,
  type BaiShouCloudUpdateAccountPasswordInput,
  type BaiShouCloudUpdateAccountPasswordResultDto,
  type BaiShouCloudUpdateProfileResultDto,
  type BaiShouCloudUpdateTicketNoteResultDto,
  type BaiShouCloudUpsertKeyEnvelopeInput,
  type BaiShouCloudVerifyIdentityInput,
  type BaiShouCloudVerifyIdentityResultDto
} from './baishou-cloud-account.types'
import type {
  BaiShouCloudFileVersionItemDto,
  BaiShouCloudPruneVersionsResultDto,
  BaiShouCloudSyncFileItemDto,
  BaiShouCloudSyncFileListResponseDto,
  BaiShouCloudSyncHeadDto,
  BaiShouCloudUpdateHistorySettingsResultDto
} from './baishou-cloud-sync.util'
import type { BaiShouCloudFilesCursorPageResponse } from '../types/version-control.types'
import {
  buildBaiShouCloudPruneVersionsBody,
  buildBaiShouCloudUpdateHistorySettingsBody,
  type BaiShouCloudPruneVersionsInput
} from './baishou-cloud-version-prune.util'
import {
  buildBaiShouCloudCodeLoginBody,
  buildBaiShouCloudPasswordLoginBody,
  buildBaiShouCloudRegisterBody,
  buildBaiShouCloudSyncFilesPath,
  buildBaiShouCloudUpdatePasswordBody,
  buildBaiShouCloudVerifyIdentityBody,
  type BaiShouCloudSyncDownloadUrlDto
} from './baishou-cloud-payload.util'
import {
  BaiShouCloudApiError,
  buildBaiShouCloudCheckoutPayload,
  canRetryBaiShouCloudTokenRefresh,
  executeBaiShouCloudApiRequest,
  isBaiShouCloudTerminalAuthCode,
  mergeCloudOrderRecord,
  normalizeBaiShouCloudApiBaseUrl,
  normalizeBaiShouCloudClientErrorMessage,
  shouldRevokeBaiShouCloudAuth,
  type BaiShouCloudRequestErrorInfo
} from './baishou-cloud-api.helpers'

export {
  BaiShouCloudApiError,
  canRetryBaiShouCloudTokenRefresh,
  isBaiShouCloudTerminalAuthCode,
  mergeCloudOrderRecord,
  normalizeBaiShouCloudApiBaseUrl,
  normalizeBaiShouCloudClientErrorMessage,
  shouldRevokeBaiShouCloudAuth
}

export interface BaiShouCloudApiClientOptions {
  apiBaseUrl?: string
  getBaseUrl?: () => string | null | undefined | Promise<string | null | undefined>
  getAccessToken?: () => string | null | undefined | Promise<string | null | undefined>
  onTokenRefresh?: (failedAccessToken?: string) => Promise<string | null | undefined>
  onAuthRevoked?: (reason: { code: string; message: string }) => void | Promise<void>
  fetchImpl?: typeof fetch
  timeoutMs?: number
  clientPlatform?: string
  clientVersion?: string
  onRequestError?: (info: BaiShouCloudRequestErrorInfo) => void
}

const DEFAULT_BAISHOU_CLOUD_API_TIMEOUT_MS = 10_000
const EXTENDED_BAISHOU_CLOUD_API_TIMEOUT_MS = 15_000

/**
 * 跨桌面端（Electron Main）与移动端（React Native）复用的白守官方云账户/密钥/计费/版本 API 客户端。
 */
export class BaiShouCloudApiClient {
  private apiBaseUrl: string
  private readonly getBaseUrlFn?: BaiShouCloudApiClientOptions['getBaseUrl']
  private readonly getAccessToken?: BaiShouCloudApiClientOptions['getAccessToken']
  private readonly onTokenRefresh?: BaiShouCloudApiClientOptions['onTokenRefresh']
  private readonly onAuthRevoked?: BaiShouCloudApiClientOptions['onAuthRevoked']
  private readonly fetchFn: typeof fetch
  private readonly customTimeoutMs?: number
  private readonly clientPlatform?: string
  private readonly clientVersion?: string
  private readonly onRequestError?: BaiShouCloudApiClientOptions['onRequestError']
  private refreshInFlight: Promise<string | null | undefined> | null = null

  constructor(options?: BaiShouCloudApiClientOptions) {
    this.apiBaseUrl = normalizeBaiShouCloudApiBaseUrl(options?.apiBaseUrl)
    this.getBaseUrlFn = options?.getBaseUrl
    this.getAccessToken = options?.getAccessToken
    this.onTokenRefresh = options?.onTokenRefresh
    this.onAuthRevoked = options?.onAuthRevoked
    this.fetchFn = options?.fetchImpl ?? globalThis.fetch.bind(globalThis)
    this.customTimeoutMs = options?.timeoutMs
    this.clientPlatform = options?.clientPlatform?.trim() || undefined
    this.clientVersion = options?.clientVersion?.trim() || undefined
    this.onRequestError = options?.onRequestError
  }

  private emitRequestError(info: BaiShouCloudRequestErrorInfo): void {
    try {
      this.onRequestError?.(info)
    } catch {
      // keep original request error untouched
    }
  }

  setApiBaseUrl(apiBaseUrl: string): void {
    this.apiBaseUrl = normalizeBaiShouCloudApiBaseUrl(apiBaseUrl)
  }

  getApiBaseUrl(): string {
    return this.apiBaseUrl
  }

  private async refreshOnce(failedAccessToken?: string): Promise<string | null | undefined> {
    if (!this.onTokenRefresh) return null
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.onTokenRefresh(failedAccessToken).finally(() => {
        this.refreshInFlight = null
      })
    }
    return this.refreshInFlight
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    endpointPath: string,
    options?: {
      body?: unknown
      auth?: boolean
      overrideToken?: string
      retried?: boolean
      timeoutMs?: number
      headers?: Record<string, string>
    }
  ): Promise<T> {
    return executeBaiShouCloudApiRequest<T>({
      method,
      endpointPath,
      defaultBaseUrl: this.apiBaseUrl,
      getBaseUrl: this.getBaseUrlFn,
      getAccessToken: this.getAccessToken,
      onTokenRefresh: this.onTokenRefresh,
      refreshOnce: (failedToken) => this.refreshOnce(failedToken),
      onAuthRevoked: this.onAuthRevoked,
      emitRequestError: (info) => this.emitRequestError(info),
      fetchFn: this.fetchFn,
      clientPlatform: this.clientPlatform,
      clientVersion: this.clientVersion,
      effectiveTimeoutMs:
        this.customTimeoutMs ?? options?.timeoutMs ?? DEFAULT_BAISHOU_CLOUD_API_TIMEOUT_MS,
      ...options
    })
  }

  async sendCode(
    email: string,
    purpose: BaiShouCloudSendCodePurpose = 'login_or_register'
  ): Promise<{ cooldownSeconds: number; devCode?: string | null }> {
    const data = await this.request<{ cooldownSeconds: number }>('POST', '/v1/auth/send-code', {
      auth: false,
      body: { email: email.trim().toLowerCase(), purpose },
      timeoutMs: EXTENDED_BAISHOU_CLOUD_API_TIMEOUT_MS
    })
    const devCode = await this.peekDevVerificationCode(email).catch(() => null)
    return { cooldownSeconds: data.cooldownSeconds, ...(devCode ? { devCode } : {}) }
  }

  async peekDevVerificationCode(email: string): Promise<string | null> {
    const params = new URLSearchParams({ email: email.trim().toLowerCase() })
    try {
      const data = await this.request<{ code: string | null }>(
        'GET',
        `/v1/dev/verification-code?${params.toString()}`,
        { auth: false, timeoutMs: 3_000 }
      )
      return data?.code ?? null
    } catch {
      return null
    }
  }

  async registerWithPassword(
    email: string,
    code: string,
    password: string,
    device: BaiShouCloudDeviceMetadata,
    options?: { nickname?: string; agreementVersion?: string }
  ): Promise<BaiShouCloudAuthTokenDto> {
    return this.request<BaiShouCloudAuthTokenDto>('POST', '/v1/auth/register', {
      auth: false,
      body: buildBaiShouCloudRegisterBody(email, code, password, device, options)
    })
  }

  async loginWithCode(
    email: string,
    code: string,
    device: BaiShouCloudDeviceMetadata,
    options?: { agreementVersion?: string }
  ): Promise<BaiShouCloudAuthTokenDto> {
    return this.request<BaiShouCloudAuthTokenDto>('POST', '/v1/auth/login-code', {
      auth: false,
      body: buildBaiShouCloudCodeLoginBody(email, code, device, options)
    })
  }

  async loginWithPassword(
    email: string,
    password: string,
    device: BaiShouCloudDeviceMetadata,
    options?: { agreementVersion?: string }
  ): Promise<BaiShouCloudAuthTokenDto> {
    return this.request<BaiShouCloudAuthTokenDto>('POST', '/v1/auth/login-password', {
      auth: false,
      body: buildBaiShouCloudPasswordLoginBody(email, password, device, options)
    })
  }

  async getLegalAgreement(): Promise<BaiShouCloudLegalAgreementDto> {
    return this.request<BaiShouCloudLegalAgreementDto>('GET', '/v1/legal/agreement', {
      auth: false
    })
  }

  async resetPassword(
    email: string,
    code: string,
    newPassword: string
  ): Promise<{ passwordReset: boolean }> {
    return this.request<{ passwordReset: boolean }>('POST', '/v1/auth/reset-password', {
      auth: false,
      body: { email: email.trim().toLowerCase(), code: code.trim(), newPassword }
    })
  }

  async refreshTokens(
    refreshToken: string,
    deviceId: string
  ): Promise<{ accessToken: string; refreshToken: string; expiresInSeconds: number }> {
    return this.request('POST', '/v1/auth/refresh', {
      auth: false,
      body: { refreshToken, deviceId }
    })
  }

  async logout(): Promise<{ loggedOut: boolean }> {
    return this.request<{ loggedOut: boolean }>('POST', '/v1/auth/logout', { body: {} })
  }

  async getAccountOverview(accessToken?: string): Promise<BaiShouCloudAccountOverviewDto> {
    const overrideToken = typeof accessToken === 'string' ? accessToken.trim() : undefined
    return this.request('GET', '/v1/account/me', overrideToken ? { overrideToken } : undefined)
  }

  async getEquippedTitle(accessToken?: string): Promise<BaiShouCloudEquipTitleResultDto> {
    const overrideToken = typeof accessToken === 'string' ? accessToken.trim() : undefined
    try {
      const res = await this.request<BaiShouCloudEquipTitleResultDto>(
        'GET',
        '/v1/account/titles/equipped',
        overrideToken ? { overrideToken } : undefined
      )
      const equippedTitle = res?.equippedTitle ?? null
      return { equippedTitleId: res?.equippedTitleId ?? equippedTitle?.id ?? null, equippedTitle }
    } catch (err) {
      if (err instanceof BaiShouCloudApiError && err.status === 404) {
        const equippedTitle =
          (await this.getAccountOverview(overrideToken)).user?.equippedTitle ?? null
        return { equippedTitleId: equippedTitle?.id ?? null, equippedTitle }
      }
      throw err
    }
  }

  async getKeepsakes(
    query?: BaiShouCloudKeepsakesQueryDto
  ): Promise<BaiShouCloudAccountKeepsakesDto>
  async getKeepsakes(
    accessToken: string | undefined,
    query?: BaiShouCloudKeepsakesQueryDto
  ): Promise<BaiShouCloudAccountKeepsakesDto>
  async getKeepsakes(
    tokenOrQuery?: string | BaiShouCloudKeepsakesQueryDto,
    maybeQuery?: BaiShouCloudKeepsakesQueryDto
  ): Promise<BaiShouCloudAccountKeepsakesDto> {
    const { path, overrideToken } = resolveKeepsakesRequestInput(tokenOrQuery, maybeQuery)
    return this.request('GET', path, overrideToken ? { overrideToken } : undefined)
  }

  async equipTitle(input: { titleId: string | null }): Promise<BaiShouCloudEquipTitleResultDto>
  async equipTitle(
    accessToken: string | undefined,
    input: { titleId: string | null }
  ): Promise<BaiShouCloudEquipTitleResultDto>
  async equipTitle(
    tokenOrInput: string | undefined | { titleId: string | null },
    maybeInput?: { titleId: string | null }
  ): Promise<BaiShouCloudEquipTitleResultDto> {
    const { cleanTitleId, overrideToken } = resolveEquipTitleRequestInput(tokenOrInput, maybeInput)
    return this.request('PUT', '/v1/account/titles/equip', {
      body: { titleId: cleanTitleId },
      ...(overrideToken ? { overrideToken } : {})
    })
  }

  async updateKeepsakeTicketNote(
    ticketId: string,
    input: { userNote: string | null }
  ): Promise<BaiShouCloudUpdateTicketNoteResultDto>
  async updateKeepsakeTicketNote(
    accessToken: string | undefined,
    ticketId: string,
    input: { userNote: string | null }
  ): Promise<BaiShouCloudUpdateTicketNoteResultDto>
  async updateKeepsakeTicketNote(
    tokenOrTicketId: string | undefined,
    ticketIdOrInput: string | { userNote: string | null },
    maybeInput?: { userNote: string | null }
  ): Promise<BaiShouCloudUpdateTicketNoteResultDto> {
    const { ticketId, normalizedNote, overrideToken } = resolveTicketNoteRequestInput(
      tokenOrTicketId,
      ticketIdOrInput,
      maybeInput
    )
    return this.request(
      'PATCH',
      `/v1/account/keepsakes/tickets/${encodeURIComponent(ticketId)}/note`,
      { body: { userNote: normalizedNote }, ...(overrideToken ? { overrideToken } : {}) }
    )
  }

  async requestAccountDeletion(code: string): Promise<BaiShouCloudAccountDeletionStateDto> {
    return this.request<BaiShouCloudAccountDeletionStateDto>(
      'POST',
      '/v1/account/deletion-request',
      { body: { code: code.trim() } }
    )
  }

  async cancelAccountDeletion(): Promise<
    { cancelled: boolean } & Partial<BaiShouCloudAccountDeletionStateDto>
  > {
    return this.request('POST', '/v1/account/deletion-cancel', { body: {} })
  }

  async updateProfile(input: {
    nickname?: string | null
    avatarUrl?: string | null
  }): Promise<BaiShouCloudUpdateProfileResultDto> {
    return this.request('PATCH', '/v1/account/me', {
      body: input,
      timeoutMs: EXTENDED_BAISHOU_CLOUD_API_TIMEOUT_MS
    })
  }

  async listDevices(): Promise<{ devices: BaiShouCloudDeviceItemDto[] }> {
    return this.request<{ devices: BaiShouCloudDeviceItemDto[] }>('GET', '/v1/account/devices')
  }

  async revokeDevice(deviceId: string): Promise<{ revokedDeviceId: string }> {
    return this.request<{ revokedDeviceId: string }>(
      'POST',
      `/v1/account/devices/${encodeURIComponent(deviceId)}/revoke`,
      { body: {} }
    )
  }

  async getKeyEnvelope(): Promise<{ envelope: BaiShouCloudKeyEnvelopeDto | null }> {
    return this.request<{ envelope: BaiShouCloudKeyEnvelopeDto | null }>(
      'GET',
      '/v1/account/e2ee-key'
    )
  }

  async upsertKeyEnvelope(
    input: BaiShouCloudUpsertKeyEnvelopeInput
  ): Promise<{ envelope: BaiShouCloudKeyEnvelopeDto }> {
    return this.request<{ envelope: BaiShouCloudKeyEnvelopeDto }>('PUT', '/v1/account/e2ee-key', {
      body: input
    })
  }

  async verifyIdentity(
    input: BaiShouCloudVerifyIdentityInput
  ): Promise<BaiShouCloudVerifyIdentityResultDto> {
    return this.request('POST', '/v1/account/verify-identity', {
      body: buildBaiShouCloudVerifyIdentityBody(input)
    })
  }

  async updateAccountPassword(
    input: BaiShouCloudUpdateAccountPasswordInput
  ): Promise<BaiShouCloudUpdateAccountPasswordResultDto> {
    return this.request('PUT', '/v1/account/password', {
      body: buildBaiShouCloudUpdatePasswordBody(input)
    })
  }

  async getPlans(): Promise<{ plans: BaiShouCloudPlanSpecDto[] }> {
    return this.request<{ plans: BaiShouCloudPlanSpecDto[] }>('GET', '/v1/billing/plans', {
      auth: false
    })
  }

  async createCheckout(
    input: BaiShouCloudCreateCheckoutInput
  ): Promise<BaiShouCloudCheckoutResultDto> {
    const { body, headers } = buildBaiShouCloudCheckoutPayload(input)
    return this.request<BaiShouCloudCheckoutResultDto>('POST', '/v1/billing/checkout', {
      body,
      timeoutMs: EXTENDED_BAISHOU_CLOUD_API_TIMEOUT_MS,
      ...(headers ? { headers } : {})
    })
  }

  async createOrder(
    planIdOrInput: BaiShouCloudPlanId | string | BaiShouCloudCreateCheckoutInput,
    channel?: BaiShouCloudPayChannel,
    outTradeNo?: string
  ): Promise<BaiShouCloudCheckoutResultDto> {
    return typeof planIdOrInput === 'string'
      ? this.createCheckout({ planId: planIdOrInput, channel, outTradeNo })
      : this.createCheckout(planIdOrInput)
  }

  async listOrders(limit?: number): Promise<{ orders: BaiShouCloudOrderRecordDto[] }> {
    const query = typeof limit === 'number' && limit > 0 ? `?limit=${Math.trunc(limit)}` : ''
    return this.request<{ orders: BaiShouCloudOrderRecordDto[] }>(
      'GET',
      `/v1/billing/orders${query}`
    )
  }

  async getOrderStatus(
    outTradeNo: string,
    channel?: BaiShouCloudPayChannel
  ): Promise<BaiShouCloudOrderStatusDto> {
    const query = channel ? `?channel=${encodeURIComponent(channel)}` : ''
    return this.request<BaiShouCloudOrderStatusDto>(
      'GET',
      `/v1/billing/orders/${encodeURIComponent(outTradeNo)}${query}`
    )
  }

  async redeemCode(code: string): Promise<BaiShouCloudRedeemResultDto> {
    return this.request<BaiShouCloudRedeemResultDto>('POST', '/v1/billing/redeem', {
      body: { code: code.trim().toUpperCase() },
      timeoutMs: EXTENDED_BAISHOU_CLOUD_API_TIMEOUT_MS
    })
  }

  async getSyncHead(): Promise<BaiShouCloudSyncHeadDto> {
    return this.request<BaiShouCloudSyncHeadDto>('GET', '/v1/sync/head')
  }

  async listSyncFilesPage(query: {
    limit?: number
    sinceRevision?: number
    prefix?: string
    cursor?: string
  }): Promise<BaiShouCloudFilesCursorPageResponse<BaiShouCloudSyncFileItemDto>> {
    return this.request('GET', buildBaiShouCloudSyncFilesPath(query), { timeoutMs: 20_000 })
  }

  async listSyncFileVersions(
    filePath: string
  ): Promise<{ filePath: string; versions: BaiShouCloudFileVersionItemDto[] }> {
    const params = new URLSearchParams({ filePath: filePath.trim().replace(/\\/g, '/') })
    return this.request('GET', `/v1/sync/versions?${params.toString()}`, { timeoutMs: 20_000 })
  }

  async getSyncVersionDownloadUrl(versionId: string): Promise<BaiShouCloudSyncDownloadUrlDto> {
    return this.request('POST', '/v1/sync/versions/download-url', {
      body: { versionId: versionId.trim() },
      timeoutMs: 20_000
    })
  }

  async findActiveSyncFileByPath(filePath: string): Promise<BaiShouCloudSyncFileItemDto | null> {
    const cleanPath = filePath.trim().replace(/\\/g, '/')
    if (!cleanPath) return null
    const params = new URLSearchParams({ prefix: cleanPath, limit: '20' })
    const page = await this.request<BaiShouCloudSyncFileListResponseDto>(
      'GET',
      `/v1/sync/files?${params.toString()}`
    )
    return (
      page.files.find(
        (item) => item.filePath.replace(/\\/g, '/') === cleanPath && !item.isDeleted
      ) ?? null
    )
  }

  async getSyncFileDownloadUrl(filePath: string): Promise<BaiShouCloudSyncDownloadUrlDto> {
    return this.request('POST', '/v1/sync/download-url', {
      body: { filePath: filePath.trim().replace(/\\/g, '/') }
    })
  }

  async pruneSyncVersions(
    input?: BaiShouCloudPruneVersionsInput
  ): Promise<BaiShouCloudPruneVersionsResultDto> {
    return this.request<BaiShouCloudPruneVersionsResultDto>('POST', '/v1/sync/versions/prune', {
      body: buildBaiShouCloudPruneVersionsBody(input),
      timeoutMs: EXTENDED_BAISHOU_CLOUD_API_TIMEOUT_MS
    })
  }

  async updateSyncHistorySettings(
    maxVersions: number
  ): Promise<BaiShouCloudUpdateHistorySettingsResultDto> {
    return this.request<BaiShouCloudUpdateHistorySettingsResultDto>(
      'PUT',
      '/v1/sync/versions/settings',
      {
        body: buildBaiShouCloudUpdateHistorySettingsBody(maxVersions),
        timeoutMs: EXTENDED_BAISHOU_CLOUD_API_TIMEOUT_MS
      }
    )
  }
}
