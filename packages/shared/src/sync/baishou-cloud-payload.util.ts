import type {
  BaiShouCloudDeviceMetadata,
  BaiShouCloudUpdateAccountPasswordInput,
  BaiShouCloudVerifyIdentityInput
} from './baishou-cloud-account.types'

export interface BaiShouCloudSyncDownloadUrlDto {
  filePath: string
  downloadUrl: string
  sizeBytes: number
  contentSha256: string
  revision: number
  encryptionIvHex: string | null
  expiresAt: string
}

export function buildBaiShouCloudRegisterBody(
  email: string,
  code: string,
  password: string,
  device: BaiShouCloudDeviceMetadata,
  options?: { nickname?: string; agreementVersion?: string }
): Record<string, unknown> {
  const nickname = options?.nickname?.trim()
  const agreementVersion = options?.agreementVersion?.trim()
  return {
    email: email.trim().toLowerCase(),
    code: code.trim(),
    password,
    ...(nickname ? { nickname } : {}),
    device,
    ...(agreementVersion ? { agreementVersion } : {})
  }
}

export function buildBaiShouCloudCodeLoginBody(
  email: string,
  code: string,
  device: BaiShouCloudDeviceMetadata,
  options?: { agreementVersion?: string }
): Record<string, unknown> {
  const agreementVersion = options?.agreementVersion?.trim()
  return {
    email: email.trim().toLowerCase(),
    code: code.trim(),
    device,
    ...(agreementVersion ? { agreementVersion } : {})
  }
}

export function buildBaiShouCloudPasswordLoginBody(
  email: string,
  password: string,
  device: BaiShouCloudDeviceMetadata,
  options?: { agreementVersion?: string }
): Record<string, unknown> {
  const agreementVersion = options?.agreementVersion?.trim()
  return {
    email: email.trim().toLowerCase(),
    password,
    device,
    ...(agreementVersion ? { agreementVersion } : {})
  }
}

export function buildBaiShouCloudVerifyIdentityBody(
  input: BaiShouCloudVerifyIdentityInput
): { mode: 'code'; code: string } | { mode: 'password'; password: string } {
  return input.mode === 'code'
    ? { mode: 'code', code: input.code.trim() }
    : { mode: 'password', password: input.password }
}

export function buildBaiShouCloudUpdatePasswordBody(
  input: BaiShouCloudUpdateAccountPasswordInput
):
  | { mode: 'code'; code: string; newPassword: string }
  | { mode: 'current_password'; currentPassword: string; newPassword: string } {
  return input.mode === 'code'
    ? { mode: 'code', code: input.code.trim(), newPassword: input.newPassword }
    : {
        mode: 'current_password',
        currentPassword: input.currentPassword,
        newPassword: input.newPassword
      }
}

export function buildBaiShouCloudSyncFilesPath(query: {
  limit?: number
  sinceRevision?: number
  prefix?: string
  cursor?: string
}): string {
  const params = new URLSearchParams()
  if (query.limit !== undefined) params.set('limit', String(query.limit))
  if (query.sinceRevision !== undefined) params.set('sinceRevision', String(query.sinceRevision))
  if (query.prefix) params.set('prefix', query.prefix)
  if (query.cursor) params.set('cursor', query.cursor)
  return `/v1/sync/files?${params.toString()}`
}
