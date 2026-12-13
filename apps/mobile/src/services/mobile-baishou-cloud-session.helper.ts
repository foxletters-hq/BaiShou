import {
  applyWorkspaceBindingSnapshot,
  buildBaiShouCloudDekScopeKey,
  doesDekMatchKeyEnvelope,
  isAccessTokenExpiringSoon,
  resolvePersistedDekForUser,
  type BaiShouCloudKeyEnvelopeDto,
  type BaiShouCloudSessionStateDto,
  type BaiShouCloudUserDto
} from '@baishou/shared'
import type { MobilePersistedCloudSession } from './mobile-baishou-cloud-session.cipher'

export function resolveReusableMobileAccessToken(
  cur: Pick<MobilePersistedCloudSession, 'accessToken' | 'accessTokenExpiresAt'>,
  failedAccessToken?: string
): string | null {
  if (failedAccessToken && cur.accessToken && cur.accessToken !== failedAccessToken) {
    return cur.accessToken
  }
  if (
    !failedAccessToken &&
    cur.accessToken &&
    !isAccessTokenExpiringSoon(cur.accessToken, cur.accessTokenExpiresAt)
  ) {
    return cur.accessToken
  }
  return null
}

export function buildMobileSessionStateDto(
  cur: MobilePersistedCloudSession
): BaiShouCloudSessionStateDto {
  const uid = cur.user?.id
  return {
    apiBaseUrl: cur.apiBaseUrl,
    loggedIn: Boolean(cur.accessToken && cur.user),
    unlocked: Boolean(cur.accessToken && cur.dekHex.length === 64),
    deviceId: cur.deviceId,
    user: cur.user,
    subscriptionStatus: uid ? (cur.subscriptionStatusByUserId?.[uid] ?? null) : null,
    userExplicitlyDisabledSync: uid
      ? Boolean(cur.userExplicitlyDisabledSyncByUserId?.[uid])
      : false,
    lastSyncedAt: uid ? (cur.lastSyncedAtByUserId?.[uid] ?? null) : null
  }
}

export function applyMobileWorkspaceBinding(
  cur: MobilePersistedCloudSession,
  rootPath: string,
  user: Pick<BaiShouCloudUserDto, 'id' | 'email'>
): MobilePersistedCloudSession | null {
  const nextSnapshot = applyWorkspaceBindingSnapshot(
    {
      workspacesByUserId: cur.workspacesByUserId,
      rootOwnersByPath: cur.rootOwnersByPath
    },
    rootPath,
    { id: user?.id ?? '', email: user?.email ?? '' }
  )
  if (!nextSnapshot) return null
  return {
    ...cur,
    workspacesByUserId: nextSnapshot.workspacesByUserId,
    rootOwnersByPath: nextSnapshot.rootOwnersByPath
  }
}

export function evaluateMobileDekReconcile(
  cur: MobilePersistedCloudSession,
  envelope: Pick<BaiShouCloudKeyEnvelopeDto, 'keyVerifyHash'> | null | undefined
):
  | { action: 'none' }
  | { action: 'save-current'; dekHex: string }
  | { action: 'set'; dekHex: string }
  | { action: 'clear' } {
  if (!cur.accessToken || !cur.user?.id) return { action: 'none' }
  if (!envelope) {
    return cur.dekHex.length > 0 ? { action: 'clear' } : { action: 'none' }
  }
  if (cur.dekHex.length === 64 && doesDekMatchKeyEnvelope(cur.dekHex, envelope)) {
    return { action: 'save-current', dekHex: cur.dekHex }
  }
  const recovered = resolvePersistedDekForUser(
    cur.dekHexByScope,
    cur.apiBaseUrl,
    cur.user.id,
    envelope
  )
  if (recovered.length === 64) {
    return { action: 'set', dekHex: recovered }
  }
  return cur.dekHex.length > 0 ? { action: 'clear' } : { action: 'none' }
}

export function applyMobileCachedKeyEnvelope(
  cur: MobilePersistedCloudSession,
  envelope: BaiShouCloudKeyEnvelopeDto | null
): MobilePersistedCloudSession | null {
  const scopeKey = buildBaiShouCloudDekScopeKey(cur.apiBaseUrl, cur.user?.id)
  if (!scopeKey) return null
  const nextMap = { ...(cur.keyEnvelopeByScope ?? {}) }
  if (envelope) {
    if (JSON.stringify(nextMap[scopeKey]) === JSON.stringify(envelope)) return null
    nextMap[scopeKey] = envelope
  } else {
    if (!(scopeKey in nextMap)) return null
    delete nextMap[scopeKey]
  }
  return { ...cur, keyEnvelopeByScope: nextMap }
}

export function readMobileCachedKeyEnvelope(
  cur: MobilePersistedCloudSession
): BaiShouCloudKeyEnvelopeDto | null {
  const scopeKey = buildBaiShouCloudDekScopeKey(cur.apiBaseUrl, cur.user?.id)
  return scopeKey ? (cur.keyEnvelopeByScope?.[scopeKey] ?? null) : null
}
